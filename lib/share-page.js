/* The small page behind /product/<slug>.
 *
 * Every view of the site lives behind a #, and a messaging app never sees that
 * part of an address, so a link to a piece used to preview as the homepage.
 * This page is what those apps read instead: the piece's photograph, name and
 * price. A person who opens the link is sent straight on to the piece.
 *
 * It decides nothing about the catalogue. api/products.js hands it finished
 * public products, so what is hidden, archived or on sale is already settled.
 */

/* Fixed rather than read from the request: a preview deployment must not hand
   out addresses of its own, and a Host header is something a caller can write. */
var SITE = 'https://www.merakibysaima.com';
var SITE_TITLE = 'Meraki by Saima — Hand-finished Pakistani womenswear';
var SITE_DESCRIPTION = 'A small, considered collection of hand-embroidered Pakistani womenswear, '
  + 'made in Lahore and shipped across the United States.';

/* One of images.sizes and images.qualities in vercel.json, or the optimizer
   refuses. It answers in JPEG to anything that does not ask for WebP, which is
   what the messaging apps need; the photograph itself is never touched. */
var PREVIEW_WIDTH = 800;
var PREVIEW_QUALITY = 85;
var OPTIMIZABLE = /^https:\/\/[a-z0-9]+\.supabase\.co\/storage\/v1\/object\/public\/product-images\//;

/* The storefront's own words, and its own answer for a value it does not know:
   see AVAILABILITY and mapProduct in script.js. */
var AVAILABILITY = {
  ready_now: 'Ready now',
  made_to_order: 'Made to order',
  both: 'Ready now, also made to order',
  sold_out: 'Sold out'
};

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* Leaves nothing that could end a string, a tag or an attribute. Half of a
   surrogate pair makes encodeURIComponent throw; that is not a real address. */
function encodeSlug(slug) {
  try { return encodeURIComponent(slug); } catch (e) { return ''; }
}

/* A piece with no slug answers to its id, as it does in the storefront. */
function slugOf(p) { return p.slug || p.id; }

/* The same order as findProductBySlug in script.js: a live address, then an old
   one, then either in the wrong case. */
function findBySlug(products, slug) {
  var live = products.filter(function (p) { return slugOf(p) === slug; })[0];
  if (live) return live;
  var old = products.filter(function (p) { return p.slug_aliases.indexOf(slug) !== -1; })[0];
  if (old) return old;
  var lower = slug.toLowerCase();
  return lower === slug ? null : findBySlug(products, lower);
}

/* What the piece costs today, as the storefront prints it. */
function priceText(p) {
  var value = p.pricing.isOnSale ? p.pricing.salePrice : p.pricing.regularPrice;
  if (typeof value !== 'number') return '';
  var digits = value % 1 ? 2 : 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency: p.currency, minimumFractionDigits: digits, maximumFractionDigits: digits
  }).format(value);
}

/* The photograph the piece's own page leads with. */
function previewImage(p) {
  var img = p.images.filter(function (i) { return i.is_primary; })[0] || p.images[0];
  if (!img) return null;
  if (!OPTIMIZABLE.test(img.src)) return { url: img.src, alt: img.alt || p.name };

  var out = {
    url: SITE + '/_vercel/image?url=' + encodeURIComponent(img.src) + '&w=' + PREVIEW_WIDTH + '&q=' + PREVIEW_QUALITY,
    alt: img.alt || p.name
  };
  if (img.width > 0 && img.height > 0) {
    out.width = Math.min(PREVIEW_WIDTH, img.width);
    out.height = Math.round(img.height * out.width / img.width);
  }
  return out;
}

function meta(attr, name, content) {
  return content == null || content === '' ? ''
    : '<meta ' + attr + '="' + name + '" content="' + esc(content) + '">\n';
}

/* `product` is null when there is no such piece to show. The page then carries
   the site's general card and still sends the visitor on, to the storefront's
   own "we couldn't find that piece". */
function sharePage(product, slug) {
  var encoded = encodeSlug(product ? slugOf(product) : slug);
  var price = product ? priceText(product) : '';
  var title = product ? product.name + (price ? ' · ' + price : '') : SITE_TITLE;
  var description = product
    ? (AVAILABILITY[product.availability] || AVAILABILITY.made_to_order) + '. Meraki by Saima.'
    : SITE_DESCRIPTION;
  var image = (product && previewImage(product))
    || { url: SITE + '/img/og.jpg', width: 1200, height: 630,
      alt: 'The Meraki by Saima logo beside a rose pink silk look with a saffron dupatta.' };
  var url = product ? SITE + '/product/' + encoded : SITE + '/';
  var hash = '#/product/' + encoded;

  return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
    + '<title>' + esc(title) + '</title>\n'
    + meta('name', 'description', description)
    /* For people passing links to each other. Search engines are given the
       storefront itself, not a page that only leads to it. */
    + meta('name', 'robots', 'noindex')
    + meta('name', 'theme-color', '#FBF8F4')
    + meta('property', 'og:type', 'website')
    + meta('property', 'og:site_name', 'Meraki by Saima')
    + meta('property', 'og:title', title)
    + meta('property', 'og:description', description)
    + meta('property', 'og:url', url)
    + meta('property', 'og:image', image.url)
    + meta('property', 'og:image:width', image.width)
    + meta('property', 'og:image:height', image.height)
    + meta('property', 'og:image:alt', image.alt)
    + meta('property', 'og:locale', 'en_US')
    + meta('name', 'twitter:card', 'summary_large_image')
    /* Replaces this page, so Back never returns to it, and keeps whatever an ad
       or a messaging app added to the address. Nothing is measured here: the
       storefront reports the one visit, and only with consent. */
    + '<script>location.replace("/" + location.search + "' + hash + '");</script>\n'
    + '</head>\n<body style="background:#FBF8F4;color:#2A1F22;font:16px/1.6 sans-serif;padding:24px">\n'
    + '<a style="color:inherit" href="/' + esc(hash) + '">'
    + esc(product ? 'See ' + product.name : 'See Meraki by Saima') + '</a>\n'
    + '</body>\n</html>\n';
}

module.exports = { sharePage: sharePage, findBySlug: findBySlug };
