'use strict';
/* The App works out a sale price for Saima's screen and this site works it out
   for the customer. They have to be the same number, so both repositories hold
   the same cases and each runs its own code over them. The App's half is
   tests/sale-price-cases.test.mjs. */
var test = require('node:test');
var assert = require('node:assert/strict');
var sales = require('../lib/sales.js');
var cases = require('./fixtures/sale-price-cases.json').cases;

cases.forEach(function (c) {
  test(c.name, function () {
    var ctx = sales.saleContext(c, new Date(c.now));
    var got = sales.resolvePricing({ id: 'p', price: c.price, saleCollectionIds: c.collections }, ctx);
    assert.deepEqual(got.isOnSale
      ? { saleId: got.saleId, salePrice: got.salePrice, discountPercent: got.discountPercent } : null, c.expect);
  });
});
