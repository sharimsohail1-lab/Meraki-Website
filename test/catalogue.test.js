/* What GET /api/products, /product/<slug> and /api/site-settings let out. */
var test = require('node:test');
var assert = require('node:assert/strict');
var fake = require('./support/fake-shop.js');
var products = require('../api/products.js');
var settings = require('../api/site-settings.js');

console.warn = function () {};

var DRAFT = fake.uuid('02', 1), HIDDEN = fake.uuid('02', 2), ARCHIVED = fake.uuid('02', 3);

function shopWithSecrets() {
  var shop = fake.createShop();
  shop.tables.products.push(
    fake.product({ id: DRAFT, slug: 'draft-piece', name: 'PRIVATE-draft', website_status: 'draft' }),
    fake.product({ id: HIDDEN, slug: 'hidden-piece', name: 'PRIVATE-hidden', website_status: 'hidden' }),
    /* Retired, with "published" still left on it. */
    fake.product({ id: ARCHIVED, slug: 'archived-piece', name: 'PRIVATE-archived', is_archived: true,
      slug_aliases: ['archived-old-name'] }));
  return shop;
}

test('only published pieces that are not archived are returned', async function () {
  var shop = shopWithSecrets();
  var res = await fake.call(products);
  assert.equal(res.status, 200);
  assert.equal(res.json.products.length, 8);
  assert.doesNotMatch(res.text, /PRIVATE/);

  var asked = shop.requests.filter(function (r) { return r.path === 'products'; })[0].params;
  assert.equal(asked.get('website_status'), 'eq.published');
  assert.equal(asked.get('is_archived'), 'not.is.true');

  /* The same when the database hands over everything: the code checks again. */
  shop.ignoreFilters = true;
  res = await fake.call(products);
  assert.equal(res.json.products.length, 8);
  assert.doesNotMatch(res.text, /PRIVATE/);
});

test('a piece carries these fields and no others', async function () {
  var shop = fake.createShop();
  shop.tables.sales = [fake.sale()];
  var piece = (await fake.call(products)).json.products[0];
  assert.deepEqual(Object.keys(piece).sort(), [
    'availability', 'collection_names', 'currency', 'customer_photos', 'description', 'fulfillment_note',
    'garment_details', 'garment_specs', 'id', 'images', 'name', 'price', 'pricing', 'published_at',
    'sizes', 'sku', 'slug', 'slug_aliases']);
  assert.deepEqual(Object.keys(piece.pricing).sort(), [
    'discountPercent', 'isOnSale', 'regularPrice', 'saleId', 'salePrice', 'salePublicHeading',
    'salePublicSubheading']);
  assert.equal(piece.pricing.isOnSale, true);
  assert.deepEqual(piece.sizes, ['38'], 'sizes in stock are named');
  assert.doesNotMatch(JSON.stringify(piece), /7313|PRIVATE/, 'how many are in stock, and the sale\'s own name, are not');
});

test('hidden photographs and hidden collections stay hidden', async function () {
  var shop = fake.createShop();
  var id = shop.tables.products[0].id;
  shop.tables.product_images.push(
    fake.image({ product_id: id, public_url: 'PRIVATE-photo', show_on_website: false }),
    fake.image({ product_id: id, public_url: 'worn.jpg', image_role: 'customer_photo', sort_order: 1 }));
  var member = function (name, shown, collectionShown) {
    return { product_id: id, collection_id: name, show_on_website: shown,
      collections: { name: name, show_on_website: collectionShown } };
  };
  shop.tables.product_collections = [member('Roselle', true, true),
    member('PRIVATE-not-here', false, true), member('PRIVATE-collection', true, false)];

  var res = await fake.call(products);
  var piece = res.json.products[0];
  assert.doesNotMatch(res.text, /PRIVATE/);
  assert.deepEqual(piece.collection_names, ['Roselle']);
  assert.deepEqual(piece.customer_photos.map(function (i) { return i.src; }), ['worn.jpg']);
  assert.equal(piece.images.length, 1, 'a customer\'s photograph is not in the gallery');
});

