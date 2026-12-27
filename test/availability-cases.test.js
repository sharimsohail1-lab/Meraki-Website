'use strict';
/* The App tells Saima what a piece shows here, and this site shows it. Both
   repositories hold the same cases and each runs its own code over them. The
   App's half is tests/availability-cases.test.mjs. */
var test = require('node:test');
var assert = require('node:assert/strict');
var fake = require('./support/fake-shop.js');
var products = require('../api/products.js');
var cases = require('./fixtures/availability-cases.json').cases;

cases.forEach(function (c) {
  test(c.name, async function () {
    var shop = fake.createShop();
    Object.assign(shop.tables.products[0], { website_availability: c.chosen, size_inventory: c.sizes, status: c.status });
    var piece = (await fake.call(products)).json.products[0];
    assert.equal(piece.availability, c.expect);
    assert.equal('status' in piece, false, 'the status itself is not published');
  });
});
