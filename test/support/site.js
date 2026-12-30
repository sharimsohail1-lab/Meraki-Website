/* The whole site on this computer: the real pages and the real functions in
 * api/, with the invented shop behind them. */
var http = require('http');
var fs = require('fs');
var path = require('path');
var ROOT = require('./storefront.js').ROOT;

var FUNCTIONS = {
  '/api/products': require('../../api/products.js'),
  '/api/site-settings': require('../../api/site-settings.js'),
  '/api/inquiries': require('../../api/inquiries.js')
};
var TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg' };

/* Tests must never use the real pixels, even against a stub. */
function withStubPixels(source) {
  return source.replace(/^(var META_PIXEL_ID = ').*(';)$/m, '$1stub-meta$2')
    .replace(/^(var OPENAI_ADS_PIXEL_ID = ').*(';)$/m, '$1stub-openai$2');
}

/* The shop may have changed since the last request. */
function run(fn, req, res) {
  if (fn.forget) fn.forget();
  return fn(req, res);
}

function serve() {
  var server = http.createServer(function (req, res) {
    var url = new URL(req.url, 'http://localhost');
    res.status = function (code) { res.statusCode = code; return res; };
    res.json = function (body) { res.end(JSON.stringify(body)); };
    res.send = function (body) { res.end(body); };

    /* The one rewrite in vercel.json. */
    if (url.pathname.indexOf('/product/') === 0) {
      req.query = { share: decodeURIComponent(url.pathname.slice(9)) };
      return run(FUNCTIONS['/api/products'], req, res);
    }
    var fn = FUNCTIONS[url.pathname];
    if (fn) {
      var chunks = [];
      req.on('data', function (c) { chunks.push(c); });
      req.on('end', function () {
        req.query = Object.fromEntries(url.searchParams);
        req.body = Buffer.concat(chunks).toString('utf8');
        run(fn, req, res);
      });
      return;
    }

    var file = path.join(ROOT, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
    fs.readFile(file, function (err, body) {
      if (err) {
        /* As Vercel does it. */
        res.statusCode = 404;
        res.setHeader('Content-Type', TYPES['.html']);
        res.end(fs.readFileSync(path.join(ROOT, '404.html')));
        return;
      }
      res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
      res.end(path.basename(file) === 'script.js' ? withStubPixels(body.toString('utf8')) : body);
    });
  });
  return new Promise(function (resolve) {
    server.listen(0, '127.0.0.1', function () {
      resolve({ address: 'http://127.0.0.1:' + server.address().port,
        close: function () { server.closeAllConnections(); server.close(); } });
    });
  });
}

module.exports = { serve: serve };
