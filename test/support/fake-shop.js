/* A stand-in for the App's database.
 *
 * It answers the same REST calls the functions in api/ make, from rows held in
 * memory, so the real functions can be run without credentials and without any
 * chance of touching the real shop. Everything in it is invented.
 *
 * Values the public must never see start with PRIVATE, so a test can look for
 * that word in an answer instead of listing every way it could get there. */

process.env.SUPABASE_URL = 'https://shop.invalid';
process.env.SUPABASE_SERVICE_KEY = 'PRIVATE-key';

var fixture = require('../fixtures/products.json').products;

function uuid(kind, n) { return '00000000-0000-4000-8000-' + kind + String(n).padStart(10, '0'); }

/* The fixture catalogue, turned back into the rows the App would hold. */
function rowsFromFixture() {
  var products = [], images = [];
  fixture.forEach(function (p, i) {
    products.push(product({
      id: p.id, slug: p.slug, sku: p.sku, name: p.name, description_en: p.description,
      price: p.price, website_availability: p.availability,
      fabric: p.garment_details.fabric, pieces: p.garment_details.pieces,
      created_at: '2026-08-0' + (9 - i) + 'T00:00:00Z'
    }));
    p.images.forEach(function (img, j) {
      images.push(image({ id: uuid('aa', i * 10 + j), product_id: p.id, public_url: img.src,
        is_primary: img.is_primary, width: img.width, height: img.height }));
    });
  });
  return { products: products, images: images };
}

function product(over) {
  return Object.assign({
    id: null, sku: null, name: '', description_en: '', price: 100,
    collection_name: null, collection_names: null,
    fabric: null, pieces: null, color: null, made: null, care: null,
    slug: null, website_status: 'published', website_availability: 'ready_now',
    website_published_at: '2026-08-01T00:00:00Z', created_at: '2026-08-01T00:00:00Z',
    size_inventory: { 38: 7313 }, status: 'PRIVATE-status', is_archived: null,
    fulfillment_note: null, garment_details: null, slug_aliases: null,
    cost: 'PRIVATE-cost', internal_notes: 'PRIVATE-notes'
  }, over);
}

function image(over) {
  return Object.assign({
    id: null, product_id: null, public_url: 'img/p1.webp', image_role: 'model', sort_order: 0,
    is_primary: false, show_on_website: true, alt_text: null, width: 1400, height: 2508,
    variants: null, created_at: '2026-08-01T00:00:00Z', storage_key: 'PRIVATE-storage-key'
  }, over);
}

function sale(over) {
  return Object.assign({
    id: uuid('5a', 1), name: 'PRIVATE-sale-name', public_heading: 'Winter Sale', public_subheading: '',
    enabled: true, scope_type: 'sitewide', default_discount_percent: 20, priority: 0,
    starts_on: '-infinity', ends_on: 'infinity'
  }, over);
}

/* ---------- the REST calls ---------- */

/* "a,b,c!inner(d,e)" -> ['a', 'b', 'c'] */
function selectedColumns(select) {
  return select.replace(/!\w+/g, '').replace(/\([^)]*\)/g, '').split(',');
}

