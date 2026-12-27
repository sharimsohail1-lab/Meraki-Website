/* What a piece costs, and on which days. */
var test = require('node:test');
var assert = require('node:assert/strict');
var sales = require('../lib/sales.js');
var shop = require('./support/fake-shop.js');

var PIECE = { id: shop.uuid('01', 1), price: 500, saleCollectionIds: ['c1'] };

function price(campaigns, rows, piece) {
  return sales.resolvePricing(piece || PIECE, sales.saleContext(Object.assign(
    { sales: campaigns, saleCollections: [], saleProducts: [] }, rows)));
}

test('prices and percentages round down, and neither is worked back from the other', function () {
  assert.equal(sales.priceFromPercent(497, 20), 397);
  assert.equal(sales.percentFromPrice(497, 399), 19);
  /* Dividing first lands a hair under 58 and shows 57. */
  assert.equal(sales.percentFromPrice(50, 21), 58);

  var p = price([shop.sale({ default_discount_percent: 20 })], {}, { id: PIECE.id, price: 497 });
  assert.deepEqual([p.isOnSale, p.regularPrice, p.salePrice, p.discountPercent], [true, 497, 397, 20]);
});

test('the winning sale: closest scope, then priority, then lower price, then id', function () {
  var member = function (id) { return { sale_id: id, product_id: PIECE.id, pricing_mode: 'default' }; };
  var wide = shop.sale({ id: 'wide', default_discount_percent: 50, priority: 99 });
  var group = shop.sale({ id: 'group', scope_type: 'collections', default_discount_percent: 30, priority: 50 });
  var piece = shop.sale({ id: 'piece', scope_type: 'products', default_discount_percent: 10 });
  var rows = { saleCollections: [{ sale_id: 'group', collection_id: 'c1' }], saleProducts: [member('piece')] };

  assert.equal(price([wide, group, piece], rows).saleId, 'piece');
  assert.equal(price([wide, group], rows).saleId, 'group');

  var one = shop.sale({ id: 'a', default_discount_percent: 40, priority: 1 });
  var two = shop.sale({ id: 'b', default_discount_percent: 10, priority: 2 });
  assert.equal(price([one, two]).saleId, 'b', 'priority beats a bigger discount');

  two.priority = 1;
  assert.equal(price([two, one]).saleId, 'a', 'then the lower price');
  two.default_discount_percent = 40;
  assert.equal(price([two, one]).saleId, 'a', 'then the id, so the answer never flickers');
  assert.equal(price([two, one]).salePrice, 300, 'discounts never add up');
});

test('a piece can be priced by hand or left out, and only inside the sale\'s scope', function () {
  var row = { sale_id: 's', product_id: PIECE.id, pricing_mode: 'sale_price', sale_price: 399 };
  var campaign = shop.sale({ id: 's' });
  assert.equal(price([campaign], { saleProducts: [row] }).salePrice, 399);

  row.pricing_mode = 'exclude';
  assert.equal(price([campaign], { saleProducts: [row] }).isOnSale, false);

  /* A row left behind after the piece moved out of the collection. */
  row.pricing_mode = 'percent'; row.discount_percent = 40;
  var elsewhere = shop.sale({ id: 's', scope_type: 'collections' });
  assert.equal(price([elsewhere], { saleProducts: [row],
    saleCollections: [{ sale_id: 's', collection_id: 'another' }] }).isOnSale, false);
});

test('no sale can make a piece free, dearer or unpriced', function () {
  [0, 100, 150, -20].forEach(function (percent) {
    assert.equal(price([shop.sale({ default_discount_percent: percent })]).isOnSale, false, percent + '%');
  });
  assert.equal(price([shop.sale()], {}, { id: PIECE.id, price: null }).isOnSale, false);
});

test('a sale runs from midnight to midnight in New York, both days included', function () {
  var s = shop.sale({ starts_on: '2026-12-26', ends_on: '2026-12-27' });
  var live = function (utc) { return sales.isSaleActive(s, sales.todayInNewYork(new Date(utc))); };
  assert.equal(live('2026-12-26T04:59:59Z'), false, 'still the 25th in New York');
  assert.equal(live('2026-12-26T05:00:00Z'), true);
  assert.equal(live('2026-12-28T04:59:59Z'), true, 'the last second of the 27th');
  assert.equal(live('2026-12-28T05:00:00Z'), false);

  /* Summer time, when New York is an hour nearer. */
  assert.equal(sales.todayInNewYork(new Date('2026-07-04T03:59:59Z')), '2026-07-03');
  assert.equal(sales.todayInNewYork(new Date('2026-07-04T04:00:00Z')), '2026-07-04');
});

test('open-ended dates work, and a date nobody can read means no sale', function () {
  assert.equal(sales.isSaleActive(shop.sale(), '2026-12-26'), true);
  assert.equal(sales.isSaleActive(shop.sale({ enabled: false }), '2026-12-26'), false);
  [null, '', 'soon', '12/26/2026', 'infinity'].forEach(function (bad) {
    assert.equal(sales.isSaleActive(shop.sale({ starts_on: bad }), '2026-12-26'), false, 'start ' + bad);
  });
  [null, '', 'later', '-infinity'].forEach(function (bad) {
    assert.equal(sales.isSaleActive(shop.sale({ ends_on: bad }), '2026-12-26'), false, 'end ' + bad);
  });
});

test('a stored price is never kept past midnight in New York', function () {
  assert.equal(sales.pricedCacheControl(new Date('2026-12-26T17:00:00Z')),
    'public, max-age=0, s-maxage=300, stale-while-revalidate=3600');

  for (var minute = 0; minute < 24 * 60; minute += 7) {
    var now = new Date(Date.UTC(2026, 11, 26, 5, minute, 30));
    var midnight = Date.UTC(2026, 11, 27, 5);
    var ages = sales.pricedCacheControl(now).match(/s-maxage=(\d+), stale-while-revalidate=(\d+)/);
    assert.ok(now.getTime() + (Number(ages[1]) + Number(ages[2])) * 1000 <= midnight, now.toISOString());
  }
});
