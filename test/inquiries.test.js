/* POST /api/inquiries: what is saved when a customer writes in. */
var test = require('node:test');
var assert = require('node:assert/strict');
var fake = require('./support/fake-shop.js');
var inquiries = require('../api/inquiries.js');
var products = require('../api/products.js');

var visitor = 0;

/* Each from an address of its own, so the limit on repeated tries stays out of
   the way of everything except its own test. */
function send(body, over) {
  visitor += 1;
  return fake.call(inquiries, Object.assign({ method: 'POST', body: body,
    headers: { 'x-forwarded-for': 'visitor-' + visitor } }, over));
}

function inquiry(ids, over) {
  return Object.assign({
    client_submission_id: fake.uuid('99', 1),
    customer: { name: 'Test Customer', phone: '(201) 555-0123', email: '', state: 'NJ', preferred_size: '40', note: '' },
    items: ids.map(function (id) { return { product_id: id }; })
  }, over);
}

test('the price saved is the shop\'s, whatever the browser says', async function () {
  var shop = fake.createShop();
  var piece = shop.tables.products[0];
  var body = inquiry([piece.id]);
  Object.assign(body.items[0], { price: 1, price_snapshot: 1, regular_price_snapshot: 1, product_name: 'Free dress' });

  var res = await send(body);
  assert.equal(res.status, 201);
  assert.equal(res.json.ok, true);
  assert.equal(shop.inquiries.length, 1);

  var saved = shop.inquiries[0];
  assert.equal(saved.p_phone, '+12015550123');
  assert.deepEqual(saved.p_items, [{
    product_id: piece.id, product_slug: 'noor', product_sku: 'MBS-NOOR-01', product_name: 'NOOR',
    requested_size: null, price_snapshot: 325, sort_order: 0, regular_price_snapshot: 325,
    discount_percent_snapshot: 0, sale_id_snapshot: null, sale_name_snapshot: null }]);
});

test('during a sale it saves exactly the price the site shows', async function () {
  var shop = fake.createShop();
  var ids = shop.tables.products.map(function (p) { return p.id; });
  var group = fake.sale({ id: fake.uuid('5a', 2), scope_type: 'collections', default_discount_percent: 35 });
  shop.tables.sales = [fake.sale(), group];
  shop.tables.sale_collections = [{ sale_id: group.id, collection_id: 'c1' }];
  shop.tables.product_collections = [{ product_id: ids[1], collection_id: 'c1', show_on_website: false,
    collections: { name: 'Hidden', show_on_website: false } }];
  shop.tables.sale_products = [{ sale_id: fake.sale().id, product_id: ids[2], pricing_mode: 'exclude' }];

  var shown = (await fake.call(products)).json.products;
  var res = await send(inquiry(ids));
  assert.doesNotMatch(res.text, /PRIVATE/, 'the sale\'s own name is recorded, never returned');

  var saved = shop.inquiries[0].p_items;
  shown.forEach(function (p) {
    var item = saved.filter(function (i) { return i.product_id === p.id; })[0];
    assert.equal(item.price_snapshot, p.pricing.isOnSale ? p.pricing.salePrice : p.price, p.name);
    assert.equal(item.regular_price_snapshot, p.price);
    assert.equal(item.discount_percent_snapshot, p.pricing.discountPercent);
    assert.equal(item.sale_id_snapshot, p.pricing.saleId);
  });
  assert.deepEqual(saved.slice(0, 3).map(function (i) { return i.discount_percent_snapshot; }), [20, 35, 0]);
  assert.equal(saved[0].sale_name_snapshot, 'PRIVATE-sale-name');
});

test('a sale that ended last night in New York is over', async function (t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T05:00:00Z') });
  var shop = fake.createShop();
  shop.tables.sales = [fake.sale({ ends_on: '2026-12-26' })];
  await send(inquiry([shop.tables.products[0].id]));
  assert.equal(shop.inquiries[0].p_items[0].price_snapshot, 325);

  t.mock.timers.setTime(Date.parse('2026-12-27T04:59:59Z'));
  await send(inquiry([shop.tables.products[0].id], { client_submission_id: fake.uuid('99', 2) }));
  assert.equal(shop.inquiries[1].p_items[0].price_snapshot, 260);
});

test('sending the same inquiry again saves nothing new', async function () {
  var shop = fake.createShop();
  var body = inquiry([shop.tables.products[0].id]);
  var first = await send(body), second = await send(body);
  assert.deepEqual([first.status, first.json.duplicate], [201, false]);
  assert.deepEqual([second.status, second.json.duplicate], [200, true]);
  assert.equal(second.json.inquiry_id, first.json.inquiry_id);
  assert.equal(shop.inquiries.length, 1);
});

test('an archived or unknown piece is refused by name, and nothing is saved', async function () {
  var shop = fake.createShop();
  var good = shop.tables.products[0].id, retired = shop.tables.products[1];
  retired.is_archived = true;
  for (var id of [retired.id, fake.uuid('77', 7)]) {
    var res = await send(inquiry([good, id]));
    assert.equal(res.status, 409);
    assert.deepEqual(res.json, { ok: false, error: 'product_unavailable', product_id: id });
  }
  assert.equal(shop.inquiries.length, 0);

  /* Unpublished since it went in the bag, but not retired: still worth asking about. */
  shop.tables.products[2].website_status = 'hidden';
  assert.equal((await send(inquiry([shop.tables.products[2].id]))).status, 201);
});

test('an incomplete or oversized inquiry never reaches the database', async function () {
  var shop = fake.createShop();
  var id = shop.tables.products[0].id;
  var customer = function (over) { return { customer: Object.assign(inquiry([]).customer, over) }; };
  var cases = [
    ['name_required', inquiry([id], customer({ name: ' ' }))],
    ['invalid_phone', inquiry([id], customer({ phone: '555-CAKE' }))],
    ['invalid_email', inquiry([id], customer({ email: 'nobody@' }))],
    ['invalid_state', inquiry([id], customer({ state: 'ZZ' }))],
    ['invalid_preferred_size', inquiry([id], customer({ preferred_size: '99' }))],
    ['no_items', inquiry([])],
    ['invalid_product_id', inquiry(['noor'])],
    ['invalid_submission_id', inquiry([id], { client_submission_id: '1' })],
    ['payload_too_large', inquiry([id], customer({ note: 'x'.repeat(17000) }))]
  ];
  for (var c of cases) assert.equal((await send(c[1])).json.error, c[0]);
  assert.equal((await send(null, { method: 'GET' })).status, 405);
  assert.equal(shop.requests.length, 0);
});

test('one address trying over and over is slowed down', async function () {
  var shop = fake.createShop();
  var headers = { 'x-forwarded-for': 'the same visitor' };
  var last;
  for (var i = 0; i < 9; i++) last = await send(inquiry([shop.tables.products[0].id]), { headers: headers });
  assert.equal(last.status, 429);
});