test('a piece is sold out only when its sizes are known and all gone', async function () {
  var shop = fake.createShop();
  var piece = shop.tables.products[0];
  var seen = async function (availability, sizes) {
    piece.website_availability = availability;
    piece.size_inventory = sizes;
    return (await fake.call(products)).json.products[0].availability;
  };
  var gone = { 38: 0, 40: 0 }, left = { 38: 0, 40: 2 };
  assert.equal(await seen('ready_now', gone), 'sold_out');
  assert.equal(await seen('ready_now', JSON.stringify(gone)), 'sold_out', 'the App may store it as text');
  assert.equal(await seen('ready_now', left), 'ready_now');
  for (var unknown of [null, {}, '', 'not json', [], { 38: null }, { 38: 'a few' }]) {
    assert.equal(await seen('ready_now', unknown), 'ready_now', 'not known: ' + JSON.stringify(unknown));
  }
  assert.equal(await seen('both', gone), 'made_to_order');
  assert.equal(await seen('both', left), 'both');
  assert.equal(await seen('made_to_order', gone), 'made_to_order');

  await seen('ready_now', gone);
  assert.match((await fake.call(products, { query: { share: 'noor' } })).text, /description" content="Sold out\. Meraki/);
});

test('a column the App has not added yet costs that column only', async function () {
  var shop = fake.createShop();
  shop.tables.products[0].slug_aliases = ['old-name'];
  shop.missingColumns = ['fulfillment_note'];
  var res = await fake.call(products);
  assert.equal(res.json.products.length, 8);
  assert.deepEqual(res.json.products[0].slug_aliases, ['old-name']);
});

test('a failing database gives an error with no detail, and nothing keeps it', async function () {
  fake.createShop();
  global.fetch = function () { return Promise.reject(new Error('PRIVATE-reason')); };
  var log = console.error; console.error = function () {};
  try {
    var res = await fake.call(products);
    assert.deepEqual([res.status, res.text, res.headers['cache-control']],
      [500, '{"error":"catalogue_unavailable"}', 'no-store']);
  } finally { console.error = log; }
});

