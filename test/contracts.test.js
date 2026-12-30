/* Rules written in two places that have to agree, and limits on the repository
 * itself. Nothing else would notice one of these drifting. */
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var execFileSync = require('child_process').execFileSync;
var fake = require('./support/fake-shop.js');
var front = require('./support/storefront.js');
var products = require('../api/products.js');
var settings = require('../api/site-settings.js');
var inquiries = require('../api/inquiries.js');
var share = require('../lib/share-page.js');

/* Values made inside the storefront's own context, as ordinary ones. */
function plain(v) { return JSON.parse(JSON.stringify(v)); }

test('there are exactly three functions', function () {
  assert.deepEqual(fs.readdirSync(path.join(front.ROOT, 'api')).sort(),
    ['inquiries.js', 'products.js', 'site-settings.js']);
});

test('AGENTS.md and CLAUDE.md are the same document under two titles', function () {
  var body = function (file) { return front.read(file).replace(/^# \S+ /, ''); };
  assert.ok(body('AGENTS.md') === body('CLAUDE.md'), 'edit both');
});

test('every photograph is asked for at a size and quality Vercel allows', function () {
  var images = JSON.parse(front.read('vercel.json')).images;
  var s = front.fromScript(['IMAGE_WIDTHS', 'IMAGE_QUALITY']);
  assert.deepEqual(plain(s.IMAGE_WIDTHS), images.sizes);
  assert.deepEqual([s.IMAGE_QUALITY], images.qualities);

  var page = share.sharePage(products.publicProduct(Object.assign(fake.product({ id: 'x', name: 'X' }), {
    images: [fake.image({ public_url: 'https://shop.supabase.co/storage/v1/object/public/product-images/x.jpg' })]
  })), 'x');
  var asked = page.match(/_vercel\/image\?[^"]*&amp;w=(\d+)&amp;q=(\d+)/);
  assert.ok(images.sizes.indexOf(Number(asked[1])) !== -1);
  assert.ok(images.qualities.indexOf(Number(asked[2])) !== -1);
});

test('the general link preview has the size both pages say it has', function () {
  var jpeg = fs.readFileSync(path.join(front.ROOT, 'img/og.jpg')), at = 2;
  /* Past the other blocks of the file, to the one that holds its size. */
  while (jpeg[at + 1] < 0xC0 || jpeg[at + 1] > 0xC2) at += 2 + jpeg.readUInt16BE(at + 2);
  var size = [jpeg.readUInt16BE(at + 7), jpeg.readUInt16BE(at + 5)];
  assert.ok(jpeg.length < 300 * 1024, 'some messaging apps skip a larger file');
  [front.read('index.html'), share.sharePage(null, 'nothing')].forEach(function (page) {
    assert.match(page, /og:image" content="https:\/\/www\.merakibysaima\.com\/img\/og\.jpg"/);
    ['width', 'height'].forEach(function (side, i) {
      assert.equal(Number(page.match(new RegExp('og:image:' + side + '" content="(\\d+)"'))[1]), size[i]);
    });
  });
});

test('a collection has the same address on the server and in the browser', function () {
  var browser = front.fromScript(['collectionSlug']).collectionSlug;
  var expected = { 'The Roselle Collection': 'the-roselle-collection', 'Saima’s Edit': 'saimas-edit',
    'Saima\'s Edit': 'saimas-edit', '  Été & Eid — 2026 ': 'ete-eid-2026', 'Noor-e-Shām': 'noor-e-sham', '!!!': '', '': '' };
  Object.keys(expected).forEach(function (name) {
    assert.equal(browser(name), expected[name], name);
    assert.equal(products.collectionSlug(name), expected[name], name);
  });
});

test('an address finds the same piece on the server and in the browser', function () {
  var list = [
    { id: '1', slug: 'noor', slug_aliases: ['rose', 'first-name'] },
    { id: '2', slug: 'rose', slug_aliases: [] },
    { id: '3', slug: null, slug_aliases: ['rose', 'third-name'] }
  ];
  var browser = front.fromScript(['findProductBySlug'], { PRODUCTS: list.map(function (p) {
    return { id: p.id, slug: p.slug || p.id, slugAliases: p.slug_aliases };
  }) });
  var expected = { noor: '1', 'first-name': '1', 'First-Name': '1', NOOR: '1', '3': '3', 'third-name': '3',
    /* A live address is never taken over by another piece's old one. */
    rose: '2', nothing: null };
  Object.keys(expected).forEach(function (slug) {
    var b = browser.findProductBySlug(slug), s = share.findBySlug(list, slug);
    assert.deepEqual([b && b.id, s && s.id], [expected[slug], expected[slug]], slug);
  });
});

test('the form, the endpoint and the database accept the same answers', function () {
  var html = front.read('index.html'), sql = front.read('sql/002_inquiry_state_preferred_size.sql');
  var options = function (name) {
    var select = html.match(new RegExp('<select[^>]*name="' + name + '"[\\s\\S]*?</select>'))[0];
    return Array.from(select.matchAll(/<option value="([^"]+)"/g), function (m) { return m[1]; }).sort();
  };
  var column = function (name) {
    var list = sql.match(new RegExp(name + ' is null or ' + name + ' in \\(([^)]*)\\)'))[1];
    return Array.from(list.matchAll(/'([^']+)'/g), function (m) { return m[1]; }).sort();
  };
  assert.deepEqual(options('state'), inquiries.US_STATES.slice().sort());
  assert.deepEqual(column('state'), inquiries.US_STATES.slice().sort());
  assert.deepEqual(options('preferred_size'), inquiries.PREFERRED_SIZES.slice().sort());
  assert.deepEqual(column('preferred_size'), inquiries.PREFERRED_SIZES.slice().sort());

  var browser = front.fromScript(['blank', 'normalizeUsPhone']);
  ['(201) 555-0123', '+1 201.555.0123', '‪201‑555‑0123‬', '1 201 555 0123', '101 555 0123',
    '201 155 0123', '555-CAKE', '+44 20 7946 0958', '', null].forEach(function (raw) {
    assert.equal(browser.normalizeUsPhone(raw), inquiries.normalizeUsPhone(raw), String(raw));
  });
});

test('trying again keeps an inquiry\'s id, even after a reload; changing it does not', function () {
  var stored = {}, made = 0;
  var open = function () {
    return front.fromScript(['SUBMISSION_KEY', 'currentSubmissionId', 'fingerprint', 'submissionId', 'retireSubmissionId'], {
      uuidv4: function () { made += 1; return 'id-' + made; },
      localStorage: { getItem: function (k) { return stored[k] || null; },
        setItem: function (k, v) { stored[k] = v; }, removeItem: function (k) { delete stored[k]; } } });
  };
  var asked = { customer: { name: 'A', phone: '2015550123' }, items: [1] };
  var changed = { customer: { name: 'A', phone: '2015550124' }, items: [1] };
  var page = open();
  assert.equal(page.submissionId(asked), 'id-1');
  assert.equal(page.submissionId(asked), 'id-1');
  assert.equal(open().submissionId(asked), 'id-1');
  assert.doesNotMatch(JSON.stringify(stored), /2015550123/, 'nothing personal is stored');
  assert.equal(page.submissionId(changed), 'id-2');
  page.retireSubmissionId();
  assert.equal(page.submissionId(changed), 'id-3');
});

test('every homepage section the server can send has a place on the page', function () {
  assert.deepEqual(Object.keys(front.fromScript(['SECTION_NODES']).SECTION_NODES).sort(),
    settings.publicSectionOrder(['campaign']).sort());
});

test('the browser is never given the database', function () {
  ['index.html', '404.html', 'script.js', 'styles.css'].forEach(function (file) {
    assert.doesNotMatch(front.read(file), /SUPABASE_(URL|SERVICE_KEY)|service_role|\/rest\/v1\//, file);
  });
});

test('the page for a wrong address works at any depth and measures nothing', function () {
  var html = front.read('404.html').replace(/<!--[\s\S]*?-->/g, '');
  var addresses = Array.from(html.matchAll(/(?:href|src)="([^"]*)"/g), function (m) { return m[1]; });
  assert.ok(addresses.indexOf('/#/collection') !== -1 && addresses.indexOf('/') !== -1, 'a way back');
  addresses.forEach(function (a) { assert.match(a, /^(\/|https:\/\/fonts\.)/, a); });
  assert.doesNotMatch(html, /<script|<iframe|facebook|openai/i);
});

test('only the site itself is published', function () {
  var SITE = ['index.html', '404.html', 'script.js', 'styles.css', 'robots.txt', 'sitemap.xml', 'vercel.json',
    'api', 'lib', 'img', '.gitignore', '.vercelignore'];
  var ignored = front.read('.vercelignore').split('\n').filter(function (l) { return l && l[0] !== '#'; });
  assert.equal(ignored.indexOf('lib'), -1, 'the functions need lib/');
  assert.ok(ignored.indexOf('img/source') !== -1);

  var tracked = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: front.ROOT, encoding: 'utf8' });
  tracked.trim().split('\n').forEach(function (file) {
    var top = file.split('/')[0];
    assert.ok(SITE.indexOf(top) !== -1 || ignored.indexOf(top) !== -1 || /\.md$/.test(file),
      file + ' would be public: add it to .vercelignore');
  });
});
