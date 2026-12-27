/* One customer on a phone: from the homepage to a sent inquiry, with the first
 * reply lost on the way. Everything outside this computer is blocked, and both
 * ad pixels are stand-ins that only write down what they were told. */
var test = require('node:test');
var assert = require('node:assert/strict');
var chromium = require('playwright-core').chromium;
var fake = require('../support/fake-shop.js');
var site = require('../support/site.js');

var PIXELS = {
  'https://connect.facebook.net/en_US/fbevents.js':
    'fbq.callMethod = function () { told.push(["meta"].concat([].slice.call(arguments))); };'
    + 'fbq.queue.splice(0).forEach(function (a) { fbq.apply(null, a); });',
  'https://bzrcdn.openai.com/sdk/oaiq.min.js':
    'window.oaiq = function () { told.push(["openai"].concat([].slice.call(arguments))); };'
};

test('home, a piece, the bag, a lost reply, and an inquiry sent once', { timeout: 90000 }, async function (t) {
  var shop = fake.createShop();
  shop.tables.sales = [fake.sale({ scope_type: 'products', default_discount_percent: 20 })];
  shop.tables.sale_products = [{ sale_id: shop.tables.sales[0].id, product_id: shop.tables.products[0].id,
    pricing_mode: 'default' }];

  var local = await site.serve();
  var browser = await chromium.launch({ channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH });
  t.after(async function () { await browser.close(); local.close(); });

  var page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(15000);
  var faults = [], adRequests = [];
  page.on('pageerror', function (e) { faults.push(String(e)); });
  await page.addInitScript(function () { window.told = []; });

  var loseReply = true;
  await page.route('**/*', async function (route) {
    var url = route.request().url();
    if (PIXELS[url]) {
      adRequests.push(url);
      return route.fulfill({ contentType: 'text/javascript', body: PIXELS[url] });
    }
    if (url.indexOf(local.address) !== 0) return route.abort();
    if (loseReply && url.endsWith('/api/inquiries')) {
      loseReply = false;
      await route.fetch();          /* saved … */
      return route.abort();         /* … and the customer never hears */
    }
    return route.continue();
  });
  var told = function (who, what) {
    return page.evaluate(function (q) {
      return told.filter(function (c) { return c[0] === q[0] && c[2] === q[1]; });
    }, [who, what]);
  };

  /* Home, and the listing. */
  await page.goto(local.address + '/');
  await page.locator('#view-home a.card, #view-home [href^="#/product/"]').first().waitFor();
  assert.deepEqual(adRequests, [], 'nothing is loaded from an ad platform before consent');
  await page.locator('#consent-accept').tap();
  await page.goto(local.address + '/#/collection');
  var cards = page.locator('#view-collection a.card');
  await cards.first().waitFor();
  assert.equal(await cards.count(), 8);

  /* A piece on sale. */
  await page.locator('#view-collection a.card', { hasText: 'NOOR' }).tap();
  await page.locator('#pdp-price .now', { hasText: '$260' }).waitFor();
  assert.equal(await page.locator('#pdp-price .was').innerText(), '$325');
  await page.locator('#pdp-add').tap();
  await page.locator('#pdp-go').tap();

  /* The form refuses to go without the answers it needs. */
  await page.locator('#bag-list', { hasText: 'NOOR' }).waitFor();
  await page.locator('#inq-submit').tap();
  await page.locator('#err-name:not(.hidden)').waitFor();
  assert.equal(shop.inquiries.length, 0);

  await page.locator('[name=name]').fill('Test Customer');
  await page.locator('[name=phone]').fill('(201) 555-0123');
  await page.locator('[name=state]').selectOption('NJ');
  await page.locator('[name=preferred_size]').selectOption('Unsure');

  /* The first try is saved but its reply is lost. Nothing the customer typed is. */
  await page.locator('#inq-submit').tap();
  await page.locator('#inq-error:not(.hidden)').waitFor();
  assert.equal(shop.inquiries.length, 1);
  assert.equal(await page.locator('[name=name]').inputValue(), 'Test Customer');
  assert.equal((await told('meta', 'Lead')).length, 0, 'not counted until it is confirmed');

  await page.locator('#inq-submit').tap();
  await page.locator('#inq-thanks:not(.hidden)').waitFor();
  assert.match(await page.locator('#inq-sent-looks').innerText(), /NOOR/);
  assert.equal(await page.locator('#bag-count').innerText(), '0');

  assert.equal(shop.inquiries.length, 1, 'sent twice, saved once');
  var item = shop.inquiries[0].p_items[0];
  assert.deepEqual([item.product_name, item.price_snapshot, item.regular_price_snapshot], ['NOOR', 260, 325]);

  assert.equal((await told('meta', 'Lead')).length, 1);
  assert.equal((await told('openai', 'lead_created')).length, 1);
  assert.deepEqual(await page.evaluate(function () {
    return told.filter(function (c) { return c[1] === 'init'; }).map(function (c) { return c[2].pixelId || c[2]; }).sort();
  }), ['stub-meta', 'stub-openai']);
  assert.deepEqual(faults, []);

  /* The address a piece is shared by leads to that piece. */
  await page.goto(local.address + '/product/sahar?utm_source=test');
  await page.locator('#pdp-name', { hasText: 'SAHAR' }).waitFor();
  assert.equal(page.url(), local.address + '/?utm_source=test#/product/sahar');
});