test('a shared link previews its piece, at today\'s price', async function () {
  var shop = fake.createShop();
  shop.tables.products[0].slug_aliases = ['noor-old'];
  shop.tables.sales = [fake.sale()];
  var open = function (slug) { return fake.call(products, { query: { share: slug } }); };

  for (var slug of ['noor', 'NOOR', 'noor-old']) {
    var page = await open(slug);
    assert.equal(page.status, 200, slug);
    assert.match(page.text, /og:title" content="NOOR · \$260"/);
    assert.match(page.text, /location\.replace\("\/" \+ location\.search \+ "#\/product\/noor"\)/);
    assert.doesNotMatch(page.text, /PRIVATE/);
  }
});

test('a shared link to a withdrawn or unknown piece says nothing about it', async function () {
  shopWithSecrets();
  for (var slug of ['draft-piece', 'hidden-piece', 'archived-piece', 'archived-old-name', 'never-was']) {
    var page = await fake.call(products, { query: { share: slug } });
    assert.equal(page.status, 404, slug);
    assert.doesNotMatch(page.text, /PRIVATE/);
    assert.match(page.text, /img\/og\.jpg/);
  }
});

test('a shared link cannot carry code into the page', async function () {
  fake.createShop();
  var page = await fake.call(products, { query: { share: '"</script><script>alert(1)//' } });
  assert.equal(page.text.match(/<script/g).length, 1);
  assert.doesNotMatch(page.text, /alert\(1\)\/\/"/);
});

test('the Sale Edit\'s picture comes with its smaller copies and no storage keys', async function () {
  var shop = fake.createShop();
  shop.tables.website_settings = [{ id: '00000000-0000-4000-8000-000000000001', homepage_config: { sale_campaign: {
    show: true, media_type: 'image', media_url: 'sale.jpg', media_width: 2000, media_height: 1500,
    media_variants: { 960: { public_url: 'sale-960.jpg', width: 960, height: 720, storage_key: 'PRIVATE-key' } } } } }];
  var res = await fake.call(settings);
  var sale = res.json.homepage.sale_campaign;
  assert.deepEqual([sale.media_width, sale.media_height], [2000, 1500]);
  assert.deepEqual(sale.media_variants, { 960: { public_url: 'sale-960.jpg', width: 960, height: 720 } });
  assert.doesNotMatch(res.text, /PRIVATE/);
});

test('homepage settings leave out what is hidden or private', async function () {
  var shop = fake.createShop();
  shop.tables.collections = [{ id: 'shown', name: 'Roselle', show_on_website: true },
    { id: 'gone', name: 'PRIVATE-collection', show_on_website: false }];
  shop.tables.curated_edits = [{ id: 'e1', slug: 'eid', title: 'Eid', show_on_website: true },
    { id: 'e2', slug: 'PRIVATE-edit', title: 'PRIVATE-edit', show_on_website: false }];
  var slide = function (heading, ref) {
    return { heading: heading, cta_label: 'See it', cta_destination_type: 'collection',
      cta_destination_ref: ref, note: 'PRIVATE-note' };
  };
  shop.tables.website_settings = [{ id: '00000000-0000-4000-8000-000000000001', contact_email: 'shop@example.com',
    admin_pin: 'PRIVATE-pin', homepage_config: { campaigns: [slide('One', 'shown'), slide('Two', 'gone'),
      Object.assign(slide('PRIVATE-off', 'shown'), { show: false })] } }];

  var res = await fake.call(settings);
  assert.equal(res.status, 200);
  assert.doesNotMatch(res.text, /PRIVATE/);
  assert.equal(res.json.settings.contact_email, 'shop@example.com');
  assert.deepEqual(res.json.homepage.campaigns.map(function (c) { return c.cta_href; }),
    ['#/collection/roselle', null]);
  assert.deepEqual(res.json.curated_edits.map(function (e) { return e.slug; }), ['eid']);
});

test('made-up addresses share one read of the shop', async function (t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-28T04:59:58Z') });   /* two seconds to midnight */
  var shop = fake.createShop();
  var piece = shop.tables.products[0];
  shop.tables.sales = [fake.sale({ ends_on: '2026-12-27' })];
  var price = async function () {
    return (await fake.callAgain(products)).json.products[0].pricing.isOnSale;
  };
  await fake.call(products);
  await fake.call(settings);
  var once = shop.requests.length;

  var pages = await Promise.all(Array.from({ length: 40 }, function (_, i) {
    return fake.callAgain(products, { query: { share: 'made-up-' + i } });
  }));
  assert.ok(pages.every(function (p) { return p.status === 404; }));
  assert.equal((await fake.callAgain(products, { query: { share: piece.slug } })).status, 200);
  assert.equal((await fake.callAgain(settings, { query: { x: '1' } })).status, 200);
  assert.equal(shop.requests.length, once);
  assert.equal(await price(), true);

  /* A sale ends at midnight even so, and a change shows within seconds. */
  t.mock.timers.tick(2000);
  assert.equal(await price(), false);
  piece.website_status = 'hidden';
  t.mock.timers.tick(5000);
  assert.equal((await fake.callAgain(products, { query: { share: piece.slug } })).status, 404);

  /* A failure is not remembered. */
  t.mock.timers.tick(5000);
  t.mock.method(console, 'error', function () {});
  global.fetch = function () { return Promise.reject(new Error('down')); };
  assert.equal((await fake.callAgain(products)).status, 500);
  global.fetch = shop.fetch;
  assert.equal((await fake.callAgain(products)).status, 200);
});