function matches(value, test) {
  if (test === 'is.true') return value === true;
  if (test === 'not.is.true') return value !== true;
  if (test === 'not.is.false') return value !== false;
  if (test.indexOf('eq.') === 0) return String(value) === test.slice(3);
  if (test.indexOf('in.(') === 0) {
    return test.slice(4, -1).replace(/"/g, '').split(',').indexOf(String(value)) !== -1;
  }
  throw new Error('fake-shop does not know the filter ' + test);
}

function answer(status, body) {
  return { ok: status < 300, status: status,
    json: function () { return Promise.resolve(JSON.parse(JSON.stringify(body))); },
    text: function () { return Promise.resolve(JSON.stringify(body)); } };
}

function createShop() {
  var rows = rowsFromFixture();
  var shop = {
    tables: {
      products: rows.products, product_images: rows.images, product_collections: [],
      collections: [], sales: [], sale_collections: [], sale_products: [],
      website_settings: [], curated_edits: [], curated_edit_products: []
    },
    /* Every inquiry saved, and every request made. */
    inquiries: [], requests: [],
    /* Set to true to hand back every row whatever was asked for, which shows
       whether the code would still withhold them by itself. */
    ignoreFilters: false,
    /* Columns this database has not been given yet. */
    missingColumns: []
  };

  function read(table, params) {
    var rows = shop.tables[table];
    if (!rows) return answer(404, { code: '42P01', message: 'relation "' + table + '" does not exist' });
    var columns = selectedColumns(params.get('select'));
    var missing = columns.filter(function (c) { return shop.missingColumns.indexOf(c) !== -1; })[0];
    if (missing) return answer(400, { code: '42703', message: 'column ' + table + '.' + missing + ' does not exist' });

    var out = rows.filter(function (row) {
      return shop.ignoreFilters || Array.from(params.keys()).every(function (key) {
        return ['select', 'order', 'limit'].indexOf(key) !== -1 || matches(row[key], params.get(key));
      });
    });
    var order = (params.get('order') || '').split(',')[0].split('.');
    if (order[0]) {
      out = out.slice().sort(function (a, b) {
        var way = order[1] === 'desc' ? -1 : 1;
        return a[order[0]] < b[order[0]] ? -way : a[order[0]] > b[order[0]] ? way : 0;
      });
    }
    return answer(200, out.map(function (row) {
      var picked = {};
      columns.forEach(function (c) { picked[c] = row[c]; });
      return picked;
    }));
  }

  /* The promise the real function in sql/ makes, which test/sql checks against
     a real database: one submission id, one inquiry. */
  function saveInquiry(args) {
    var before = shop.inquiries.filter(function (i) {
      return i.p_client_submission_id === args.p_client_submission_id;
    })[0];
    if (before) return answer(200, [{ inquiry_id: before.id, duplicate: true }]);
    var saved = Object.assign({ id: uuid('1c', shop.inquiries.length + 1) }, args);
    shop.inquiries.push(saved);
    return answer(200, [{ inquiry_id: saved.id, duplicate: false }]);
  }

  shop.fetch = function (address, options) {
    var url = new URL(address);
    if (url.hostname !== 'shop.invalid') return Promise.reject(new Error('A test tried to reach ' + url.hostname));
    var path = url.pathname.replace('/rest/v1/', '');
    var method = (options && options.method) || 'GET';
    shop.requests.push({ method: method, path: path, params: url.searchParams });
    return Promise.resolve(path === 'rpc/create_website_inquiry' && method === 'POST'
      ? saveInquiry(JSON.parse(options.body)) : read(path, url.searchParams));
  };

  /* From here the functions in api/ talk to this shop and nothing else. */
  global.fetch = shop.fetch;
  return shop;
}

/* Runs one of the functions in api/ the way Vercel does, as if it had just
   started: the shop may have changed since the last call. */
function call(handler, request) {
  if (handler.forget) handler.forget();
  return callAgain(handler, request);
}

function callAgain(handler, request) {
  return new Promise(function (resolve, reject) {
    var res = { statusCode: 200, headers: {}, headersSent: false,
      setHeader: function (k, v) { res.headers[k.toLowerCase()] = v; },
      status: function (code) { res.statusCode = code; return res; },
      send: function (body) {
        res.headersSent = true;
        resolve({ status: res.statusCode, headers: res.headers, text: String(body) });
      },
      json: function (body) {
        res.headersSent = true;
        resolve({ status: res.statusCode, headers: res.headers, text: JSON.stringify(body), json: body });
      }
    };
    Promise.resolve(handler(Object.assign({ method: 'GET', query: {}, headers: {} }, request), res)).catch(reject);
  });
}

module.exports = { createShop: createShop, call: call, callAgain: callAgain, uuid: uuid, product: product, image: image, sale: sale };
