/* What a phone is made to download before it can show anything. */
var test = require('node:test');
var assert = require('node:assert/strict');
var chromium = require('playwright-core').chromium;
var fake = require('../support/fake-shop.js');
var site = require('../support/site.js');

test('the first photograph is not made to wait for the others', { timeout: 90000 }, async function (t) {
  var shop = fake.createShop();
  /* A slideshow, a rail, and a Sale Edit with a picture. The bucket's address
     makes the optimizer the first choice, as it is on the live site. */
  var bucket = 'https://shop.supabase.co/storage/v1/object/public/product-images/';
  var slide = function (name) {
    return { heading: name, media_type: 'image', media_url: bucket + name + '.jpg' };
  };
  shop.tables.sales = [fake.sale()];
  shop.tables.website_settings = [{ id: '00000000-0000-4000-8000-000000000001', homepage_config: {
    campaigns: [slide('one'), slide('two')], new_arrivals: { show: true, count: 8 },
    sale_campaign: { show: true, media_type: 'image', media_url: bucket + 'sale.jpg' } } }];

  var local = await site.serve();
  var browser = await chromium.launch({ channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH });
  t.after(async function () { await browser.close(); local.close(); });

  async function open(address) {
    var page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(15000);
    var visit = { page: page, asked: [], release: null };
    await page.route('**/*', async function (route) {
      var url = decodeURIComponent(route.request().url());
      if (url.indexOf(local.address) !== 0) return route.abort();
      visit.asked.push(url.slice(local.address.length));
      if (url.indexOf('/_vercel/image') === -1) return route.continue();
      var send = function () { return route.fulfill({ path: require('path').join(__dirname, '../../img/sm/p1.webp') }); };
      if (url.indexOf('one.jpg') === -1) return send();
      visit.release = send;
    });
    visit.count = function (what) { return visit.asked.filter(function (u) { return what.test(u); }).length; };
    /* Not until "load": that waits for the photograph held back above, once the
       page has asked for it, so on a slow start neither would ever finish. */
    await page.goto(local.address + address, { waitUntil: 'domcontentloaded' });
    return visit;
  }

  var home = await open('/');
  await home.page.locator('#arrivals-track .rail-card').first().waitFor();
  await home.page.waitForTimeout(400);
  assert.equal(home.count(/one\.jpg/), 1);
  assert.equal(home.count(/two\.jpg|sale\.jpg|\/img\/(sm\/|md\/)?p\d/), 0, 'nothing else is asked for yet');

  await home.release();
  await home.page.locator('#arrivals-track .shot.is-loaded').first().waitFor();
  await home.page.waitForFunction(function () {
    var img = document.querySelectorAll('#campaign-media-track img')[1];
    return img.complete && img.naturalWidth > 0;
  });

  /* The Sale Edit asks for a copy the size of the screen, not the original. */
  await home.page.locator('#sale-edit').scrollIntoViewIfNeeded();
  await home.page.waitForFunction(function () { return document.querySelector('#sale-edit-media img').naturalWidth > 0; });
  assert.equal(home.count(/_vercel\/image\?url=.*sale\.jpg&w=\d+&q=85/), 1);

  /* Someone who scrolls at once is not kept waiting. */
  var hurried = await open('/');
  await hurried.page.locator('#arrivals-track .rail-card').first().waitFor();
  await hurried.page.locator('#arrivals-track').scrollIntoViewIfNeeded();
  await hurried.page.locator('#arrivals-track .shot.is-loaded').first().waitFor();

  /* The feather is the homepage's. */
  assert.equal(home.count(/feather/), 1);
  for (var address of ['/#/product/noor', '/#/collection']) {
    var visit = await open(address);
    await visit.page.locator('#pdp-name:visible, #collection-grid a.card').first().waitFor();
    assert.equal(visit.count(/feather/), 0, address);
  }
  var tagged = await open('/?utm_source=x#/');
  await tagged.page.locator('#arrivals-track .rail-card').first().waitFor();
  assert.equal(tagged.count(/feather/), 1);
});
