/* A piece whose last size has sold, on a phone. */
var test = require('node:test');
var assert = require('node:assert/strict');
var chromium = require('playwright-core').chromium;
var fake = require('../support/fake-shop.js');
var site = require('../support/site.js');

test('a sold-out piece says so, and can still be asked about', { timeout: 60000 }, async function (t) {
  var shop = fake.createShop();
  Object.assign(shop.tables.products[0], { website_availability: 'ready_now', size_inventory: { 38: 0, 40: 0 },
    fulfillment_note: 'Ships in two days' });
  Object.assign(shop.tables.products[1], { website_availability: 'ready_now', size_inventory: null });

  var local = await site.serve();
  var browser = await chromium.launch({ channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH });
  t.after(async function () { await browser.close(); local.close(); });
  var page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(15000);
  var faults = [];
  page.on('pageerror', function (e) { faults.push(String(e)); });
  await page.route('**/*', function (route) {
    return route.request().url().indexOf(local.address) === 0 ? route.continue() : route.abort();
  });

  /* In the listing, and not in the one of pieces that are ready. */
  await page.goto(local.address + '/#/collection');
  await page.locator('#consent-decline').tap();
  var sold = page.locator('#collection-grid a.card', { hasText: 'NOOR' });
  assert.equal(await sold.locator('.status').textContent(), 'Sold out');
  await page.locator('#filters [data-filter="ready"]').tap();
  await sold.waitFor({ state: 'detached' });
  assert.ok(await page.locator('#collection-grid a.card', { hasText: shop.tables.products[1].name }).count(),
    'a piece with no sizes recorded is still ready');

  /* On its own page, and in the bar that follows it down. */
  await page.goto(local.address + '/#/product/noor');
  await page.locator('#pdp-add', { hasText: 'Ask about this piece' }).waitFor();
  assert.equal(await page.locator('#pdp-status').textContent(), 'Sold out');
  assert.equal(await page.locator('#pdp-delivery').isVisible(), false, 'no promise about when it ships');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-page.png' });
  await page.evaluate(function () { window.scrollTo(0, document.body.scrollHeight); });
  await page.locator('#buybar-add:visible', { hasText: 'Ask about this piece' }).waitFor();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-bar.png' });
  await page.locator('#buybar-add').tap();

  /* The inquiry goes through. */
  await page.goto(local.address + '/#/inquiry');
  await page.locator('#bag-list .status', { hasText: 'Sold out' }).waitFor();
  await page.locator('[name=name]').fill('Test Customer');
  await page.locator('[name=phone]').fill('(201) 555-0123');
  await page.locator('[name=state]').selectOption('NJ');
  await page.locator('[name=preferred_size]').selectOption('Unsure');
  await page.locator('#inq-submit').tap();
  await page.locator('#inq-thanks:not(.hidden)').waitFor();
  assert.equal(shop.inquiries[0].p_items[0].product_name, 'NOOR');
  assert.deepEqual(faults, []);
});
