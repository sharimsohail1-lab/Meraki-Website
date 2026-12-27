/* What a customer sees when something goes wrong, and where the reader lands. */
var test = require('node:test');
var assert = require('node:assert/strict');
var chromium = require('playwright-core').chromium;
var fake = require('../support/fake-shop.js');
var site = require('../support/site.js');

test('an inquiry on a bad connection, and a double tap on Share', { timeout: 90000 }, async function (t) {
  var shop = fake.createShop();
  var local = await site.serve();
  var browser = await chromium.launch({ channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH });
  t.after(async function () { await browser.close(); local.close(); });

  var page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(15000);
  var answers = [];
  await page.route('**/*', async function (route) {
    var url = route.request().url();
    if (url.indexOf(local.address) !== 0) return route.abort();
    if (!url.endsWith('/api/inquiries') || !answers.length) return route.continue();
    return answers.shift()(route);
  });
  var error = function (code) {
    return function (route) { return route.fulfill({ status: 400, json: { ok: false, error: code } }); };
  };

  /* A share sheet that is still opening refuses a second one. */
  await page.addInitScript(function () {
    var opening = false;
    window.shares = 0;
    navigator.share = function () {
      window.shares += 1;
      if (opening) return Promise.reject(new DOMException('', 'InvalidStateError'));
      opening = true;
      return new Promise(function () {});
    };
  });
  await page.goto(local.address + '/#/product/noor');
  await page.locator('#consent-decline').tap();
  await page.locator('#pdp-share').tap();
  await page.locator('#pdp-share').tap();
  await page.waitForFunction(function () { return window.shares === 2; });
  assert.equal(await page.locator('#pdp-share-label').innerText(), 'SHARE', 'nothing is copied behind the sheet');

  await page.locator('#pdp-add').tap();
  await page.locator('#pdp-go').tap();
  await page.locator('[name=name]').fill('Test Customer');
  await page.locator('[name=phone]').fill('(201) 555-0123');
  await page.locator('[name=state]').selectOption('NJ');
  await page.locator('[name=preferred_size]').selectOption('40');

  /* A refusal that trying again cannot cure says what will. */
  var refusals = { too_many_items: /up to 25 looks/, invalid_product_id: /Please remove it/ };
  for (var code of Object.keys(refusals)) {
    answers.push(error(code));
    await page.locator('#inq-submit').tap();
    await page.locator('#inq-error', { hasText: refusals[code] }).waitFor();
  }

  /* It fails after they have gone back to looking. They are told where they are. */
  var fail;
  answers.push(function (route) { fail = function () { return route.abort(); }; });
  await page.locator('#inq-submit').tap();
  await page.locator('.mobnav [href="#/ready"]').tap();
  await page.locator('#view-collection a.card').first().waitFor();
  assert.equal(await page.locator('#inq-unsent').innerText(), '');
  await fail();
  await page.locator('#inq-unsent a').tap();
  await page.locator('#inq-error', { hasText: 'try again' }).waitFor();
  assert.equal(await page.locator('#inq-unsent').innerText(), '', 'said once');
  assert.equal(await page.locator('[name=name]').inputValue(), 'Test Customer');

  /* It goes through, and the reader is put on the words that say so. */
  await page.locator('#inq-submit').tap();
  await page.locator('#inq-thanks:not(.hidden)').waitFor();
  assert.equal(await page.evaluate(function () { return document.activeElement.textContent; }), 'Thank you.');
  assert.equal(shop.inquiries.length, 1);
});
