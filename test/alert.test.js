/* The email that says an inquiry has come in. The sender here is made up:
   nothing in this file can reach Resend. */
var test = require('node:test');
var assert = require('node:assert/strict');
var fake = require('./support/fake-shop.js');
var alert = require('../lib/alert.js').notifyNewInquiry;
var inquiries = require('../api/inquiries.js');

var visitor = 0;

/* A shop, and a stand-in for Resend that `answer` speaks for. */
function setUp(t, answer, env) {
  var shop = fake.createShop(), mail = [];
  var shopFetch = global.fetch, before = {};
  var set = Object.assign({ RESEND_API_KEY: 'made-up-key', VERCEL_ENV: 'production' }, env);
  Object.keys(set).forEach(function (k) {
    before[k] = process.env[k];
    if (set[k] === null) delete process.env[k]; else process.env[k] = set[k];
  });
  t.after(function () {
    Object.keys(before).forEach(function (k) {
      if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k];
    });
  });
  t.mock.method(console, 'error', function () {});
  alert.forget();
  global.fetch = function (address, options) {
    if (String(address) !== 'https://api.resend.com/emails') return shopFetch(address, options);
    mail.push({ headers: options.headers, body: JSON.parse(options.body), saved: shop.inquiries.length });
    return answer ? answer(options) : Promise.resolve({ ok: true, status: 200 });
  };
  return { shop: shop, mail: mail };
}

function send(shop, n) {
  visitor += 1;
  return fake.call(inquiries, { method: 'POST',
    headers: { 'x-forwarded-for': 'alert-visitor-' + visitor, 'content-type': 'application/json' },
    body: { client_submission_id: fake.uuid('77', n || 1),
      customer: { name: 'PRIVATE Person', phone: '(201) 555-0123', email: 'private@example.com',
        state: 'NJ', preferred_size: '40', note: 'PRIVATE note' },
      items: [{ product_id: shop.tables.products[0].id }] } });
}

test('a saved inquiry is announced once, with nothing about the customer', async function (t) {
  var s = setUp(t);
  assert.equal((await send(s.shop)).status, 201);
  assert.equal(s.mail.length, 1);
  assert.equal(s.mail[0].saved, 1, 'saved first');
  assert.deepEqual(s.mail[0].body.to, ['hello@merakibysaima.com']);
  assert.equal(s.mail[0].headers['Idempotency-Key'], 'inquiry-' + s.shop.inquiries[0].id);
  assert.doesNotMatch(JSON.stringify(s.mail[0].body), /private|555|NOOR|NJ/i);

  assert.equal((await send(s.shop)).json.duplicate, true);
  assert.equal(s.mail.length, 1, 'a repeat is not announced again');
});

test('an email that fails costs the customer nothing', async function (t) {
  var failures = [
    function () { return Promise.resolve({ ok: false, status: 500 }); },
    function () { return Promise.reject(new Error('no network')); },
    function () { throw new Error('broken'); }
  ];
  for (var i = 0; i < failures.length; i++) {
    var s = setUp(t, failures[i]);
    var res = await send(s.shop);
    assert.deepEqual([res.status, res.json.ok, s.shop.inquiries.length, s.mail.length], [201, true, 1, 1]);
    t.mock.restoreAll();
  }
});

test('an email that hangs is given up on', async function (t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  var s = setUp(t, function (options) {
    return new Promise(function (resolve, reject) {
      options.signal.addEventListener('abort', function () { reject(options.signal.reason); });
      setImmediate(function () { t.mock.timers.tick(3000); });
    });
  });
  assert.equal((await send(s.shop)).status, 201);
  assert.equal(s.mail.length, 1);
});

test('nothing is sent when nothing was saved, from a preview, or without a key', async function (t) {
  var s = setUp(t);
  s.shop.tables.products[0].is_archived = true;
  assert.equal((await send(s.shop)).status, 409);
  assert.equal(s.mail.length, 0);
  t.mock.restoreAll();

  var quiet = [{ VERCEL_ENV: 'preview' }, { VERCEL_ENV: null }, { RESEND_API_KEY: null }];
  for (var i = 0; i < quiet.length; i++) {
    s = setUp(t, null, quiet[i]);
    assert.equal((await send(s.shop)).status, 201);
    assert.equal(s.mail.length, 0, JSON.stringify(quiet[i]));
    t.mock.restoreAll();
  }
});

test('a flood of inquiries does not use up the day\'s emails', async function (t) {
  var s = setUp(t);
  for (var n = 1; n <= 25; n++) assert.equal((await send(s.shop, n)).status, 201);
  assert.equal(s.shop.inquiries.length, 25);
  assert.equal(s.mail.length, 20);
});
