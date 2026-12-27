/* Meraki by Saima — site behaviour.

   Product data enters through exactly one door: mapProduct(). Everything below
   the mapping layer renders the normalised shape and neither knows nor cares
   where a product came from — today /api/products, tomorrow the same endpoint
   backed by Supabase. Only the endpoint's data source changes. */

/* ============================================================================
   MAPPING LAYER — the only place that understands the published contract
   ========================================================================== */

/* How each availability value presents to a customer.

   Availability is an inventory state and nothing more. It says whether a piece
   exists now or is cut to order; it cannot say how quickly Saima ships, so the
   website never derives a shipping time from it. A quantity is likewise never
   implied — the contract carries no stock counts. Which sizes exist is the only
   stock-shaped fact on the page, and that comes from `sizes`.

   A per-piece timing promise belongs to the app, in `fulfillment_note`. */
var AVAILABILITY = {
  ready_now:     { label: 'Ready now',                      dot: '#7A8B5A' },
  made_to_order: { label: 'Made to order',                  dot: '#A6802E' },
  both:          { label: 'Ready now · also made to order', dot: '#7A8B5A' },
  /* Worked out by the server from what is left, never chosen in the app. */
  sold_out:      { label: 'Sold out',                       dot: '#8F8480' }
};

var GARMENT_ROWS = [
  ['fabric', 'Fabric'],
  ['pieces', 'Pieces'],
  ['color',  'Color'],
  ['made',   'Made'],
  ['care',   'Care']
];

/* TEMPORARY, for launch. The catalogue carries sizing from several eras — some
   pieces list S/M, some list 38–46, some list nothing — so offering a size
   would mean offering a different vocabulary depending on which piece a
   customer happened to open. Until Ready Now and Made to Order have a sizing
   model of their own, size is settled in the follow-up conversation instead.
 *
 * Presentation only, and deliberately one switch. /api/products keeps
 * returning `sizes`, mapProduct keeps mapping them, and no stored data is
 * touched — so re-enabling this is this line, with nothing to migrate.
 *
 * Everything that reads it: the PDP size block, the Add to Inquiry button's
 * requirements, and the places the global size note is shown (a "sizes 38–46"
 * claim is confusing next to a page that offers no sizes). */
var SHOW_SIZE_SELECTION = false;

/* Never shown to a customer. The app keeps a custom option for its own use, but
   the storefront offers only sizes that actually exist — someone needing custom
   sizing says so in the inquiry note. */
var HIDDEN_SIZE_LABELS = ['other / custom', 'other', 'custom'];

function isPublicSize(label) {
  return !blank(label) && HIDDEN_SIZE_LABELS.indexOf(String(label).trim().toLowerCase()) === -1;
}

function blank(v) { return v === null || v === undefined || String(v).trim() === ''; }

function formatPrice(value, currency) {
  if (blank(value)) return '';
  if (typeof value !== 'number') return String(value);   /* already formatted */
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency', currency: currency || 'USD',
      /* $135, but never $149.5. */
      minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: value % 1 ? 2 : 0
    }).format(value);
  } catch (e) {
    return '$' + value;
  }
}

/* srcset has its own grammar: candidates are comma-separated and, inside a
   candidate, whitespace separates the URL from its descriptor. A URL carrying
   either character therefore cannot be written literally — it has to be
   percent-encoded, or the candidate list is misparsed.

   Only literal spaces and commas are touched, so a URL that already arrives
   percent-encoded is left exactly as it is rather than double-encoded. */
function srcsetSafeUrl(url) {
  return String(url).replace(/\s/g, '%20').replace(/,/g, '%2C');
}

/* The real pixel width of a rendition.

   The app keys its renditions by the LONGEST SIDE it targeted, not by the
   width of the file it produced. For a portrait photograph those are very
   different things: the "1400" rendition of a 937x1679 master is 781x1400, not
   1400 wide. Emitting `… 1400w` for a 781px file tells the browser it is
   getting nearly twice the detail it actually gets, and the browser then
   settles for a file far too small for the slot.

   A `w` descriptor must state the file's real width, so it is derived here
   from the master's aspect ratio. The clamp is what makes the derivation safe:
   the app never upscales, so no rendition can be wider than its master. If the
   longest-side reading is ever wrong for some image, this understates rather
   than overstates — and understating makes a browser pick a LARGER file, which
   costs bytes rather than sharpness. */
function variantWidth(key, masterW, masterH) {
  if (!(masterW > 0) || !(masterH > 0) || !(key > 0)) return null;
  var w = masterH > masterW ? Math.round(key * masterW / masterH) : key;
  return Math.max(1, Math.min(w, masterW));
}

/* "…/560.webp 313w, …/960.webp 536w, …/master.webp 937w".
 *
 * The master is included as a candidate on purpose. Once a srcset exists the
 * browser chooses only from it, so without the master the widest thing on
 * offer for Steel Grey would be 781px — narrower than a desktop gallery needs,
 * and guaranteed to look soft no matter how honest the other descriptors are.
 *
 * Descriptors can only be derived when the master's dimensions are known. If
 * they are not, no srcset is emitted at all and `src` — the master — serves.
 * Heavier, but never a lie about how much detail a file holds. */
/* The width to advertise for one rendition.
 *
 * A `w` descriptor is a claim about how many pixels a file actually holds, and
 * the browser picks on that claim alone. Get it wrong upward and it chooses a
 * file too small while believing it chose well — which is what was happening:
 * a rendition filed under "560" measured 233px across, we advertised it at
 * 312w, and a 234px card took it with what looked like a third to spare and
 * actually had none.
 *
 * So a measured width wins outright. The estimate below is only for images the
 * app has not measured yet, and it is what the keys appear to mean when read as
 * a bounding height — good enough to order the ladder, never good enough to
 * trust over a real number. */
function renditionWidth(key, dims, masterW, masterH) {
  var measured = dims && dims[key];
  if (measured && measured.width > 0) return Math.round(measured.width);
  return variantWidth(key, masterW, masterH);
}

function srcsetFrom(variants, src, masterW, masterH, dims) {
  if (variants) {
    var keys = Object.keys(variants)
      .map(Number)
      .filter(function (k) { return k > 0 && !blank(variants[k]); })
      .sort(function (a, b) { return a - b; });

    if (keys.length) {
      var parts = [];
      var seenWidth = {};
      var seenUrl = {};
      var add = function (url, width) {
        /* Two candidates sharing a width is invalid srcset; after clamping to
           the master, small masters can collapse several keys onto one. And a
           rendition whose URL is simply the master — which happens when the
           app had nothing to downscale — must not be offered twice at two
           different widths, since only one of them can be true. */
        if (!width || blank(url) || seenWidth[width]) return;
        var safe = srcsetSafeUrl(url);
        if (seenUrl[safe]) return;
        seenWidth[width] = true;
        seenUrl[safe] = true;
        parts.push(safe + ' ' + width + 'w');
      };

      /* The master goes in first because its width is known outright rather
         than derived, so if a rendition turns out to be the master under
         another name the authoritative number is the one that survives. */
      add(src, masterW > 0 ? Math.round(masterW) : null);
      keys.forEach(function (k) { add(variants[k], renditionWidth(k, dims, masterW, masterH)); });

      /* Ascending by width: the browser does not care, but a human reading
         View Source does. */
      parts.sort(function (a, b) {
        return parseInt(a.split(' ').pop(), 10) - parseInt(b.split(' ').pop(), 10);
      });
      if (parts.length > 1) return parts.join(', ');
    }
  }
  return '';   /* nothing to choose between: let src serve */
}

/* ---------------------------------------------------------------------------
 * Vercel's image optimizer.
 *
 * Photographs live in Supabase Storage, where every byte sent to a visitor is
 * counted against the project. Asked for through /_vercel/image, a photograph
 * is fetched from Storage once per width, re-encoded, and served from Vercel's
 * edge to everyone after that — so what a visitor downloads is both smaller and
 * no longer Supabase's to send.
 *
 * WIDTHS and QUALITY must match `images` in vercel.json exactly: the optimizer
 * refuses any other value. 85 was chosen by eye against the masters, on
 * embroidery and plain silk at full size; lower settings visibly smear a weave.
 *
 * Only the photographs on a page go through it. The viewer still opens the
 * untouched master, and the master is what every <img src> names, so nothing
 * depends on the optimizer being there. If it ever refuses — a used-up monthly
 * allowance, a local server that has no such route — the page falls back to the
 * app's own renditions and then to the master. See the error listener below.
 *
 * Setting IMAGE_OPTIMIZER to false turns the whole thing off. */
var IMAGE_OPTIMIZER = true;
var IMAGE_WIDTHS = [320, 540, 800, 1080, 1440];
var IMAGE_QUALITY = 85;
var IMAGE_SOURCE = /^https:\/\/[a-z0-9]+\.supabase\.co\/storage\/v1\/object\/public\/product-images\//;

/* The optimizer never enlarges, so a width past the master's own simply returns
   the master's pixels re-encoded. Each candidate is therefore described by the
   smaller of the two — the file's real width — and the list stops at the first
   one that reaches it.

   Without a known width every size is offered at face value. The largest may
   then claim more than it holds, but it is still the most detailed file there
   is, so the claim can never lose a sharper one. */
function optimizedSrcset(src, masterW) {
  if (blank(src) || !IMAGE_SOURCE.test(src)) return '';
  var out = [];
  for (var i = 0; i < IMAGE_WIDTHS.length; i++) {
    var w = IMAGE_WIDTHS[i];
    out.push('/_vercel/image?url=' + encodeURIComponent(src) + '&w=' + w + '&q=' + IMAGE_QUALITY
      + ' ' + (masterW > 0 ? Math.min(w, Math.round(masterW)) : w) + 'w');
    if (masterW > 0 && w >= masterW) break;
  }
  return out.join(', ');
}

/* What this image should offer the browser right now, and what to try if that
   fails. */
function imageSrcset(image) {
  return (IMAGE_OPTIMIZER && image.optimized) || image.srcset || '';
}

/* Ordered by sort_order, with the primary photograph first. Every renderer
   treats images[0] as the hero, so hero selection is decided once, here. */
function mapImages(list, fallbackAlt) {
  var imgs = (list || [])
    .map(function (raw, i) {
      var img = (typeof raw === 'string') ? { src: raw } : (raw || {});
      return {
        src: img.src,
        alt: blank(img.alt) ? fallbackAlt : img.alt,
        width: img.width || null,
        height: img.height || null,
        isPrimary: img.is_primary === true,
        order: typeof img.sort_order === 'number' ? img.sort_order : i,
        srcset: srcsetFrom(img.variants, img.src, img.width, img.height, img.variant_dimensions),
        optimized: optimizedSrcset(img.src, img.width)
      };
    })
    .filter(function (img) { return !blank(img.src); });

  imgs.sort(function (a, b) { return a.order - b.order; });

  for (var i = 0; i < imgs.length; i++) {
    if (imgs[i].isPrimary) { imgs.unshift(imgs.splice(i, 1)[0]); break; }
  }
  return imgs;
}

/* [label, value] pairs worth showing. A blank value is dropped rather than
   rendered as a labelled row with nothing beside it. */
function mapGarmentDetails(details) {
  var g = details || {};
  return GARMENT_ROWS
    .map(function (row) { return [row[1], g[row[0]]]; })
    .filter(function (row) { return !blank(row[1]); })
    .map(function (row) { return { key: null, label: row[0], values: [String(row[1]).trim()] }; });
}

/* The garment specification, as the endpoint decided it.
 *
 * /api/products already filtered the hidden and the blank, ordered the rows and
 * named them, so there is nothing left to decide here: what arrives is what
 * prints. The older `garment_details` shape is read only as a fallback, for the
 * minutes during a deploy when a browser can be holding this script while a
 * cached response still predates garment_specs. */
function mapGarmentSpecs(raw) {
  if (!Array.isArray(raw.garment_specs)) return mapGarmentDetails(raw.garment_details);

  return raw.garment_specs.map(function (row) {
    if (!row || blank(row.label) || !Array.isArray(row.values)) return null;
    var values = row.values
      .map(function (v) { return blank(v) ? '' : String(v).trim(); })
      .filter(Boolean);
    return values.length
      ? { key: row.key || null, label: String(row.label).trim(), values: values }
      : null;
  }).filter(Boolean);
}

/* The single door product data comes through. Everything downstream renders
   this shape and never touches the raw payload. */
/* The endpoint's resolved pricing, made safe to read.

   Nothing here decides anything: it normalises an absent or half-formed
   `pricing` block — a browser holding a script from before the field existed,
   or a deployment that predates migration 034 — down to "not on sale at the
   regular price". Scope, overrides, precedence and rounding are the server's,
   and this file must never reproduce them. */
function mapPricing(raw) {
  var price = typeof raw.price === 'number' ? raw.price : null;
  var p = raw.pricing;
  var onSale = !!(p && p.isOnSale === true
    && typeof p.salePrice === 'number'
    && typeof p.regularPrice === 'number'
    && typeof p.discountPercent === 'number'
    && p.discountPercent > 0);

  var regular = (p && typeof p.regularPrice === 'number') ? p.regularPrice : price;
  return {
    regularPrice: regular,
    effective: onSale ? p.salePrice : regular,
    isOnSale: onSale,
    discountPercent: onSale ? p.discountPercent : 0,
    saleId: onSale ? (p.saleId || null) : null,
    salePublicHeading: (p && typeof p.salePublicHeading === 'string') ? p.salePublicHeading : '',
    salePublicSubheading: (p && typeof p.salePublicSubheading === 'string') ? p.salePublicSubheading : ''
  };
}

function mapProduct(raw) {
  if (!raw || blank(raw.id)) return null;
  var avail = AVAILABILITY[raw.availability] || AVAILABILITY.made_to_order;
  var sizes = (raw.sizes || []).filter(isPublicSize);
  var sp = mapPricing(raw);

  return {
    id: raw.id,
    slug: blank(raw.slug) ? raw.id : raw.slug,
    /* Addresses this piece used to answer to, for resolving old links only —
       never for building new ones. The endpoint already sanitises them and
       always sends a list; the guard here is for a browser holding a cached
       script from before the field existed. */
    slugAliases: Array.isArray(raw.slug_aliases) ? raw.slug_aliases : [],
    sku: raw.sku || null,
    name: raw.name || '',
    description: raw.description || '',
    /* The price the customer is actually being offered — the sale price when a
       campaign covers this piece, the regular price otherwise. Everything that
       shows a customer a number, or reports one to an ad platform, reads this,
       so a piece cannot be $500 on the homepage and $400 on its own page.

       The regular price is kept beside it, for the struck-through line only. */
    price: formatPrice(sp.effective, raw.currency),
    priceValue: sp.effective,
    regularPrice: formatPrice(sp.regularPrice, raw.currency),
    regularPriceValue: sp.regularPrice,
    /* Already decided by the server: scope, overrides, the winner between
       overlapping campaigns and the rounding. The percent is displayed exactly
       as given and never re-derived from the two prices — $497 down to $399 is
       19%, and computing it back from the prices is how that becomes 20%. */
    isOnSale: sp.isOnSale,
    discountPercent: sp.discountPercent,
    saleId: sp.saleId,
    saleHeading: sp.salePublicHeading,
    saleSubheading: sp.salePublicSubheading,
    currency: raw.currency || 'USD',
    collections: raw.collection_names || [],
    availability: raw.availability || 'made_to_order',
    availabilityLabel: avail.label,
    dot: avail.dot,
    /* The piece's own note, exactly as the app stores it. Kept raw: what the
       page actually shows is resolved at render time by
       getEffectiveFulfillment(), because it may depend on a global setting
       that arrives separately. Nothing is ever written back. */
    fulfillmentNote: blank(raw.fulfillment_note) ? '' : String(raw.fulfillment_note).trim(),
    /* May legitimately be empty: the size selector then hides itself and the
       piece can still be added to an inquiry without one. */
    sizes: sizes,
    specs: mapGarmentSpecs(raw),
    images: mapImages(raw.images, raw.name || ''),
    /* The same mapping as the gallery — same variants, same truthful width
       descriptors, same master fallback — but a separate array, so nothing
       downstream can reach one set while meaning the other. */
    customerPhotos: mapImages(raw.customer_photos, raw.name || ''),
    publishedAt: raw.published_at || null
  };
}

function mapProducts(list) {
  return (list || []).map(mapProduct).filter(Boolean);
}

/* What the page should say about timing for one piece, right now.
 *
 * Two sources, and the piece's own note always wins:
 *
 *   ready_now      note → the note;  blank → nothing. The global made-to-order
 *                  lead time is a promise about making a piece, and a piece
 *                  that already exists is not being made. It must not apply.
 *   made_to_order  note → the note;  blank → the global lead time
 *   both           note → the note;  blank → the global lead time
 *   sold_out       nothing: any timing would be a promise about a piece that
 *                  has gone.
 *
 * Blank on both sides means no line at all, never an empty one.
 *
 * Presentation only. The global value is read each time it is needed rather
 * than copied into the product, so changing the lead time in the app changes
 * every piece that relies on it, with nothing to migrate and nothing to go
 * stale. It is deliberately not part of the API contract.
 */
function getEffectiveFulfillment(product, settings) {
  if (!product || product.availability === 'sold_out') return '';
  if (!blank(product.fulfillmentNote)) return String(product.fulfillmentNote).trim();
  /* Only ready_now is excluded, so an unrecognised availability falls back the
     same way mapProduct's label does — made to order. */
  if (product.availability === 'ready_now') return '';
  var lead = settings && settings.made_to_order_lead_time;
  return blank(lead) ? '' : String(lead).trim();
}

/* Where the published catalogue and the operational settings are read from.
   Same origin, so no CORS, no credentials, no cookies. */
var PRODUCTS_ENDPOINT = '/api/products';
var SETTINGS_ENDPOINT = '/api/site-settings';

/* Everything Saima maintains in the app. Blank until the fetch resolves, and
   blank again if it fails — every consumer hides the line it cannot fill, so a
   settings outage costs a few footer lines rather than the whole storefront. */
function blankSettings() {
  return {
    whatsapp: null, contact_email: null,
    instagram_url: null, location: null, made_to_order_lead_time: null,
    size_service_note: null, inquiry_response_note: null
  };
}
var SETTINGS = blankSettings();

/* The normalised catalogue every renderer reads. Empty until the fetch below
   resolves; it is mutated in place rather than reassigned so nothing can end up
   holding a reference to a stale array. */
var PRODUCTS = [];

var state = { filter:'all', slug:null, collection:null, edit:null, size:null, shot:0, bag:[], sent:false,
  /* Where the piece on screen was opened from, and whether leaving it is a
     step back rather than a fresh navigation. See resolveReturn(). */
  returnTo:null, inExcursion:false,
  /* Which view is on screen, and whether the visitor has yet to be shown the
     thank-you for an inquiry that finished sending while they were elsewhere. */
  view:null, sentUnseen:false };

/* Is the catalogue usable yet? 'loading' | 'ready' | 'error'.

   Nothing is known until /api/products answers, so the page starts in
   'loading' and every view renders its waiting state from the outset. */
var catalogue = { status: 'loading' };

/* Deliberately holds no product data of its own: the catalogue lives in
   PRODUCTS and response caching belongs to the CDN, not to the page. */
function setCatalogueState(status) {
  catalogue.status = status;
  dataChanged();
}

var $ = function (s) { return document.querySelector(s); };
var byId = function (id) { return document.getElementById(id); };

/* Identity is the id — a UUID once live. Never used in a URL. */
function findProduct(id) {
  return PRODUCTS.filter(function (p) { return p.id === id; })[0] || null;
}

/* Routing is the slug — human, shareable, stable across renames. Both return
   null when unknown, including while the catalogue is still empty; callers
   must handle that rather than assume a product came back.
 *
 * Two passes, and the order is the whole point. A piece's own slug is checked
 * against every piece before any alias is considered, so a live address can
 * never be shadowed by some other piece's history. If bad data ever gave one
 * piece an alias equal to another's canonical slug, the canonical piece wins
 * and the alias is simply unreachable — the safe way round.
 *
 * Aliases resolve old links; they do not confer visibility. They arrive on the
 * product's own row, so a piece the endpoint withholds has no row here and no
 * aliases either, and an old link to a withdrawn piece finds nothing exactly as
 * it does today. */
function findProductBySlug(slug) {
  var canonical = PRODUCTS.filter(function (p) { return p.slug === slug; })[0];
  if (canonical) return canonical;

  var alias = PRODUCTS.filter(function (p) {
    return (p.slugAliases || []).indexOf(slug) !== -1;
  })[0];
  if (alias) return alias;

  /* Last, the same address in the wrong case — some keyboards and messaging
     apps capitalise what is pasted into them. */
  var lower = String(slug == null ? '' : slug).toLowerCase();
  return lower === slug ? null : findProductBySlug(lower);
}

/* The one place a link to a piece is written. Every card, rail and customer
   photograph goes through here, so a change to the shape of a product address
   is one edit rather than three — and so nothing can accidentally publish a
   link built from an alias: this reads the canonical slug and only that. */
function productPath(p) {
  return '#/product/' + esc(p.slug);
}

/* The address a piece is shared by. A messaging app never sees what follows a
   #, so this one is a real page, answered by api/products.js, that carries the
   piece's own photograph, name and price and leads back to productPath. */
var SHARE_ORIGIN = 'https://www.merakibysaima.com';

function shareUrl(p) {
  return SHARE_ORIGIN + '/product/' + encodeURIComponent(p.slug);
}

/* Bags saved before ids and slugs were separated stored the slug under `id`.
   Resolving by id first and slug second keeps those inquiries intact without
   rewriting anything in storage. */
function findBagProduct(id) {
  return findProduct(id) || findProductBySlug(id);
}

/* Escape anything that ends up inside an HTML string below, so an apostrophe or
   an ampersand in a product name can never break the markup. */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* The price line, wherever a customer reads one.

   Written once and used by every surface — the grid card, the rail card, the
   piece's own page — because the failure this guards against is a piece
   reading $500 in one place and $400 in another. A piece that is not on sale
   produces exactly the markup it always did, so nothing changes for it.

   The percent is the server's number, printed. It is not recalculated from the
   two prices: floor rounding makes that arithmetic lossy in both directions,
   and $497 down to $399 would come back as 20% when the campaign says 19%. */
/* The contents only. The element around it belongs to the caller — the cards
   emit their own <p class="price">, and the piece's own page already has one in
   the markup, which a second <p> from here would close rather than nest. */
function priceInnerHTML(p) {
  if (!p || !p.isOnSale) return esc(p ? p.price : '');
  /* The regular price first and struck, so the eye reads the reduction in the
     order it happened. The labels are there because a screen reader announcing
     two bare numbers gives no clue which one is owed. */
  return '<s class="was" aria-label="Regular price ' + esc(p.regularPrice) + '">'
    + esc(p.regularPrice) + '</s> '
    + '<span class="now" aria-label="Sale price ' + esc(p.price) + '">' + esc(p.price) + '</span>'
    + '<span class="saletag">' + esc(p.discountPercent) + '% OFF</span>';
}

function priceHTML(p) {
  return '<p class="price' + (p && p.isOnSale ? ' onsale' : '') + '">'
    + priceInnerHTML(p) + '</p>';
}

/* One image helper for every photograph on the site, local or remote. It takes
   a normalised image and emits srcset only when renditions actually exist, so
   a lone remote original still renders correctly from its src. */
function imgHTML(image, sizes, attrs) {
  if (!image || blank(image.src)) return '';
  var srcset = imageSrcset(image);
  /* srcset ahead of src: the parser would otherwise be free to start on the
     master before it has read that there was a smaller choice. */
  return '<img' +
    (srcset ? ' srcset="' + esc(srcset) + '" sizes="' + esc(sizes) + '"' : '') +
    (srcset && image.srcset && srcset !== image.srcset
      ? ' data-renditions="' + esc(image.srcset) + '"' : '') +
    ' src="' + esc(image.src) + '" alt="' + esc(image.alt) + '"' +
    ' ' + (attrs || '') + '>';
}

/* The gallery strip is four across, so the first four are the row a visitor
   sees without scrolling. Beyond that a piece with many photographs defers the
   rest as before. */
var THUMB_EAGER = 4;

/* ---------- cards ---------- */
/* What each grid's cards are as wide as; the column counts are in .grid. The
   last term is the widest a card gets, since the content width stops growing. */
var CARD_SIZES = '(max-width:899px) 44vw, (max-width:1199px) 30vw, 336px';
var CARD_SIZES_3 = '(max-width:899px) 44vw, (max-width:1199px) 30vw, 456px';
var CARD_SIZES_SMALL = '(max-width:899px) 44vw, 290px';

/* An address is something other people type, truncate and paste. A stray % makes
   decodeURIComponent throw, and one bad link must not take the page with it. */
function safeDecode(s) {
  try { return decodeURIComponent(s); } catch (e) { return String(s); }
}

function cardHTML(p, small, sizes) {
  return '<a class="card" href="' + productPath(p) + '" data-card="' + esc(p.id) + '">' +
    '<div class="shot">' + imgHTML(p.images[0], small ? CARD_SIZES_SMALL : sizes || CARD_SIZES,
      'loading="lazy" decoding="async"') + '</div>' +
    '<div class="meta"><p class="name">' + esc(p.name) + '</p>' + priceHTML(p) +
    (small ? '' : '<p class="status"><span class="dot" style="background:' + esc(p.dot) + '"></span>' + esc(p.availabilityLabel) + '</p>') +
    '</div></a>';
}

/* A card's second photograph, under a pointer.
 *
 * Fetched the first time a card is pointed at and never before, so a page of
 * twenty pieces costs what it always did. Only where there is a pointer to
 * hover with: a touch screen would download it on the tap that leaves the page.
 * Someone who has asked for less motion keeps the photograph still. */
var CAN_HOVER = window.matchMedia
  ? window.matchMedia('(hover:hover) and (pointer:fine) and (min-width:900px)') : { matches: false };

document.addEventListener('mouseover', function (e) {
  if (!CAN_HOVER.matches || reducedMotion() || !e.target || !e.target.closest) return;
  var card = e.target.closest('.card[data-card]');
  if (!card || card.dataset.second) return;
  card.dataset.second = 'asked';
  var p = findProduct(card.dataset.card);
  var second = p && p.images[1];
  var shot = card.querySelector('.shot');
  var first = shot && shot.querySelector('img');
  if (!second || !first) return;

  var holder = document.createElement('div');
  /* Empty alt: the link is already named by the piece, and this is another view
     of the same thing. */
  holder.innerHTML = imgHTML({ src: second.src, alt: '', srcset: second.srcset, optimized: second.optimized },
    first.sizes || CARD_SIZES, 'class="second" decoding="async"');
  var img = holder.firstChild;
  /* Shown only once it can be painted, so the first photograph never gives way
     to an empty frame. */
  img.addEventListener('load', function () { img.classList.add('in'); });
  shot.appendChild(img);
});

/* ---------- collections ---------- */

/* A URL-safe form of a collection's name. Deterministic and one-way: the name
   is what gets displayed, the slug is only ever an address.

   Accents are folded rather than dropped, so "Été" addresses as "ete" instead
   of collapsing to nothing. Apostrophes close up — "Saima's Edit" is
   "saimas-edit", not "saima-s-edit" — and every other run of punctuation
   becomes a single hyphen. A name made entirely of punctuation yields '', and
   the caller treats that as unaddressable rather than routing to nowhere. */
function collectionSlug(name) {
  var s = String(name == null ? '' : name).trim().toLowerCase();
  if (s.normalize) s = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  return s.replace(/['‘’ʼ]/g, '')
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '');
}

/* Every collection the public catalogue actually contains.

   PRODUCTS holds exactly what /api/products returned, and that endpoint admits
   a row only when it is published and not archived — the guard lives in the
   query and again in the handler. So "a collection with at least one visible
   product" needs no second definition here: it is whatever these products say
   they belong to. A collection whose every piece is unpublished or archived
   never reaches the browser, and so never reaches this list.

   Deduplicated by slug rather than by name, so two spellings that address the
   same URL cannot both claim it. First spelling seen wins the display name.

   Ordering is alphabetical by display name, case-insensitively and
   locale-aware. Nothing in the public payload expresses merchandising
   priority, and inventing one from creation dates or product counts would be
   guessing at intent. Alphabetical is the honest default; an app-side phase
   can supply a real order later. */
function publicCollections() {
  var seen = {};
  var out = [];
  PRODUCTS.forEach(function (p) {
    (p.collections || []).forEach(function (raw) {
      var name = String(raw == null ? '' : raw).trim();
      if (!name) return;
      var slug = collectionSlug(name);
      if (!slug || seen[slug]) return;
      seen[slug] = true;
      out.push({ name: name, slug: slug });
    });
  });
  return out.sort(function (a, b) {
    return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  });
}

function findCollectionBySlug(slug) {
  if (blank(slug)) return null;
  var want = collectionSlug(slug);
  return publicCollections().filter(function (c) { return c.slug === want; })[0] || null;
}

/* Membership is compared by slug so a route resolves the same way the menu
   built it — no second normalisation rule to drift out of step. */
function inCollection(p, collection) {
  if (!collection) return true;
  return (p.collections || []).some(function (n) {
    return collectionSlug(n) === collection.slug;
  });
}

/* 'both' belongs in both lists, so the filters test what a piece can be rather
   than sorting it into one bucket. */
function matchesFilter(p, filter) {
  if (filter === 'all') return true;
  if (filter === 'ready') return p.availability === 'ready_now' || p.availability === 'both';
  return p.availability === 'made_to_order' || p.availability === 'both';
}

/* Whether the global size note may be shown to a customer at all. It reads
   "sizes 38–46 and custom" — a promise the storefront cannot currently let
   anyone act on, so while size selection is hidden the note is hidden with it
   everywhere rather than reworded into something new. The setting itself is
   untouched and comes straight back when sizing returns. */
function sizeServiceNote() {
  return SHOW_SIZE_SELECTION ? SETTINGS.size_service_note : null;
}

/* "12 pieces · sizes 38–46 and custom". The size clause is Saima's, from
   Website Settings — the range the atelier actually offers changes, and a
   number written into the page here would go on claiming the old one. No note
   set means no clause. */
function collectionCount(n) {
  var note = sizeServiceNote();
  return n + (n === 1 ? ' piece' : ' pieces') + (blank(note) ? '' : ' · ' + note);
}

/* One item per collection, plus the way back to everything. The markup is
   identical in both menus; only where it hangs differs. */
function collectionNavHTML() {
  var items = publicCollections().map(function (c) {
    return '<li><a class="navmenu-item" href="#/collection/' + esc(c.slug) + '"'
      + ' data-collection="' + esc(c.slug) + '">' + esc(c.name) + '</a></li>';
  });
  items.push('<li class="navmenu-all"><a class="navmenu-item" href="#/collection">View All</a></li>');
  return items.join('');
}

/* An edit is offered only when a visitor could actually use it: the app has
   published it (the endpoint already filtered on show_on_website), and at least
   one of its pieces is still live. An edit whose garments have all been retired
   is a heading over an empty page, so it is not put in front of anyone. */
function publicEdits() {
  return (CURATED_EDITS || []).filter(function (e) {
    if (!e || blank(e.slug) || blank(e.title)) return false;
    return (e.product_ids || []).some(function (id) { return !!findProduct(id); });
  });
}

/* Every public edit is named outright in the header, at the same level as
   Collections — the same type, the same weight, the same spacing. An edit is a
   destination, not a category, and putting a handful of them behind a word that
   says nothing about any of them ("Edits") asks the visitor to open a menu to
   learn what could simply have been shown.

   Order is whatever the payload supplies; nothing here sorts it, because a
   sort would be this file inventing a merchandising priority that belongs to
   the app. */
function editNavHTML(edits) {
  return edits.map(function (e) {
    var slug = String(e.slug).trim();
    return '<a class="navlink navlink-edit" href="#/edit/' + esc(slug) + '"'
      + ' data-edit="' + esc(slug) + '" title="' + esc(e.title) + '">'
      + esc(e.title) + '</a>';
  }).join('');
}

function renderEditsNav() {
  var html = editNavHTML(publicEdits());
  ['edits-nav', 'mob-edits-nav'].forEach(function (id) {
    var el = byId(id);
    if (el) el.innerHTML = html;
  });
}

/* ---------------------------------------------------------------------------
 * The Sale Edit.
 *
 * One section for however many campaigns happen to be running. It says nothing
 * about which — no campaign name, no campaign count, no per-campaign section —
 * because from the shop floor a sale is one thing: some of these pieces are
 * reduced today.
 * ------------------------------------------------------------------------- */

var SALE_EDIT_HEADING = 'The Sale Edit';
var SALE_EDIT_CTA = 'Shop Sale';
/* The width of .sale-edit-media: the whole column, then about half of it. */
var SALE_EDIT_SIZES = '(max-width:899px) 90vw, 50vw';

/* The line above the heading, built from what is actually reduced.
 *
 * Only resolved percentages are consulted — the same integers the cards and the
 * inquiry print. The campaign's configured rate is never read here: a campaign
 * set to 30% may reduce nothing at all if every piece it covers is excluded or
 * priced past the validity gate, and a line saying 30% OFF above pieces that
 * are not is worse than no line.
 *
 * One figure and they all agree, so it is stated. Several and only the largest
 * is safe to state, hedged — which is what "up to" is for.
 *
 * Returns '' when nothing trustworthy is on offer, and the line is then left
 * out rather than filled with an invented number. */
/* How much is off, as one phrase, from a set of reduced pieces.
 *
 * The one place the percentage rules live. Both the Sale Edit and a collection
 * campaign's line are built from this, so the two can never come to different
 * conclusions about the same pieces. */
/* The rates worth speaking for. One filter, used by every wording below, so
   what counts as a discount is decided once.

   The pricing contract is a whole integer strictly between 0 and 100. Anything
   else — absent, fractional, zero, negative, out of range — is not a discount
   this can speak for. */
function salePercents(list) {
  return (list || [])
    .map(function (p) { return p.discountPercent; })
    .filter(function (n) {
      return typeof n === 'number' && isFinite(n) && n % 1 === 0 && n > 0 && n < 100;
    });
}

/* "30% OFF" or "UP TO 40% OFF". The Sale Edit's line, which has room to say it
   in full. */
function saleDiscountLine(list) {
  var percents = salePercents(list);
  if (!percents.length) return '';
  var max = Math.max.apply(null, percents);
  var min = Math.min.apply(null, percents);
  return (min === max ? max + '% OFF' : 'UP TO ' + max + '% OFF');
}

/* The badge beside a collection's name, qualified by how much of that
 * collection it speaks for.
 *
 * "30%" over a collection where two pieces out of ten are reduced is a promise
 * the collection page will not keep, so where the reduction is partial the
 * badge says SELECT. The customer arrives at exactly what they were told.
 *
 * Shorter than the Sale Edit's line on purpose. Sitting in plum against the
 * collection's own name, the badge is read as a price change before a word of
 * it is — "OFF" is the visual context restating itself, and dropping it is
 * what lets the longest wording stay beside the heading rather than under it.
 *
 * With reduced pieces but no usable rate the fact is still true and only the
 * number is missing, so it states the fact rather than inventing one. */
function discountBadge(list, coverage) {
  var percents = salePercents(list);
  var partial = coverage === 'partial';
  if (!percents.length) return partial ? 'SELECT SALE' : 'SALE';

  var max = Math.max.apply(null, percents);
  var min = Math.min.apply(null, percents);
  var rate = (min === max ? '' : 'UP TO ') + max + '%';
  return partial ? 'SELECT ' + rate : rate;
}

/* What a screen reader hears. The badge's own text leans on being seen — a
   plum tag against a collection's name — and "30%" alone says nothing about
   what the thirty per cent is of. Spelled out here so the heading announces
   "Roselle, 30% off" rather than "Roselle 30%", and said once: an aria-label
   replaces the element's text for assistive technology, it does not add to it. */
function discountBadgeLabel(list, coverage) {
  var percents = salePercents(list);
  var partial = coverage === 'partial';
  if (!percents.length) return partial ? 'Selected styles on sale' : 'On sale';

  var max = Math.max.apply(null, percents);
  var min = Math.min.apply(null, percents);
  var rate = (min === max ? '' : 'up to ') + max + '% off';
  return partial ? 'Selected styles ' + rate : rate.charAt(0).toUpperCase() + rate.slice(1);
}

/* What a campaign that points at a collection should say about that
 * collection's prices today, or null if it should say nothing.
 *
 * The collection is found the way a visitor finds it — through the address the
 * campaign already carries — and its pieces are gathered with inCollection,
 * the same test the collection page itself uses. So the line can only ever
 * describe the set the visitor will actually land on. No campaign is tied to a
 * sale, and nothing here reads a sale's own configuration: several collections
 * under one campaign-wide sale each answer for themselves, and a piece pulled
 * to a different rate by a more specific sale is counted at the rate it
 * resolved to.
 *
 * PRODUCTS holds only what the endpoint published, so a piece that is hidden,
 * unpublished or archived is absent from both the count and the coverage. */
function collectionCampaignSale(c) {
  if (!c || blank(c.cta_href)) return null;
  var m = /^#\/collection\/(.+)$/.exec(c.cta_href);
  if (!m) return null;                       /* an edit, view-all, or nothing */
  if (catalogue.status !== 'ready') return null;

  var collection = findCollectionBySlug(safeDecode(m[1]));
  if (!collection) return null;

  var eligible = PRODUCTS.filter(function (p) { return inCollection(p, collection); });
  if (!eligible.length) return null;
  var reduced = eligible.filter(function (p) { return p.isOnSale; });
  if (!reduced.length) return null;

  var coverage = reduced.length === eligible.length ? 'full' : 'partial';
  return {
    badge: discountBadge(reduced, coverage),
    label: discountBadgeLabel(reduced, coverage)
  };
}

/* The app's block, made safe to read. Absent, unparseable, or written before
   the Sale Edit existed all mean the same thing: no section. */
function saleCampaign() {
  var c = HOMEPAGE && HOMEPAGE.sale_campaign;
  return (c && typeof c === 'object') ? c : null;
}

function renderSaleEdit() {
  var section = byId('sale-edit');
  if (!section) return;

  var cfg = saleCampaign();
  var reduced = catalogue.status === 'ready' ? saleProducts() : [];

  /* Two independent switches, and both have to be on. The app decides whether
     it wants the creative; the catalogue decides whether there is anything to
     point at. A section advertising a sale with nothing in it would be the
     worse failure, so the catalogue has the final say. */
  if (!cfg || cfg.show !== true || !reduced.length) {
    section.classList.add('hidden');
    return;
  }
  section.classList.remove('hidden');
  section.setAttribute('data-theme', cfg.theme || 'default');

  var heading = blank(cfg.heading) ? SALE_EDIT_HEADING : cfg.heading;
  byId('sale-edit-heading').textContent = heading;

  var line = saleDiscountLine(reduced);
  var pct = byId('sale-edit-percent');
  pct.textContent = line;
  pct.classList.toggle('hidden', !line);

  /* The app's own words, or none. Nothing is written on its behalf. */
  var sub = byId('sale-edit-sub');
  sub.textContent = blank(cfg.subheading) ? '' : cfg.subheading;
  sub.classList.toggle('hidden', blank(cfg.subheading));

  var cta = byId('sale-edit-cta');
  cta.textContent = blank(cfg.cta_label) ? SALE_EDIT_CTA : cfg.cta_label;
  /* Always #/sale. There is no destination to configure and nothing to
     resolve — see publicSaleCampaign in api/site-settings.js. */
  cta.setAttribute('href', '#/sale');
  cta.classList.toggle('hidden', cfg.show_cta === false);

  /* The picture, framed the way a campaign's is: the same crop variables, the
     same poster-for-a-film rule. Rebuilt only when it changes, so re-rendering
     the homepage does not re-fetch it. */
  var media = byId('sale-edit-media');
  var key = (cfg.media_url || '') + '|' + (cfg.media_poster_url || '')
    + '|' + cropVars(cfg);
  section.classList.toggle('has-media', hasArtwork(cfg));
  if (!hasArtwork(cfg)) {
    if (media.dataset.key) { media.dataset.key = ''; media.innerHTML = ''; }
    media.classList.add('hidden');
    return;
  }
  media.classList.remove('hidden');
  if (media.dataset.key === key) return;
  media.dataset.key = key;
  media.setAttribute('style', cropVars(cfg));
  var film = cfg.media_type === 'video';
  var src = film ? cfg.media_poster_url : cfg.media_url;
  media.innerHTML = imgHTML({ src: src, alt: '', srcset: film ? '' : campaignSrcset(cfg),
    optimized: optimizedSrcset(src) }, SALE_EDIT_SIZES, 'loading="lazy" decoding="async"');
}

/* Sale is in the navigation only while something is actually reduced.

   There is no setting behind it: a campaign that has ended, been deleted or
   never started prices nothing, so nothing resolves as on sale and the link
   simply is not there. A permanently visible Sale link leading to an empty
   page is worse than no link, and it would be the one nobody remembers to
   turn off. */
function renderSaleNav() {
  var any = catalogue.status === 'ready' && saleProducts().length > 0;
  ['sale-nav', 'mob-sale-nav'].forEach(function (id) {
    var el = byId(id);
    if (el) el.classList.toggle('hidden', !any);
  });
}

function renderCollectionNav() {
  var html = collectionNavHTML();
  var desktop = byId('collections-list');
  var mobile = byId('mob-collections-list');
  if (desktop) desktop.innerHTML = html;
  /* The mobile panel is a plain list too, so one renderer serves both. */
  if (mobile) mobile.innerHTML = '<ul class="navmenu-list-inner">' + html + '</ul>';
}

/* ===========================================================================
 * HOMEPAGE MERCHANDISING
 * ===========================================================================
 *
 * Everything here is decided in the app and arrives, already validated and with
 * its CTAs already resolved to real addresses, from /api/site-settings. The
 * browser never sees a collection id, an edit id, or an href the app wrote.
 *
 * The rule that outranks every other rule in this file: a homepage that has
 * never been merchandised looks exactly as it did before any of this existed.
 * HOMEPAGE stays null until the endpoint says otherwise, and a block that is
 * absent from the configuration stays absent rather than being conjured from
 * its defaults — so configuring a campaign alone changes the hero and nothing
 * else.
 */
var HOMEPAGE = null;
var CURATED_EDITS = [];
/* 'loading' until /api/site-settings has answered one way or the other. HOMEPAGE
   is null both before the answer and when the answer is "nothing configured",
   so it cannot be used to tell those two apart — and the difference decides
   whether several megabytes of film are worth fetching. */
var homepageState = 'loading';

function homepageBlock(name) {
  return HOMEPAGE && HOMEPAGE[name] ? HOMEPAGE[name] : null;
}

function findEditBySlug(slug) {
  if (blank(slug)) return null;
  var want = String(slug).trim().toLowerCase();
  /* The stored slug, compared as stored. It is the operator's to edit and
     survives a title rename, so deriving one from the title here would send
     people to a page that no longer answers. */
  return CURATED_EDITS.filter(function (e) {
    return String(e.slug || '').trim().toLowerCase() === want;
  })[0] || null;
}

/* Newest first, by when Saima put it on the site — which is what "new" means to
   a visitor. */
function newestFirst(products) {
  return products.slice().sort(function (a, b) {
    var av = a.publishedAt || '';
    var bv = b.publishedAt || '';
    return av < bv ? 1 : av > bv ? -1 : 0;
  });
}

/* The pieces a featured edit resolves to, in the order they should appear.
   Nothing here pads: if four of six chosen pieces are still published, four is
   the honest answer, and the saved configuration is never rewritten to match. */
function featuredEditProducts(cfg) {
  if (!cfg || cfg.show !== true) return [];
  var out = [];

  if (cfg.source_type === 'collection') {
    var collection = findCollectionBySlug(cfg.source_collection_slug);
    /* collection_names already carries only publicly visible memberships of
       publicly visible collections, so honouring 028's two switches here is
       simply a matter of using it. */
    out = collection
      ? newestFirst(PRODUCTS.filter(function (p) { return inCollection(p, collection); }))
      : [];
  } else if (cfg.source_type === 'products') {
    out = (cfg.product_ids || []).map(findProduct).filter(Boolean);
  } else {
    out = newestFirst(PRODUCTS);
  }

  return out.slice(0, cfg.count > 0 ? cfg.count : 0);
}

/* What a configured featured edit is called.
 *
 * The heading the app was given, first. Failing that, the edit its link leads
 * to — a block that says "shop these" and points at Eid Picks is called Eid
 * Picks, and that name is already in the payload.
 *
 * Failing both, a generic label. Specifically NOT the words sitting in the
 * markup: those are the unconfigured homepage's editorial copy, they name a
 * real collection, and letting them stand over an arbitrary configured
 * selection tells the visitor the pieces are something they are not. An
 * untitled edit is generic; it is not that collection. */
function featuredEditTitle(cfg) {
  if (!blank(cfg.heading)) return String(cfg.heading).trim();
  if (cfg.cta && !blank(cfg.cta.href)) {
    var m = /^#\/edit\/(.+)$/.exec(String(cfg.cta.href).trim());
    var linked = m ? findEditBySlug(m[1]) : null;
    if (linked && !blank(linked.title)) return String(linked.title).trim();
  }
  return 'Featured Collection';
}

/* The homepage's movable sections, in the order the app asked for. The DOM
   carries the website's own order; this rearranges it rather than re-rendering,
   so nothing is built twice and a section that is not mentioned keeps working.
   Sections that render nothing are already hidden by their own renderers, so a
   disabled one leaves no gap here either. */
var SECTION_NODES = { campaign: '.hero', sale_campaign: '#sale-edit',
  featured_edit: '#featured', new_arrivals: '#new-arrivals' };

function applySectionOrder() {
  var order = HOMEPAGE && HOMEPAGE.section_order;
  if (!order || !order.length) return;
  var home = byId('view-home');
  if (!home) return;
  /* Anchored on the first section rather than the top of the view: everything
     below these three — the story, the made-to-order panel, the closing
     invitation — is the website's and does not move. */
  var nodes = order.map(function (k) { return $(SECTION_NODES[k]); }).filter(Boolean);
  if (!nodes.length) return;
  var anchor = nodes[0];
  home.insertBefore(anchor, home.firstChild);
  nodes.slice(1).forEach(function (n) {
    anchor.parentNode.insertBefore(n, anchor.nextSibling);
    anchor = n;
  });
}

/* ---------------------------------------------------------------------------
 * Horizontal rails.
 *
 * One small controller for both, because they differ only in what they hold
 * and whether they move on their own. Scroll-snap does the work — the track is
 * a real scroller, so a trackpad, a touch drag, a keyboard and the arrows all
 * drive the same thing and none of it is a bespoke drag implementation.
 *
 * "A page" is however many cards are actually visible, measured rather than
 * assumed, so the same code gives two on a phone and four on a wide screen
 * without a breakpoint table to keep in step with the CSS.
 * ------------------------------------------------------------------------- */
function railPage(track) {
  var card = track.firstElementChild;
  if (!card) return { size: 1, step: track.clientWidth };
  var w = card.getBoundingClientRect().width;
  var gap = parseFloat(getComputedStyle(track).columnGap || getComputedStyle(track).gap) || 0;
  var per = Math.max(1, Math.round((track.clientWidth + gap) / (w + gap)));
  return { size: per, step: per * (w + gap) };
}

function railSyncArrows(rail) {
  var track = byId(rail.track);
  var prev = byId(rail.prev);
  var next = byId(rail.next);
  if (!track || !prev || !next) return;
  var over = track.scrollWidth - track.clientWidth;
  /* Nothing to scroll means no controls at all, rather than two dead ones. */
  var scrollable = over > 4;
  prev.classList.toggle('hidden', !scrollable);
  next.classList.toggle('hidden', !scrollable);
  if (!scrollable) return;
  prev.disabled = track.scrollLeft <= 2;
  next.disabled = track.scrollLeft >= over - 2;
}

function railMove(rail, dir, manual) {
  var track = byId(rail.track);
  if (!track) return;
  var page = railPage(track);
  var over = track.scrollWidth - track.clientWidth;
  var to = track.scrollLeft + dir * page.step;
  /* Autoplay wraps so the rail keeps offering something; a manual move stops
     at the end, because someone pressing "next" at the end meant the end. */
  if (!manual && to > over - 2) to = 0;
  to = Math.max(0, Math.min(to, over));

  /* Automatic movement never slides an unresolved photograph into view. A
     person asking to move is different: they are told nothing and made to
     wait for a picture, so a manual move happens at once and the placeholder
     carries the gap. */
  if (!manual && !cardsReady(cardsAt(track, to))) {
    preloadCards(cardsAt(track, to));
    rail.waiting = true;
    return;
  }
  rail.waiting = false;

  track.scrollTo({ left: to, behavior: reducedMotion() ? 'auto' : 'smooth' });
  /* One group ahead of wherever this move lands. */
  preloadCards(cardsAt(track, Math.min(to + page.step, over)));
  if (manual) railDelay(rail);
}

/* Autoplay never resumes instantly after a touch. The rail should never feel
   like it is arguing with the person using it. */
function railDelay(rail) {
  if (!rail.interval) return;
  if (rail.timer) { clearInterval(rail.timer); rail.timer = null; }
  if (rail.resume) clearTimeout(rail.resume);
  rail.resume = setTimeout(function () { railPlay(rail); }, rail.interval * 2);
}

function railPlay(rail) {
  if (!rail.interval || reducedMotion()) return;
  /* Somebody is reading this rail. Nothing moves under a pointer resting on a
     piece, or while the keyboard is somewhere inside it. Checked here rather
     than only at the moment the pointer arrives, because the observer and the
     resume timer both call this and either could restart it underneath them. */
  if (rail.held) return;
  var track = byId(rail.track);
  if (!track || track.scrollWidth - track.clientWidth <= 4) return;
  /* Reaching the rail is the moment the next group becomes worth fetching. */
  preloadCards(cardsAt(track, Math.min(track.scrollLeft + railPage(track).step,
    track.scrollWidth - track.clientWidth)));
  if (rail.timer) clearInterval(rail.timer);
  rail.timer = setInterval(function () {
    if (document.hidden) return;
    railMove(rail, 1, false);
  }, rail.interval);
}

function railStop(rail) {
  if (rail.timer) { clearInterval(rail.timer); rail.timer = null; }
  if (rail.resume) { clearTimeout(rail.resume); rail.resume = null; }
}

/* Bound once. Everything after this is the browser's own scrolling. */
function bindRail(rail) {
  if (rail.bound) return;
  var track = byId(rail.track);
  if (!track) return;
  rail.bound = true;

  var prev = byId(rail.prev), next = byId(rail.next);
  if (prev) prev.addEventListener('click', function () { railMove(rail, -1, true); });
  if (next) next.addEventListener('click', function () { railMove(rail, 1, true); });

  track.addEventListener('scroll', function () { railSyncArrows(rail); }, { passive: true });
  /* Any hand on the rail — a drag, a trackpad, a wheel — postpones autoplay. */
  ['touchstart', 'pointerdown', 'wheel'].forEach(function (ev) {
    track.addEventListener(ev, function () { railDelay(rail); }, { passive: true });
  });

  /* A rail that advances out from under the piece someone is looking at is
     arguing with them. While a pointer is over it, it holds still.

     Mouse and pen only. A touch does not hover: the pointerenter it sends on
     tap would latch the rail still with no pointerleave ever coming to release
     it, and touch is already answered by railDelay above. */
  var hold = function () {
    rail.held = true;
    railStop(rail);
  };
  var release = function () {
    rail.held = false;
    /* railPlay starts the interval again rather than moving now, so letting go
       does not snap the rail forward the instant the pointer leaves. */
    railPlay(rail);
  };
  track.addEventListener('pointerenter', function (e) {
    if (e.pointerType === 'touch') return;
    hold();
  });
  track.addEventListener('pointerleave', function (e) {
    if (e.pointerType === 'touch') return;
    release();
  });
  /* Tabbing through the cards holds it too, so a keyboard visitor does not have
     the thing they are on slide away. focusin/focusout bubble, which is what
     makes one listener on the track enough for every card inside it. */
  track.addEventListener('focusin', hold);
  track.addEventListener('focusout', function (e) {
    /* Moving between two cards inside the rail is not leaving it. */
    if (e.relatedTarget && track.contains(e.relatedTarget)) return;
    release();
  });

  if (rail.interval) {
    /* The timer starts when the section is actually reached, not when the page
       loads — a rail that has already shuffled itself twice before anyone
       scrolls to it has wasted the pieces it was showing. */
    if (window.IntersectionObserver) {
      rail.io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) railPlay(rail);
          else railStop(rail);
        });
      }, { threshold: 0.4 });
      rail.io.observe(track);
    } else {
      railPlay(rail);   /* no observer: better moving than never moving */
    }
  }

  window.addEventListener('resize', function () { railSyncArrows(rail); });
}

var ARRIVALS_RAIL = { track: 'arrivals-track', prev: 'arrivals-prev', next: 'arrivals-next',
  interval: 2000, timer: null, resume: null, bound: false, io: null, waiting: false, held: false };
var SEEN_RAIL = { track: 'seen-track', prev: 'seen-prev', next: 'seen-next',
  /* Deliberately no interval. Customer photographs are looked at, not shown. */
  interval: 0, timer: null, resume: null, bound: false, io: null, waiting: false, held: false };

/* A compact card for the rails. Same product contract and the same routing as
   the grid card — only the frame is smaller, because a homepage rail should
   offer many pieces without the page becoming very tall.

   `eager` is for the cards that will already be on screen when the rail is
   reached. Lazy-loading those was the whole reason the rail sat blank for a
   couple of seconds: the browser waits for layout before it will even begin
   fetching a lazy image, so the first two cards started late and finished
   later. Everything past the first group stays lazy — a rail of twenty pieces
   must not become twenty downloads. */
/* What a rail card is actually as wide as, written out so the browser can pick
   a photograph that suits it.
 *
 * This is the whole of the sharpness problem and it is worth being exact about.
 * `sizes` is a promise about layout, and the browser keeps it: it picks the
 * smallest candidate that covers the width it was told, multiplied by the
 * device pixel ratio. Promise less than you render and it fetches a file too
 * small and stretches it, which is invisible at DPR 1 and soft on every retina
 * screen.
 *
 * The old value ended in a flat `260px`, which stopped tracking anything above
 * 1100px. A rail card is a quarter of the content width there, and the content
 * width keeps growing: 274px at 1280, 310px at 1440, 364px at 1680, 424px at
 * 1920, 584px at 2560. So the promise was 63% short on a common desktop and
 * more than twice short on a wide one, and the browser duly chose a smaller
 * rendition than the same photograph got in the collection grid — which is why
 * one piece looked soft on the homepage and sharp on its own page.
 *
 * The grids do not have this problem because auto-fill caps a card near 300px
 * at every width, so their flat `300px` stays true. A rail divides the content
 * width by a fixed count instead, so its terms have to be arithmetic.
 *
 * Derived from .rail-track: --pad is 5vw either side, and the track is 2 across
 * with a 10px gap to 640, 3 across with 14px to 1100, then 4 across with 18px.
 * Above 1555 the content stops at 1400px, so a card stops growing with it.
 *
 * A rail card is also the smallest place a garment is shown at any size, and
 * that turns out to matter. At around 1100px the card is 234px wide, and a
 * piece whose smallest rendition measures 233px across satisfies that exactly
 * — so the browser takes a file that has been reduced three and a half times
 * from the master and re-compressed, and draws it at 1:1. Nothing is stretched
 * and it still reads soft, because embroidery does not survive that reduction.
 * The same piece in the collection grid sits in a 315px card, clears the same
 * rendition by three pixels, takes the next one up and looks right.
 *
 * So the desktop terms ask for a quarter more than the card measures. It is a
 * deliberate quality bias, not an error: it moves a rail card off the bottom
 * rung and onto the rendition its neighbours in the grid already get. Phones
 * keep the honest figure — a small card on a small screen is where the smallest
 * rendition genuinely belongs, and it is the connection least able to afford
 * otherwise. */
var RAIL_SIZES = '(max-width:640px) calc(45vw - 5px), '
  + '(max-width:1100px) calc(37.5vw - 11.66px), '
  + '(max-width:1555px) calc(28.125vw - 16.875px), '
  + '421px';

/* The most cards that can be on screen at once, across every breakpoint. Used
   only to decide how many to load eagerly before layout exists to measure. */
var RAIL_MAX_VISIBLE = 4;

function railCardHTML(p, i) {
  var attrs = (i < RAIL_MAX_VISIBLE && !firstPhoto.waiting ? 'loading="eager"' : 'loading="lazy"') + ' decoding="async"';
  return '<a class="rail-card" href="' + productPath(p) + '">'
    + '<div class="shot is-waiting">' + imgHTML(p.images[0], RAIL_SIZES, attrs) + '</div>'
    + '<div class="meta"><p class="name">' + esc(p.name) + '</p>'
    + priceHTML(p) + '</div></a>';
}

/* ---------------------------------------------------------------------------
 * Image readiness.
 *
 * A photograph is "resolved" once the browser has finished with it either way
 * — loaded, or failed for good. Both are terminal: a picture that will never
 * arrive must not hold the rail still forever, so an error resolves exactly as
 * a success does and only the placeholder stays behind.
 * ------------------------------------------------------------------------- */
function markResolved(img, ok) {
  var shot = img.parentNode;
  if (!shot) return;
  img.dataset.resolved = '1';
  shot.classList.remove('is-waiting', 'is-failed');
  /* Loaded: the garment crossfades up over the placeholder. Failed: the image
     is taken out of the picture entirely rather than left to draw the
     browser's broken-file icon, and the feather stays where it was. */
  shot.classList.add(ok ? 'is-loaded' : 'is-failed');

  /* A rail that held still for this photograph should go as soon as it
     arrives, rather than sitting out the rest of a tick it already missed.
     railPlay restarts the interval, so the move it was owed does not land on
     top of the tick that was already due and advance two groups at once. */
  if (ARRIVALS_RAIL.waiting) {
    ARRIVALS_RAIL.waiting = false;
    railMove(ARRIVALS_RAIL, 1, false);
    railPlay(ARRIVALS_RAIL);
  }
}

function watchRailImages(track) {
  if (!track) return;
  Array.prototype.forEach.call(track.querySelectorAll('img'), function (img) {
    if (img.dataset.watched) return;
    img.dataset.watched = '1';
    /* Already in the cache: complete before a listener could ever fire. */
    if (img.complete) {
      markResolved(img, img.naturalWidth > 0);
      return;
    }
    img.addEventListener('load', function () { markResolved(img, true); });
    img.addEventListener('error', function () {
      /* The page-wide listener has already set this one loading again from its
         next source, so nothing is settled yet. */
      if (img.dataset.retrying) { delete img.dataset.retrying; return; }
      markResolved(img, false);
    });
  });
}

/* The cards whose photographs would be on screen at a given scroll position. */
function cardsAt(track, left) {
  var out = [];
  var w = track.clientWidth;
  Array.prototype.forEach.call(track.children, function (card) {
    var x = card.offsetLeft - track.offsetLeft;
    if (x + card.offsetWidth > left + 2 && x < left + w - 2) out.push(card);
  });
  return out;
}

function cardsReady(cards) {
  return cards.every(function (card) {
    var img = card.querySelector('img');
    return !img || img.dataset.resolved === '1';
  });
}

/* Start fetching a group before it is needed, so the two-second tick usually
   finds it already there. One group ahead only — never the whole rail. */
function preloadCards(cards) {
  cards.forEach(function (card) {
    var img = card.querySelector('img');
    if (!img || img.dataset.resolved === '1') return;
    if (img.loading === 'lazy') img.loading = 'eager';
  });
}


/* One photograph for each piece someone has sent one in for.
 *
 * The homepage is a way into the catalogue, so a piece earns one tile however
 * many photographs it has — four tiles of the same suit would crowd out three
 * other pieces. The one chosen is the first in the order the PDP already uses,
 * which mapImages settled: sort_order ascending, with a primary photograph
 * hoisted in front. So reordering in the app, or deleting the first, changes
 * what the homepage shows with nothing here to update.
 *
 * PRODUCTS holds only published, unarchived pieces, so eligibility is the
 * catalogue's own and there is no second rule. The URL check is a secondary
 * safety net for the same file arriving under two pieces — product-level
 * selection has already done the real work. */
function customerLooks() {
  var out = [];
  var seen = {};
  newestFirst(PRODUCTS).forEach(function (p) {
    var first = (p.customerPhotos || [])[0];
    if (!first || blank(first.src) || seen[first.src]) return;
    seen[first.src] = true;
    out.push({ product: p, img: first });
  });
  return out;
}

/* The looks rail is the same .rail-track at the same breakpoints, so a look is
   exactly as wide as a New Arrivals card and takes the same promise. It had the
   same flat-value bug, one step worse at 240px, and keeping a second nearly
   identical string here is how the two would drift apart again. */
var LOOK_SIZES = RAIL_SIZES;

function renderCustomerLooks() {
  var section = byId('home-seen');
  var track = byId('seen-track');
  if (!section || !track) return;

  var looks = customerLooks();
  section.classList.toggle('hidden', looks.length === 0);
  if (!looks.length) { track.innerHTML = ''; railStop(SEEN_RAIL); return; }

  track.innerHTML = looks.map(function (l, i) {
    var eager = i < RAIL_MAX_VISIBLE && !firstPhoto.waiting;
    return '<a class="look" href="' + productPath(l.product) + '"'
      + ' aria-label="' + esc(l.product.name) + ' — seen on a customer">'
      + '<span class="shot is-waiting">'
      + imgHTML(l.img, LOOK_SIZES, eager
        ? 'loading="eager" decoding="async"' : 'loading="lazy" decoding="async"')
      + '</span></a>';
  }).join('');

  watchRailImages(track);
  bindRail(SEEN_RAIL);
  railSyncArrows(SEEN_RAIL);
}

function renderHomeSections() {
  /* What belongs here is decided by the settings and filled from the catalogue.
     Drawing on the strength of one alone puts up a section the other is about
     to take down, and fetches its photographs for nothing. */
  if (homepageState === 'loading' || catalogue.status === 'loading') return;
  byId('view-home').removeAttribute('data-home');

  var edit = homepageBlock('featured_edit');
  var arrivalsCfg = homepageBlock('new_arrivals');

  /* An absent block is not a decision to hide anything: the section keeps doing
     what it did before the app knew about it. */
  var featured = edit ? featuredEditProducts(edit) : PRODUCTS.slice(0, 4);
  var section = byId('featured');

  section.classList.toggle('hidden', featured.length === 0);
  byId('featured-grid').innerHTML = featured.map(function (p) { return cardHTML(p); }).join('');

  if (edit) byId('featured-title').textContent = featuredEditTitle(edit);
  var sub = byId('featured-sub');
  var subtitle = edit ? edit.subtitle : null;
  sub.textContent = blank(subtitle) ? '' : subtitle;
  sub.classList.toggle('hidden', blank(subtitle));

  /* Already resolved server-side, or absent. There is nothing to decide here
     and deliberately no way for a heading to imply a destination. */
  var cta = byId('featured-cta');
  var resolved = edit ? edit.cta : { label: 'All pieces', href: '#/collection' };
  cta.classList.toggle('hidden', !resolved);
  if (resolved) { cta.textContent = resolved.label; cta.setAttribute('href', resolved.href); }

  /* The See More control belongs to the unconfigured homepage. A configured
     edit says where it goes with its own CTA. */
  byId('featured-more').classList.toggle('hidden', !!edit);

  /* The pieces New Arrivals shows.
   *
   * When the app has expressed a selection, that selection is the answer and
   * the storefront only resolves the ids — an id that no longer names a
   * published piece simply is not found, so the rail shortens rather than
   * showing a gap, and no count caps it. The seeding, the auto-adding and the
   * sticky removals all stayed in the app, where there is one implementation
   * of them. The ids say which pieces, not in what order: the app adds each new
   * piece at the end and lists them newest first, and so does this.
   *
   * With no selection it is the newest pieces, capped by the configured count.
   * Either way, minus whatever the edit above already shows when the app asks
   * for that. */
  var arrivals = [];
  if (arrivalsCfg && arrivalsCfg.show !== false) {
    var chosen = arrivalsCfg.product_ids;
    var shown = {};
    if (arrivalsCfg.exclude_featured !== false) {
      featured.forEach(function (p) { shown[p.id] = true; });
    }
    arrivals = newestFirst(chosen ? chosen.map(findProduct).filter(Boolean) : PRODUCTS)
      .filter(function (p) { return !shown[p.id]; });
    if (!chosen) arrivals = arrivals.slice(0, arrivalsCfg.count > 0 ? arrivalsCfg.count : 0);
  }
  byId('new-arrivals').classList.toggle('hidden', arrivals.length === 0);
  byId('arrivals-track').innerHTML = arrivals.map(railCardHTML).join('');
  if (arrivalsCfg) byId('arrivals-title').textContent = arrivalsCfg.heading || 'New Arrivals';

  if (arrivals.length) {
    watchRailImages(byId('arrivals-track'));
    bindRail(ARRIVALS_RAIL);
    railSyncArrows(ARRIVALS_RAIL);
  } else {
    railStop(ARRIVALS_RAIL);
  }

  renderCustomerLooks();
}

/* The default hero's film, brought to life.
 *
 * Its address sits in data-src until here, because a <source> in the markup is
 * fetched by the browser's preload scanner during parsing — before any script
 * runs. On a visit where a campaign is live that would download a film nobody
 * sees. This is the moment the site knows the default hero is the one being
 * shown, so this is the moment the film gets a source.
 *
 * Runs once. Calling it again on a later render must not restart the download
 * or interrupt playback. */
function activateDefaultHero() {
  var video = byId('hero-video');
  if (!video || video.dataset.activated) return;
  var url = video.dataset.src;
  if (!url) return;

  video.dataset.activated = '1';
  if (video.dataset.poster) video.setAttribute('poster', video.dataset.poster);
  /* It would only ever be paused, and it is twenty megabytes. */
  if (reducedMotion()) return;
  video.setAttribute('preload', 'auto');
  video.setAttribute('autoplay', '');

  var source = document.createElement('source');
  source.setAttribute('type', 'video/mp4');
  source.setAttribute('src', url);
  video.insertBefore(source, video.firstChild);
  /* Without this the element keeps the empty network state it was parsed with
     and never looks at the source just added. */
  video.load();
  setupHeroFilm();
}

/* ---------------------------------------------------------------------------
 * The hero carousel.
 *
 * One campaign is not a carousel and is deliberately not rendered as one: no
 * dots, no timer, no listeners — exactly the single hero that existed before,
 * so the common case carries none of this weight.
 *
 * Motion is the quietest thing that still reads as a change: a crossfade at an
 * editorial pace, and none at all for anyone who has asked for reduced motion.
 * ------------------------------------------------------------------------- */
var HERO_INTERVAL = 5000;
var hero = { slides: [], index: 0, timer: null, bound: false,
  /* held: a pointer or the keyboard is on it. paused: someone pressed pause. */
  held: false, paused: false, copyHTML: null, mediaHTML: null };

function reducedMotion() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/* Every campaign the app published, newest contract first. The singular field
   is read only when the array is absent, which happens while a browser is
   still holding a response cached from before campaigns existed. */
function activeCampaigns() {
  var many = HOMEPAGE && HOMEPAGE.campaigns;
  if (many && many.length) return many;
  var one = homepageBlock('campaign');
  return one ? [one] : [];
}

function heroStopTimer() {
  if (hero.timer) { clearInterval(hero.timer); hero.timer = null; }
}

/* Restarted rather than resumed after any manual move, so the slide someone
   just chose gets its full reading time instead of the remainder of a tick
   that was already half spent. */
function heroStartTimer() {
  heroStopTimer();
  if (hero.slides.length < 2 || reducedMotion()) return;
  /* Nor on to the second picture before the first has been seen. */
  if (firstPhoto.waiting) return;
  /* Only while someone can see it. It used to go on changing the page's colours
     underneath whichever other view the visitor had moved to. */
  if (document.hidden || state.view !== 'home' || hero.held || hero.paused) return;
  hero.timer = setInterval(function () { heroGo(hero.index + 1, false); }, HERO_INTERVAL);
}

/* A campaign whose artwork carries its own identity. Everything the app has
   baked into the picture — the collection name, the title, the tagline — is in
   the picture, so the site does not set it again in type beside it. */
function hasArtwork(c) { return !!(c && c.media_url); }

/* Every campaign gets a slide whether or not it has a picture: the words are
   the campaign's identity again, so one without artwork is simply a slide with
   nothing in its media column rather than a hole in the track. */

/* One slide: the campaign's words beside its picture, which is the hero the
   site had before artwork was expected to carry its own typography. The
   difference from then is that every campaign builds one of these and they all
   stay in the document — moving campaign slides the track rather than
   repainting this one, which is what used to look like the page reloading.

   Two links, never nested: the picture is one, the button is another, and both
   carry the same destination from the same resolver. A control inside a link is
   invalid nesting and browsers disagree about which one a click belongs to. */
function campaignLabel(c, i) {
  return blank(c.heading) ? 'Campaign ' + (i + 1) : c.heading;
}
/* Where this campaign points. cta_href is the destination the app configured,
   which outlives its button: with the button switched off the picture still
   goes there. The button's own href is the same address, and the collection is
   the floor when nothing resolved. */
function campaignHref(c) {
  if (c.cta_href) return c.cta_href;
  return c.cta ? c.cta.href : '#/collection';
}
function campaignCtaLabel(c) {
  return c.cta && !blank(c.cta.label) ? c.cta.label : 'Shop Now';
}
/* A button at all? The app can hide one without giving up its destination, and
   a campaign that resolved to no destination has nothing to put on a button.
   Absent means yes — see the endpoint. */
function campaignShowsCta(c) {
  return c.show_cta !== false && !!c.cta;
}

/* The app's framing for this picture at this breakpoint, written as the four
   custom properties the stylesheet reads. Both breakpoints are written at once
   and the stylesheet picks between them, so turning a phone changes the framing
   without the page re-rendering anything.
 *
 * A campaign with no crop of its own gets the app's own default — the middle of
 * the picture, unzoomed — so the site frames it exactly as the app's cropper
 * shows it. */
function cropVars(c) {
  var m = c.media_crop_mobile || { x: 50, y: 50, zoom: 1 };
  var d = c.media_crop_desktop || { x: 50, y: 50, zoom: 1 };
  var num = function (v, fallback) {
    var n = Number(v);
    return isFinite(n) ? n : fallback;
  };
  /* Never below 1. A covering image scaled down would pull its own edges inside
     the frame and show the ground behind it. */
  var zoom = function (v) { return Math.max(1, Math.min(2.5, num(v, 1))); };
  return '--crop-mx:' + num(m.x, 50) + '%;--crop-my:' + num(m.y, 50) + '%'
    + ';--crop-mz:' + zoom(m.zoom)
    + ';--crop-dx:' + num(d.x, 50) + '%;--crop-dy:' + num(d.y, 50) + '%'
    + ';--crop-dz:' + zoom(d.zoom);
}

/* One campaign's words.
 *
 * No brand tagline in here. It is the same line on every campaign, so it is
 * written once outside the track — inside it, one copy per campaign would slide
 * past the others every time the campaign changed, which reads as the line
 * jumping rather than standing still.
 *
 * has-media is what the stylesheet reads to decide where this campaign's button
 * belongs on a phone: over its photograph when it has one, in the words when it
 * does not. The class travels with the campaign, so the decision is per
 * campaign rather than per breakpoint-at-render-time. */
function campaignSlideHTML(c, i) {
  var label = campaignLabel(c, i);
  var href = campaignHref(c);
  /* Worked out once per campaign per render, here rather than in the markup
     below, so the collection is resolved and its pieces counted a single time
     for this slide. There are a handful of campaigns; this stays cheap. */
  var sale = collectionCampaignSale(c);

  return '<div class="hero-slide' + (hasArtwork(c) ? ' has-media' : '')
    + '" data-slide="' + i + '">'
    + '<div class="hero-copy">'
    /* The badge sits inside the heading rather than beside it, which is what
       makes it behave: it flows after the last word, so it stays on the
       collection's line when there is room and wraps with the name when there
       is not — no overlap, no shrinking, no reaching the far edge of a phone.
       Real text, and written only while it is true; the stored heading and
       subheading are never touched. */
    + '<h2 class="display">' + esc(label)
    + (sale ? ' <span class="sale-badge" aria-label="' + esc(sale.label) + '">'
      + esc(sale.badge) + '</span>' : '')
    + '</h2>'
    + (blank(c.subheading) ? '' : '<p class="lede">' + esc(c.subheading) + '</p>')
    + (campaignShowsCta(c)
      ? '<a class="pill pill-dark slide-cta" href="' + esc(href) + '">'
        + esc(campaignCtaLabel(c)) + '</a>'
      : '')
    + '</div>'
    + '</div>';
}

/* The same campaign's picture, in its own track.
 *
 * Two links, never nested: the picture is one, the button over it is another,
 * and both carry the same destination from the same resolver. A control inside
 * a link is invalid nesting and browsers disagree about which one a click
 * belongs to.
 *
 * The overlay button is written for every campaign that has a picture and shown
 * only on a phone, where the button sits on the photograph. It is a second
 * element rather than the copy column's button moved across, because the two
 * tracks are separate subtrees now and an element cannot be in both. The one
 * the breakpoint does not want is display:none, so it is out of the tab order
 * and out of the accessibility tree rather than merely invisible. */
var CAMPAIGN_SIZES = '(max-width:899px) 100vw, 47vw';

/* The app's own smaller copies, for when the optimizer refuses. Empty for a
   picture that has none, and the page then steps down to the original. */
function campaignSrcset(c) {
  var copies = c.media_variants;
  if (!copies) return '';
  var urls = {};
  Object.keys(copies).forEach(function (k) { urls[k] = copies[k].public_url; });
  return srcsetFrom(urls, c.media_url, c.media_width, c.media_height, copies);
}

function campaignMediaSlideHTML(c, i) {
  if (!hasArtwork(c)) return '<div class="hero-mslide" data-slide="' + i + '"></div>';

  var label = campaignLabel(c, i);
  var href = campaignHref(c);
  var media = c.media_type === 'video'
    /* The poster stands in until this slide is showing; mounting every
       campaign's film would be several downloads for one hero. */
    ? (c.media_poster_url
      ? '<img src="' + esc(c.media_poster_url) + '" alt="" loading="lazy" decoding="async">' : '')
    : imgHTML({ src: c.media_url, alt: label, srcset: campaignSrcset(c), optimized: optimizedSrcset(c.media_url) },
      CAMPAIGN_SIZES,
      (i === 0 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"') + ' decoding="async"');

  return '<div class="hero-mslide" data-slide="' + i + '">'
    + '<a class="hero-media" href="' + esc(href) + '" aria-label="' + esc(label) + '"'
    + ' style="' + esc(cropVars(c)) + '">'
    + media + '</a>'
    + (campaignShowsCta(c)
      ? '<a class="pill slide-cta slide-cta-over" href="' + esc(href) + '" tabindex="-1">'
        + esc(campaignCtaLabel(c)) + '</a>'
      : '')
    + '</div>';
}

/* Every track the hero moves. Both are written and translated together, so a
   campaign's words and its picture are never a frame apart. */
function heroTracks() {
  return [byId('campaign-track'), byId('campaign-media-track')].filter(Boolean);
}

/* Built once per settings change, not once per slide. This is the whole point
   of the rewrite: the tracks and their pictures stay put, and changing campaign
   moves them. Nothing is torn down and rebuilt, so nothing can flash. */
function renderCampaignTrack(list) {
  var copy = byId('campaign-track');
  var media = byId('campaign-media-track');
  /* Each only when it has something new to say. The catalogue arriving after the
     settings can add a sale badge to the words; it says nothing about the
     pictures, and rebuilding those would blink the hero. */
  var words = list.map(campaignSlideHTML).join('');
  var pictures = list.map(campaignMediaSlideHTML).join('');
  if (copy && hero.copyHTML !== words) { copy.innerHTML = words; hero.copyHTML = words; }
  if (media && hero.mediaHTML !== pictures) { media.innerHTML = pictures; hero.mediaHTML = pictures; }

  heroTracks().forEach(function (track) {
    track.style.width = (list.length * 100) + '%';
    Array.prototype.forEach.call(track.children, function (slide) {
      slide.style.width = (100 / list.length) + '%';
    });
  });
}

/* Only the campaign on screen is reachable. Without this a keyboard runs
   through every off-screen campaign's link on the way to the page. */
function syncSlideFocus() {
  heroTracks().forEach(function (track) {
    Array.prototype.forEach.call(track.children, function (slide, i) {
      var on = i === hero.index;
      slide.setAttribute('aria-hidden', on ? 'false' : 'true');
      /* The links inside an off-screen campaign are taken out of the tab order,
         so a keyboard does not walk through every campaign on the way down the
         page. The showing one is reachable exactly as any link is — except the
         button the breakpoint is not using, which stays unreachable because it
         is the same destination twice. */
      Array.prototype.forEach.call(slide.querySelectorAll('a'), function (a) {
        var spare = a.classList.contains('slide-cta-over')
          && getComputedStyle(a).display === 'none';
        if (on && !spare) a.removeAttribute('tabindex');
        else a.setAttribute('tabindex', '-1');
      });
    });
  });
}

/* The first photograph first.
 *
 * On a slow phone everything asked for together arrives together, so the
 * picture at the top of the homepage used to wait for a dozen others that are
 * below the screen. Until it is here they are held back, by a class the
 * stylesheet uses to keep them from being fetched; each frame shows its feather
 * meanwhile, as it always has. Once per visit. Moving down the page, or a
 * picture that is taking too long, lets the rest go. */
var firstPhoto = { waiting: false, done: false };

function putFirstPhotographFirst() {
  if (firstPhoto.done) return;
  firstPhoto.done = true;
  var slide = byId('campaign-media-track').children[hero.index];
  var img = slide && slide.querySelector('img');
  if (!img || img.complete) return;

  firstPhoto.waiting = true;
  byId('view-home').classList.add('first-photo');
  var go = function () {
    if (!firstPhoto.waiting) return;
    firstPhoto.waiting = false;
    window.removeEventListener('scroll', go);
    byId('view-home').classList.remove('first-photo');
    ['arrivals-track', 'seen-track'].forEach(function (id) {
      preloadCards(Array.prototype.slice.call(byId(id).children, 0, RAIL_MAX_VISIBLE));
    });
    preloadNextCampaign();
    heroStartTimer();
  };
  img.addEventListener('load', go);
  window.addEventListener('scroll', go, { passive: true });
  setTimeout(go, 8000);
}

/* One campaign ahead. A hero of six is not six downloads. */
function preloadNextCampaign() {
  if (firstPhoto.waiting) return;
  var track = byId('campaign-media-track');
  if (!track || hero.slides.length < 2) return;
  var next = track.children[(hero.index + 1) % hero.slides.length];
  var img = next && next.querySelector('img');
  if (img && img.loading === 'lazy') img.loading = 'eager';
}

/* A campaign's film is mounted only while it is the one showing, and taken
   down again on the way out — the conservative behaviour the single hero
   already had, kept. */
function syncSlideVideo() {
  var track = byId('campaign-media-track');
  if (!track) return;
  Array.prototype.forEach.call(track.children, function (slide, i) {
    var c = hero.slides[i];
    var existing = slide.querySelector('video');
    if (!c || c.media_type !== 'video' || !hasArtwork(c)) return;
    /* A still frame is what was asked for, where there is one to show. */
    if (reducedMotion() && c.media_poster_url) return;
    var holder = slide.querySelector('.hero-media');
    if (!holder) return;
    if (i === hero.index) {
      if (existing) return;
      var poster = slide.querySelector('img');
      if (poster) poster.style.display = 'none';
      holder.insertAdjacentHTML('afterbegin',
        '<video autoplay muted loop playsinline preload="auto"'
        + ' disablepictureinpicture disableremoteplayback'
        + (c.media_poster_url ? ' poster="' + esc(c.media_poster_url) + '"' : '')
        + ' aria-hidden="true">'
        + '<source src="' + esc(c.media_url) + '" type="video/mp4"></video>');
    } else if (existing) {
      existing.parentNode.removeChild(existing);
      var back = slide.querySelector('img');
      if (back) back.style.display = '';
    }
  });
}

function slideTo(index) {
  if (!hero.slides.length) return;
  var shift = 'translateX(-' + (index * (100 / hero.slides.length)) + '%)';
  /* Both tracks, in the same frame. They carry the same number of slides at the
     same widths, so one transform value moves the words and the picture
     together — they cannot drift apart. */
  heroTracks().forEach(function (track) { track.style.transform = shift; });
}

function renderHeroDots() {
  var dots = byId('hero-dots');
  var controls = byId('hero-controls');
  if (!dots || !controls) return;
  var many = hero.slides.length > 1;
  controls.classList.toggle('hidden', !many);
  if (!many) { dots.innerHTML = ''; return; }

  /* Built when the number of campaigns changes and only marked after that, so a
     dot someone has tabbed to is still there after the hero moves. */
  if (dots.children.length !== hero.slides.length) {
    dots.innerHTML = hero.slides.map(function (c, i) {
      return '<button class="hero-dot" type="button" role="tab" data-hero-dot="' + i + '"'
        + ' aria-label="Go to campaign ' + (i + 1) + '"></button>';
    }).join('');
  }
  Array.prototype.forEach.call(dots.children, function (dot, i) {
    dot.setAttribute('aria-selected', String(i === hero.index));
    dot.setAttribute('tabindex', i === hero.index ? '0' : '-1');
  });

  /* Nothing moves for a visitor who has asked for less motion, so there is
     nothing to pause. */
  var pause = byId('hero-pause');
  pause.classList.toggle('hidden', reducedMotion());
  pause.dataset.paused = String(hero.paused);
  pause.setAttribute('aria-label', hero.paused ? 'Resume the campaigns' : 'Pause the campaigns');
}

function heroGo(index, manual) {
  if (!hero.slides.length) return;
  var next = (index + hero.slides.length) % hero.slides.length;
  if (next === hero.index && hero.slides.length > 1 && !manual) return;
  hero.index = next;

  document.body.setAttribute('data-theme', hero.slides[next].theme || 'default');
  /* The track moves. Nothing is rebuilt, so there is no frame in which the
     hero is empty. */
  slideTo(next);
  syncSlideFocus();
  syncSlideVideo();
  preloadNextCampaign();
  renderHeroDots();
  if (manual) heroStartTimer();
}

/* Bound once for the life of the page. The dots are rewritten on every slide,
   so the listener is delegated rather than attached to buttons that are about
   to be replaced. */
function bindHero() {
  if (hero.bound) return;
  hero.bound = true;

  var dots = byId('hero-dots');
  if (dots) {
    dots.addEventListener('click', function (e) {
      var dot = e.target.closest('[data-hero-dot]');
      if (dot) heroGo(Number(dot.dataset.heroDot), true);
    });
    /* Arrow keys along a tablist, which is what a row of dots announces
       itself as. */
    dots.addEventListener('keydown', function (e) {
      var step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      heroGo(hero.index + step, true);
      var now = dots.querySelector('[aria-selected="true"]');
      if (now) now.focus();
    });
  }

  byId('hero-pause').addEventListener('click', function () {
    hero.paused = !hero.paused;
    renderHeroDots();
    heroStartTimer();
  });

  var slot = $('.hero');
  if (slot) {
    /* It does not move on while someone is on it. A touch is not a hover — see
       the same distinction in bindRail. */
    var hold = function () { hero.held = true; heroStopTimer(); };
    var release = function () { hero.held = false; heroStartTimer(); };
    slot.addEventListener('pointerenter', function (e) { if (e.pointerType !== 'touch') hold(); });
    slot.addEventListener('pointerleave', function (e) { if (e.pointerType !== 'touch') release(); });
    slot.addEventListener('focusin', function (e) {
      if (!e.target.matches || e.target.matches(':focus-visible')) hold();
    });
    slot.addEventListener('focusout', function (e) {
      if (e.relatedTarget && slot.contains(e.relatedTarget)) return;
      release();
    });

    var x0 = null, y0 = null;
    slot.addEventListener('touchstart', function (e) {
      if (hero.slides.length < 2) return;
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
    }, { passive: true });
    slot.addEventListener('touchend', function (e) {
      if (x0 === null || hero.slides.length < 2) return;
      var dx = e.changedTouches[0].clientX - x0;
      var dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      /* Horizontal intent only: a vertical drag is the page scrolling. */
      if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy)) return;
      heroGo(hero.index + (dx < 0 ? 1 : -1), true);
    }, { passive: true });
  }

  /* A hidden tab should not burn through the campaigns unseen. */
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) heroStopTimer();
    else if (hero.slides.length > 1) heroStartTimer();
  });
}

function renderCampaign() {
  var heroSlot = $('.hero-film');
  /* Nothing is decided yet. Show neither hero rather than the wrong one: the
     waiting shell holds the hero's footprint on the site's own sand, and no
     film is fetched. The markup starts in this state, so the shell is what the
     first paint draws — deciding it here alone would be deciding it one paint
     too late, which is the flash of "Timeless pieces" this removes.

     The only way out of 'loading' is an answered request: loadSettings() sets
     'ready' on success and 'error' on failure, and runs renderCampaign() again
     either way. There is no path that leaves the shell up for good. */
  var heroEl = $('.hero');
  if (homepageState === 'loading') {
    if (heroEl) heroEl.setAttribute('data-hero-state', 'loading');
    if (heroSlot) heroSlot.setAttribute('data-hero', 'unresolved');
    return;
  }
  if (heroEl) heroEl.setAttribute('data-hero-state', 'resolved');

  var list = activeCampaigns();
  hero.slides = list;
  if (hero.index >= list.length) hero.index = 0;

  var camp = byId('campaign-hero');
  var copy = $('.hero-copy');

  if (!list.length) {
    heroStopTimer();
    if (camp) camp.classList.add('hidden');
    if (copy) copy.classList.remove('hidden');
    if (heroSlot) heroSlot.classList.remove('hidden');
    renderHeroDots();
    paintDefaultHero();
    return;
  }

  bindHero();
  /* The copy column and the editorial film belong to the unconfigured
     homepage. A campaign brings its own words and its own picture, so both
     step aside while one is running and come back when none is. */
  if (copy) copy.classList.add('hidden');
  if (heroSlot) heroSlot.classList.add('hidden');
  if (camp) camp.classList.remove('hidden');
  renderCampaignTrack(list);
  slideTo(hero.index);
  syncSlideFocus();
  syncSlideVideo();
  putFirstPhotographFirst();
  preloadNextCampaign();

  renderHeroDots();
  heroStartTimer();
}

/* The site's own hero, for when no campaign is running. A campaign is drawn
   beside it and never in it, so there is nothing to put back. */
function paintDefaultHero() {
  var heroSlot = $('.hero-film');
  if (heroSlot) heroSlot.setAttribute('data-hero', 'default');
  /* Settled: this hero is the one. Now the film is worth its bytes. */
  activateDefaultHero();
}

/* Every published piece currently reduced. Publication is decided upstream —
   these are the pieces the endpoint already agreed to send — so being on sale
   never drags a draft, hidden or archived piece into view. */
function saleProducts() {
  return PRODUCTS.filter(function (p) { return p.isOnSale; });
}

/* The sale page's heading and its optional line beneath.

   One campaign behind everything shown, and it gets to speak for the page. Two
   or more and none of them does: borrowing one campaign's words to introduce
   another's pieces would be putting a sentence under Saima's name that she
   wrote about something else. The generic heading carries it instead, and the
   subheading is simply absent rather than invented.

   The campaign's internal name is not consulted here or anywhere — it is a
   label for the app's own lists, it is not unique, and it is not identity. */
var SALE_PAGE_HEADING = 'The Sale Edit';

function salePageCopy(shown) {
  var ids = {};
  shown.forEach(function (p) { if (p.saleId) ids[p.saleId] = p; });
  var keys = Object.keys(ids);
  if (keys.length !== 1) return { heading: SALE_PAGE_HEADING, subheading: '' };
  var p = ids[keys[0]];
  return {
    heading: blank(p.saleHeading) ? SALE_PAGE_HEADING : p.saleHeading,
    subheading: blank(p.saleSubheading) ? '' : p.saleSubheading
  };
}

/* ---------------------------------------------------------------------------
 * Drawing only what is on screen.
 *
 * Every view shares one document, and a photograph in a hidden view is still
 * downloaded. So the homepage is drawn when someone is on the homepage and the
 * listing when they are on a listing: a visitor who follows a link to one piece
 * is not made to pay for a page they never opened.
 * ------------------------------------------------------------------------- */

/* The header, which every view has. */
function renderNav() {
  renderEditsNav();
  renderSaleNav();
  renderCollectionNav();
  /* The season colours the whole site, so it is set here rather than by the
     hero that happens to carry it. */
  var c = activeCampaigns();
  document.body.setAttribute('data-theme',
    (c[hero.index] || c[0] || {}).theme || 'default');
}

/* Drawn once per change of data, not once per visit: coming back to it finds
   the photographs already there. */
var homeStale = true;

function renderHome() {
  if (homeStale) {
    homeStale = false;
    renderCampaign();
    renderSaleEdit();
    applySectionOrder();
    renderHomeSections();
  }
  /* Neither can be judged while hidden: a rail with no width looks like one
     with nothing to scroll, and a hero nobody can see does not advance. */
  railSyncArrows(ARRIVALS_RAIL);
  railSyncArrows(SEEN_RAIL);
  syncSlideFocus();
  heroStartTimer();
}

function renderView() {
  if (state.view === 'home') renderHome();
  else heroStopTimer();
  if (state.view === 'collection') renderListing();
  if (state.view === 'product') { renderProduct(); watchBuyButton(); }
  else renderBuyBar();
  renderTitle();
}

/* The catalogue or the settings have answered. Whatever is on screen is redrawn
   where it stands — not routed to again, which would put someone who has already
   started reading back at the top. */
function dataChanged() {
  homeStale = true;
  renderNav();
  renderView();
  renderBag();
  restoreScrollIfOwed();
  /* A piece opened by its own link could not be named until now. */
  reportRoute();
}

/* What the tab, the history menu and a screen reader call this page. */
var SITE_TITLE = document.title;

function renderTitle() {
  var name = '';
  if (state.view === 'product') {
    var p = findProductBySlug(state.slug);
    name = p ? p.name : '';
  } else if (state.view === 'collection') name = byId('collection-title').textContent;
  else if (state.view === 'inquiry') name = state.sent ? 'Thank you' : 'Your inquiry';
  else if (state.view === 'story') name = 'Our Story';
  else if (state.view === 'privacy') name = 'Privacy & Cookies';
  document.title = blank(name) ? SITE_TITLE : name + ' — Meraki by Saima';
}

/* What a collection says for itself: the line under its name on the homepage,
   when a campaign points at it. The same words in the second place they apply,
   and nothing at all where there are none. */
function collectionLine(collection) {
  var c = activeCampaigns().filter(function (x) {
    return campaignHref(x) === '#/collection/' + collection.slug;
  })[0];
  return c && !blank(c.subheading) ? c.subheading : '';
}

/* Whether filtering these pieces would do anything. When every one of them is
   made to order, one button changes nothing and the other empties the page. */
function filtersUseful(collection) {
  var list = PRODUCTS.filter(function (p) { return inCollection(p, collection); });
  return ['ready', 'mto'].every(function (f) {
    return list.some(function (p) { return matchesFilter(p, f); });
  });
}

function renderListing() {
  var collection = state.collection ? findCollectionBySlug(state.collection) : null;
  var edit = state.edit ? findEditBySlug(state.edit) : null;
  /* Only once the answer has actually arrived: until then every slug looks
     unresolvable, and flashing "not found" at someone whose page is still
     loading would be a lie. Collections come with the catalogue and edits with
     the settings, so each waits for its own. */
  var waiting = catalogue.status === 'loading' || (!!state.edit && homepageState === 'loading');
  var failed = catalogue.status === 'error' || (!!state.edit && homepageState === 'error');
  var missing = !waiting && !failed
    && ((!!state.collection && !collection) || (!!state.edit && !edit));

  var onSale = state.sale ? saleProducts() : null;
  var saleCopy = onSale ? salePageCopy(onSale) : null;

  byId('collection-title').textContent =
    saleCopy ? saleCopy.heading
    : edit ? edit.title : collection ? collection.name : 'The Collection';
  /* The campaign's own line, when exactly one campaign is behind the page.
     Hidden entirely otherwise — an empty element would still take space. */
  var sub = byId('sale-subheading');
  if (sub) {
    var subText = saleCopy ? saleCopy.subheading
      : edit ? edit.subtitle : collection ? collectionLine(collection) : '';
    sub.textContent = subText;
    sub.classList.toggle('hidden', blank(subText));
  }
  byId('collection-missing').classList.toggle('hidden', !missing);
  byId('collection-grid').classList.toggle('hidden', missing);

  /* A piece in two collections appears on both pages — and once on each, since
     it is one entry in PRODUCTS however many collections name it. */
  /* An edit carries its own selection and its own order, so the availability
     filter does not apply to it — the pieces were chosen, not queried. */
  var shown = missing ? []
    /* Whatever is reduced today, in the catalogue's own order. Availability is
       not a question the sale page asks — the reduction is the selection. */
    : onSale ? onSale
    /* Every public piece assigned to the edit, in the app's order. A piece that
       is no longer published simply is not found — the edit shortens rather
       than showing a gap, and no count caps an edit page. */
    : edit ? (edit.product_ids || []).map(findProduct).filter(Boolean)
    : PRODUCTS.filter(function (p) {
        return inCollection(p, collection) && matchesFilter(p, state.filter);
      });
  byId('filters').classList.toggle('hidden', waiting || missing || !!state.edit || !!onSale
    || (state.filter === 'all' && !filtersUseful(collection)));
  /* Four across leaves these numbers with one or two pieces stranded on a row
     of their own; three divides them evenly, or nearly. */
  var three = [3, 5, 6, 9].indexOf(shown.length) !== -1;
  byId('collection-grid').classList.toggle('grid-3', three);
  byId('collection-grid').innerHTML = waiting || failed ? ''
    : shown.map(function (p) { return cardHTML(p, false, three ? CARD_SIZES_3 : null); }).join('');
  byId('collection-retry').classList.toggle('hidden', !failed);
  /* A page with nothing on it still has to lead somewhere. */
  byId('collection-onward').classList.toggle('hidden',
    waiting || failed || missing || shown.length > 0);
  byId('collection-count').textContent =
    missing ? ''
    : waiting ? 'Loading the collection…'
    : failed ? 'We couldn’t load the collection.'
    /* A sale page with nothing on it is a real state — a link kept from a
       campaign that has ended, or one followed a minute too late. It says so
       plainly rather than counting to zero, and the way on is the catalogue. */
    : (onSale && !shown.length) ? 'Nothing is reduced just now. The collection is all here.'
    : (!shown.length && state.filter === 'ready') ? 'Nothing here is ready to ship just now.'
    : !shown.length ? 'Nothing here just now.'
    : collectionCount(shown.length);
  Array.prototype.forEach.call(byId('filters').children, function (b) {
    b.setAttribute('aria-pressed', String(b.dataset.filter === state.filter));
  });
}

/* ---------- product ---------- */
var SEEN_SIZES = '(max-width:640px) 45vw, (max-width:1100px) 30vw, 240px';

/* Photographs customers sent in.
 *
 * Shown on the page rather than behind a control: a trust signal nobody opens
 * is not a trust signal. Nothing is said about who they are — no name, no
 * quote, no place — because the app supplies an approved image and nothing
 * else, and inventing the rest would be inventing the customer.
 *
 * With none, the section leaves no trace: the heading, the grid and the space
 * they would occupy are all gone, and the page reads exactly as it did before
 * any of this existed. */
function renderCustomerPhotos(p) {
  var section = byId('pdp-seen');
  var grid = byId('pdp-seen-grid');
  if (!section || !grid) return;

  var shots = (p && p.customerPhotos) || [];
  section.classList.toggle('hidden', shots.length === 0);
  if (!shots.length) { grid.dataset.seen = ''; grid.innerHTML = ''; return; }

  /* These photographs belong to the piece. renderProduct() runs again every
     time the visitor picks a different photograph in the gallery above, and
     rewriting this grid then destroyed every picture in it and fetched them
     again — so choosing a gallery photograph made the customer photographs
     blink too. Rebuilt only when the photographs themselves change. */
  var key = shots.map(function (img) { return img.src; }).join('|');
  if (grid.dataset.seen === key) return;
  grid.dataset.seen = key;

  grid.innerHTML = shots.map(function (img, i) {
    return '<button class="seen-shot" type="button" data-seen="' + i + '"'
      + ' aria-label="View customer photograph ' + (i + 1) + ' of ' + shots.length + '">'
      + imgHTML(img, SEEN_SIZES, 'loading="lazy" decoding="async"')
      + '</button>';
  }).join('');
}

/* The words and the address for the link back out of a piece.
 *
 * Whatever the visitor came from, if it still resolves. A collection that has
 * since been retired, or an edit that has been unpublished, is not somewhere to
 * send anyone, so it falls through to the piece's own collection — and to the
 * whole catalogue when it has none. That last answer is the one this link
 * always gave, which is why a piece opened from a message still behaves exactly
 * as it did before any of this. */
function backTarget(p) {
  var to = state.returnTo;
  if (!blank(to)) {
    var hash = String(to).replace(/^#\/?/, '');
    if (hash === '') return { href: '#/', label: 'Home' };
    if (hash === 'collection') return { href: '#/collection', label: 'Collection' };
    if (hash === 'ready') return { href: '#/ready', label: 'Ready Now' };
    if (hash === 'made-to-order') return { href: '#/made-to-order', label: 'Made to Order' };
    if (hash === 'sale') return { href: '#/sale', label: 'Sale' };
    if (hash.indexOf('collection/') === 0) {
      var c = findCollectionBySlug(safeDecode(hash.slice(11)));
      if (c) return { href: '#/collection/' + c.slug, label: c.name };
    }
    if (hash.indexOf('edit/') === 0) {
      var e = findEditBySlug(safeDecode(hash.slice(5)));
      if (e) return { href: '#/edit/' + e.slug, label: e.title };
    }
  }

  /* Nowhere remembered: the piece's own first collection, if it is one the
     catalogue actually shows. */
  var own = ((p && p.collections) || [])[0];
  var owned = blank(own) ? null : findCollectionBySlug(collectionSlug(own));
  if (owned) return { href: '#/collection/' + owned.slug, label: owned.name };

  return { href: '#/collection', label: 'Collection' };
}

function renderBackLink(p) {
  var link = byId('pdp-back');
  if (!link) return;
  var target = backTarget(p);
  link.setAttribute('href', target.href);
  link.textContent = '← ' + target.label;
}

function specValuesOf(p, key) {
  var row = p.specs.filter(function (r) { return r.key === key; })[0];
  return row ? row.values : [];
}

/* What to show someone after this piece: its own collection first, then pieces
   for the same kind of occasion, then whatever is nearest in price. It was the
   first four in the catalogue, whichever piece was open. */
function relatedTo(p) {
  var mine = {}, occasions = specValuesOf(p, 'occasion');
  p.collections.forEach(function (n) { mine[collectionSlug(n)] = true; });
  return PRODUCTS.filter(function (x) { return x.id !== p.id; }).map(function (x, i) {
    var together = x.collections.some(function (n) { return mine[collectionSlug(n)]; });
    var alike = specValuesOf(x, 'occasion').some(function (o) { return occasions.indexOf(o) !== -1; });
    return { p: x, i: i, together: together, rank: (together ? 2 : 0) + (alike ? 1 : 0),
      gap: Math.abs((x.priceValue || 0) - (p.priceValue || 0)) };
  }).sort(function (a, b) {
    return b.rank - a.rank || a.gap - b.gap || a.i - b.i;
  }).slice(0, 4);
}

/* The price and the button, for a phone that has scrolled past them.
 *
 * It never sits over the cookie question: that is answered first, and two bars
 * would be half a small screen. Whether the page's own button can be seen is
 * the browser's to say; without that answer the bar simply stays away. */
var buybar = { due: false, watch: null, addedAt: 0 };

function renderBuyBar() {
  var p = state.view === 'product' ? findProductBySlug(state.slug) : null;
  var on = !!p && buybar.due && byId('consent').classList.contains('hidden');
  byId('buybar').classList.toggle('hidden', !on);
  document.body.classList.toggle('has-buybar', on);
  if (!p) return;
  var main = byId('pdp-add');
  byId('buybar-name').textContent = p.name;
  byId('buybar-price').innerHTML = p.isOnSale
    ? '<s class="was">' + esc(p.regularPrice) + '</s> <span class="now">' + esc(p.price) + '</span>'
    : esc(p.price);
  var add = byId('buybar-add');
  add.dataset.state = main.dataset.state;
  add.textContent = main.dataset.state === 'added' ? 'View inquiry' : main.textContent;
}

if (window.IntersectionObserver) {
  buybar.watch = new IntersectionObserver(function (entries) {
    var last = entries[entries.length - 1];
    /* No size means the page is not showing the button at all, which is not the
       same as having scrolled past it. */
    buybar.due = !last.isIntersecting && last.boundingClientRect.width > 0;
    renderBuyBar();
  });
}

/* Asked afresh for each piece opened. The observer reports changes, and a button
   that goes from "not shown" to "shown, but further down" has not changed. */
function watchBuyButton() {
  if (!buybar.watch) return;
  buybar.watch.unobserve(byId('pdp-add'));
  buybar.watch.observe(byId('pdp-add'));
}

function renderProduct() {
  var p = findProductBySlug(state.slug);

  /* Set before the piece resolves, so a slug that is still loading — or that
     never resolves — still offers a way back rather than a dead arrow. */
  renderBackLink(p);

  /* The product may be unknown because the catalogue has not arrived yet, or
     because it genuinely is not there. Those read very differently to a
     visitor, so say which — and never fall through into the render below with
     nothing to render. */
  var stateEl = byId('pdp-state');
  var pdp = $('#view-product .pdp');
  var also = $('#view-product .also');
  byId('pdp-retry').classList.toggle('hidden', !!p || catalogue.status !== 'error');
  byId('pdp-missing').classList.toggle('hidden', !!p || catalogue.status !== 'ready');
  if (!p) {
    stateEl.textContent =
      catalogue.status === 'error' ? 'We couldn’t load this piece.'
      : catalogue.status === 'loading' ? 'Loading…' : '';
    stateEl.classList.toggle('hidden', catalogue.status === 'ready');
    pdp.classList.add('hidden');
    also.classList.add('hidden');
    byId('pdp-seen').classList.add('hidden');
    renderBuyBar();
    return;
  }
  stateEl.classList.add('hidden');
  pdp.classList.remove('hidden');
  also.classList.remove('hidden');
  renderCustomerPhotos(p);

  /* A different piece means none of the previous piece's gallery state applies
     — not the viewer's photographs, not its index, not a half-finished swipe,
     and not a scroll lock left behind by a viewer that was never closed
     properly. Done here rather than in the router so it holds however the
     visitor arrived. */
  if (renderedSlug !== state.slug) {
    resetGallery();
    renderedSlug = state.slug;
  }

  var shots = p.images;
  if (state.shot >= shots.length) state.shot = 0;

  /* Everything below reuses one <img> across every product the visitor opens,
     so each render has to hand it over completely rather than write over the
     parts it happens to touch. The token is what lets a late callback tell
     whether the element it is about to change is still the one it was fired
     for. */
  pdpRender += 1;

  var hero = byId('pdp-hero');
  /* A piece can be published before its photographs are. It keeps its page; the
     frame is simply empty. */
  var shot = shots[state.shot] || { src: '', alt: '' };

  hero.dataset.render = String(pdpRender);
  /* The previous product may have spent its one fallback. This one starts
     with its own. */
  delete hero.dataset.retrying;

  /* srcset before src, and this order is load-bearing. Assigning src runs the
     selection algorithm immediately, and if the previous product's srcset were
     still on the element the browser would pick a candidate from it — briefly
     fetching, and possibly showing, a photograph of a different garment. */
  hero.classList.toggle('hidden', !shot.src);
  var heroSet = imageSrcset(shot);
  if (heroSet && shot.srcset && shot.srcset !== heroSet) hero.dataset.renditions = shot.srcset;
  else delete hero.dataset.renditions;
  if (heroSet) { hero.sizes = '(max-width:699px) 92vw, (max-width:1340px) 46vw, 600px'; hero.srcset = heroSet; }
  else { hero.removeAttribute('srcset'); hero.removeAttribute('sizes'); }
  if (shot.src) hero.src = shot.src; else hero.removeAttribute('src');
  hero.alt = shot.alt;
  hero.setAttribute('aria-label', 'View ' + (p.name || 'this piece') + ' larger');

  /* One photograph needs no thumbnail strip. Hiding the container rather than
     just emptying it also removes the gallery's 14px flex gap, which an empty
     strip would otherwise leave under the main image. */
  var thumbs = byId('pdp-thumbs');
  thumbs.classList.toggle('hidden', shots.length < 2);

  /* The strip belongs to the piece, not to the photograph chosen within it.
     Rewriting innerHTML here on every render destroyed every <img> in the strip
     and built new ones — and a new element has nothing decoded to paint, so the
     whole row blinked out to its own ground and back each time the visitor
     picked a different photograph, re-requesting pictures that were already
     loaded. So the strip is rebuilt only when the photographs themselves
     change, and choosing one is an attribute change on elements that stay put.

     Keyed on the addresses rather than on the slug: it is the pictures this
     strip is made of, so two renders showing the same pictures can share it. */
  var stripKey = shots.length < 2 ? '' : shots.map(function (s) { return s.src; }).join('|');
  if (thumbs.dataset.strip !== stripKey) {
    thumbs.dataset.strip = stripKey;
    thumbs.innerHTML = stripKey === '' ? '' : shots.map(function (s, i) {
      /* The first row is beside the photograph it belongs to and is on screen
         the moment the page is, so it is fetched rather than deferred; the rest
         of a long strip stays lazy. */
      var eager = i < THUMB_EAGER;
      return '<button data-shot="' + i + '" aria-label="View ' + (i + 1) + '">' +
        imgHTML(s, '(max-width:900px) 24vw, 130px',
          (eager ? 'fetchpriority="high"' : 'loading="lazy"')
          + ' decoding="async" style="object-position:' + (i === 0 ? '50% 15%' : '50% 30%') + '"') +
        '</button>';
    }).join('');
  }

  /* Which one is chosen. The only thing a click changes down here — the
     stylesheet takes the border and the opacity from this attribute, so the
     selection fades between two thumbnails that were never rebuilt. */
  Array.prototype.forEach.call(thumbs.children, function (btn, i) {
    btn.setAttribute('aria-pressed', String(state.shot === i));
  });

  byId('pdp-name').textContent = p.name;
  /* The same line the cards print, so a piece cannot read one way in the grid
     and another on its own page. textContent for a piece that is not on sale —
     the markup it had before — and the shared builder when it is. */
  var priceEl = byId('pdp-price');
  priceEl.classList.toggle('onsale', !!p.isOnSale);
  if (p.isOnSale) priceEl.innerHTML = priceInnerHTML(p);
  else priceEl.textContent = p.price;
  byId('pdp-status').textContent = p.availabilityLabel;
  byId('pdp-dot').style.background = p.dot;
  byId('pdp-desc').textContent = p.description;
  byId('pdp-desc').classList.toggle('hidden', blank(p.description));
  var facts = specValuesOf(p, 'fabric').concat(specValuesOf(p, 'pieces')).join(' · ');
  byId('pdp-facts').textContent = facts;
  byId('pdp-facts').classList.toggle('hidden', blank(facts));
  byId('pdp-seen-jump').classList.toggle('hidden', !p.customerPhotos.length);

  /* Nothing to say about timing means no line — an empty <p> would still take
     its place in the flex column and leave a gap under the button. The helper
     returns '' rather than null or undefined, so nothing can reach the page as
     the word "undefined". */
  var deliveryEl = byId('pdp-delivery');
  var delivery = getEffectiveFulfillment(p, SETTINGS);
  deliveryEl.textContent = delivery;
  deliveryEl.classList.toggle('hidden', blank(delivery));

  /* A piece with no published sizes shows no size control at all. Not an empty
     row, and emphatically not a fabricated "Custom" button — the app decides
     which sizes exist, and none is a legitimate answer. Such a piece can still
     be added to an inquiry; sizing is then settled in the conversation.

     While SHOW_SIZE_SELECTION is off the same is true of every piece: the
     block goes, heading and note with it, and nothing takes its place. The
     page runs from the description straight to Add to Inquiry. */
  var offerSizes = SHOW_SIZE_SELECTION && p.sizes.length > 0;
  byId('pdp-size-block').classList.toggle('hidden', !offerSizes);
  byId('pdp-sizes').innerHTML = !offerSizes ? '' : p.sizes.map(function (s) {
    return '<button data-size="' + esc(s) + '" aria-pressed="' + (state.size === s) + '">' + esc(s) + '</button>';
  }).join('');

  /* Hiding the block when nothing survives also removes its top rule, which
     would otherwise sit under the delivery note as an unexplained hairline. */
  var specsEl = byId('pdp-specs');
  specsEl.classList.toggle('hidden', p.specs.length === 0);
  /* Several values read as one answer to one question — "Organza, Raw Silk" is
     what the garment is made of — so they are set as a sentence rather than
     broken into chips, which would turn a quiet specification into a filter
     bar. */
  specsEl.innerHTML = p.specs.map(function (r) {
    return '<div><p class="k">' + esc(r.label) + '</p>'
      + '<p class="v">' + esc(r.values.join(', ')) + '</p></div>';
  }).join('');

  /* "Select a size" is only an instruction when a size is actually on offer. */
  var ready = !offerSizes || state.size !== null;
  var inBag = state.bag.some(function (b) { return b.id === p.id; });
  var add = byId('pdp-add');
  add.dataset.state = inBag ? 'added' : (ready ? 'ready' : 'idle');
  add.textContent = inBag ? 'In your inquiry ✓' : (!ready ? 'Select a size'
    : p.availability === 'sold_out' ? 'Ask about this piece' : 'Add to inquiry');
  add.disabled = inBag;
  byId('pdp-go').classList.toggle('hidden', !inBag);
  renderBuyBar();

  /* With nothing to suggest, the heading and the See More below it would be a
     section about nothing, so the whole block goes. */
  var picks = relatedTo(p);
  also.classList.toggle('hidden', picks.length === 0);
  /* Same reasoning as the thumbnail strip: these four pieces are a property of
     the piece being looked at, not of the photograph chosen within it, so
     choosing a photograph must not tear them down and fetch them again. */
  var related = byId('pdp-related');
  var relatedPieces = picks.map(function (r) { return r.p; });
  var relatedKey = relatedPieces.map(function (x) { return x.id; }).join('|');
  if (related.dataset.related !== relatedKey) {
    related.dataset.related = relatedKey;
    related.innerHTML = relatedPieces.map(function (x) { return cardHTML(x, true); }).join('');
  }
  /* Named for the collection only when everything under the name is in it. */
  var home = picks.length && picks.every(function (r) { return r.together; })
    ? findCollectionBySlug(p.collections[0]) : null;
  if (home && !relatedPieces.every(function (x) { return inCollection(x, home); })) home = null;
  byId('pdp-also-title').textContent = home ? 'More from ' + home.name : 'You may also like';
  byId('pdp-more').dataset.nav = home ? '#/collection/' + home.slug : '#/collection';
}

/* ---------- inquiry ---------- */
var BAG_KEY = 'meraki.inquiry.v1';

/* True while a submission is in flight. Read by renderBag so the button cannot
   be re-enabled underneath a request that is still running. */
var submitting = false;

function saveBag() {
  try { localStorage.setItem(BAG_KEY, JSON.stringify(state.bag)); } catch (e) { /* private mode */ }
}

/* Only the product id and the chosen size are persisted — never a copy of the
   product. Everything a row displays is read from the catalogue at render
   time, so a saved inquiry can never show a stale name, price or photograph.

   Loading deliberately does NOT check ids against PRODUCTS. It used to, which
   meant that if the catalogue were ever momentarily empty — precisely what
   happens while an async fetch is in flight — every entry looked unknown, the
   bag was emptied, and the next save wrote that empty bag over the customer's
   inquiry. Persistence and validation are separate concerns: an entry is kept
   until the visitor removes it. */
function loadBag() {
  try {
    var raw = localStorage.getItem(BAG_KEY);
    var saved = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(saved)) return;
    state.bag = saved
      .filter(function (b) { return b && b.id; })
      .map(function (b) { return { id: b.id, size: b.size }; });
  } catch (e) { state.bag = []; }
}

/* The bag belongs to the browser, not to the tab. Each tab keeps its own copy to
   draw from, so before one changes it the stored list is read again — otherwise
   the last tab to save quietly discards whatever the others added.

   Nothing stored is not the same as an empty bag: it is also what private mode
   looks like, and there this tab's copy is the only one there is. */
function syncBag() {
  try { if (localStorage.getItem(BAG_KEY) !== null) loadBag(); } catch (e) { /* private mode */ }
}

/* A saved entry whose product is not in the catalogue is still shown and still
   removable — it is never dropped on the visitor's behalf. Which message it
   carries depends on whether the catalogue has finished loading. */
/* What the pieces in the inquiry come to.
 *
 * Presentation only. The number that matters is the one api/inquiries.js works
 * out for itself when the inquiry is sent — this cannot be submitted and is not
 * trusted if it were. It exists so the customer can see what they are asking
 * about before they ask.
 *
 * A bag entry is an id and a size; the piece is looked up live in PRODUCTS on
 * every render, so a sale that starts or ends while a tab sits open is reflected
 * the next time the bag draws rather than remembered from when it was filled.
 * Quantity is not a concept here — the add button refuses a piece already in the
 * bag — so each line counts once.
 *
 * The percent is never derived from the two prices: it is the resolved figure,
 * and floor rounding means $497 to $399 is 19%, which recomputing would call 20. */
function bagTotals() {
  var t = { regular: 0, effective: 0, saved: 0, saleItems: 0, priced: 0 };
  state.bag.forEach(function (b) {
    var p = findBagProduct(b.id);
    if (!p || typeof p.priceValue !== 'number') return;
    var regular = typeof p.regularPriceValue === 'number' ? p.regularPriceValue : p.priceValue;
    t.priced += 1;
    t.regular += regular;
    t.effective += p.priceValue;
    if (p.isOnSale) { t.saleItems += 1; t.saved += regular - p.priceValue; }
  });
  return t;
}

/* The price line for one piece in the bag. A piece that is not reduced prints
   exactly what it always did. */
function bagPriceHTML(p) {
  if (!p.isOnSale) return esc(p.price);
  var saved = p.regularPriceValue - p.priceValue;
  return '<span class="bagprice">'
    + '<s class="was">' + esc(p.regularPrice) + '</s> '
    + '<span class="now">' + esc(p.price) + '</span>'
    + '<span class="saletag">' + esc(p.discountPercent) + '% OFF</span></span>'
    + '<span class="saved">You save ' + esc(formatPrice(saved, p.currency)) + '</span>';
}

function bagRowHTML(b, i) {
  var p = findBagProduct(b.id);
  var name = p ? p.name
    : catalogue.status === 'ready' ? 'No longer available'
    : catalogue.status === 'error' ? 'Couldn’t load this piece'
    : 'Loading…';
  /* Both halves are optional: the price is unknown until the catalogue lands,
     and the size is genuinely absent for a piece that publishes none. Built
     from whatever is actually known rather than from a fixed template with
     holes in it. */
  var bits = [];
  if (p && !blank(p.price)) bits.push(bagPriceHTML(p));
  if (!blank(b.size)) bits.push('Size ' + esc(b.size));
  var line = bits.join(' · ');

  /* Both lead back to the piece, for a last look before sending. One stop for a
     keyboard: the picture repeats the name's link, so it is left out of the
     tab order and unnamed. */
  var open = p ? '<a href="' + productPath(p) + '"' : '';
  return '<div class="bagrow">' + (p ? open + ' class="thumb" tabindex="-1" aria-hidden="true">' : '<div class="thumb">') +
    (p ? imgHTML(p.images[0], '92px', 'loading="lazy" decoding="async"') : '') + (p ? '</a>' : '</div>') +
    '<div class="info"><p class="name">' + (p ? open + '>' + esc(name) + '</a>' : esc(name)) + '</p>' +
    (line ? '<p class="price' + (p && p.isOnSale ? ' onsale' : '') + '">' + line + '</p>' : '') +
    '<p class="status" style="margin-top:2px">' + esc(p ? p.availabilityLabel : '') + '</p></div>' +
    '<button class="remove" data-remove="' + i + '" aria-label="Remove ' + esc(name) + ' from your inquiry">Remove</button></div>';
}

/* The summary under the list. Absent entirely when nothing is reduced — a
   customer with no sale pieces should not be shown a savings line reading zero,
   or a "regular value" that is the same number twice.

   "Inquiry value", not a total: nothing has been bought, nothing is owed, and
   the words should not suggest otherwise. */
function renderBagSummary() {
  var el = byId('bag-summary');
  if (!el) return;
  var t = bagTotals();
  if (!t.saleItems || !t.priced) { el.innerHTML = ''; el.classList.add('hidden'); return; }
  var cur = 'USD';
  for (var i = 0; i < state.bag.length; i++) {
    var p = findBagProduct(state.bag[i].id);
    if (p && p.currency) { cur = p.currency; break; }
  }
  el.classList.remove('hidden');
  el.innerHTML =
    '<div class="sumrow"><span>Regular value</span><span>' + esc(formatPrice(t.regular, cur)) + '</span></div>'
    + '<div class="sumrow"><span>Inquiry value</span><span class="now">' + esc(formatPrice(t.effective, cur)) + '</span></div>'
    + '<div class="sumrow saved"><span>You save</span><span>' + esc(formatPrice(t.saved, cur)) + '</span></div>';
}

function renderBag() {
  byId('bag-count').textContent = String(state.bag.length);
  var n = state.bag.length;
  byId('bag-label').textContent = n === 0 ? 'Nothing selected yet'
    : n + (n === 1 ? ' look selected' : ' looks selected');

  byId('bag-list').innerHTML = n === 0
    ? '<div class="empty"><p class="body">You haven\'t selected any looks yet.</p>' +
      '<button class="pill pill-ghost" style="padding:14px 28px" data-nav="#/collection">Browse the collection</button></div>'
    : state.bag.map(function (b, i) { return bagRowHTML(b, i); }).join('');
  renderBagSummary();

  var submit = byId('inq-submit');
  submit.dataset.ready = String(n > 0);
  /* Never re-enable mid-flight: renderBag runs for reasons unrelated to the
     submission, and an enabled button during a request invites a second one. */
  submit.disabled = n === 0 || submitting;
  /* A button that cannot be pressed has to say what it is waiting for. */
  byId('inq-empty-note').classList.toggle('hidden', n > 0);
  /* Added while the last inquiry was still on its way, so it was not part of it. */
  byId('inq-more').classList.toggle('hidden', n === 0);
}

/* Everything the atelier needs to answer an inquiry, in the shape
   POST /api/inquiries expects.

   Deliberately thin: product ids and the requested size, nothing else. Name,
   sku, slug and price are re-read from the database server-side, because a
   payload that has been sitting in a browser tab — or edited by hand — is a
   request, not a source of truth. The id identifies the piece; everything
   descriptive is the server's to decide. */
function inquiryPayload(form) {
  var contents = {
    customer: {
      name: form.name.value.trim(),
      phone: form.phone.value.trim(),
      email: form.email.value.trim(),
      /* Inquiry-level: one state, one size, however many pieces. */
      state: form.state.value,
      preferred_size: form.preferred_size.value,
      note: form.note.value.trim()
    },
    items: state.bag.map(function (b) {
      var p = findBagProduct(b.id);
      /* Product id only. Size is asked once for the whole inquiry now, so
         nothing per-item is sent — inquiry_items.requested_size stays for the
         records written before that was true. */
      return { product_id: p ? p.id : b.id };
    })
  };
  return {
    client_submission_id: submissionId(contents),
    customer: contents.customer,
    items: contents.items
  };
}

/* ---------- inquiry submission ---------- */

/* One id per inquiry, held across retries on purpose. If the network drops after
   the server has committed, the customer's retry carries the same id, the unique
   constraint catches it, and they get the original inquiry back instead of a
   second one landing in Saima's inbox. Cleared only once a submission has
   actually succeeded.

   The same inquiry, though. A customer who corrects their phone number or adds a
   piece before trying again is sending something different, and under the old id
   the server would keep the first version and thank them for the second. So the
   id is stored beside a fingerprint of what it was issued for, and changed
   contents get an id of their own. The fingerprint is a one-way checksum: no
   name, number or note is written to the browser. */
var SUBMISSION_KEY = 'meraki.inquiry.submission';
var currentSubmissionId = null;

function uuidv4() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  /* Older Safari. getRandomValues is available far earlier than randomUUID. */
  var b = new Uint8Array(16);
  (window.crypto || {}).getRandomValues
    ? crypto.getRandomValues(b)
    : (function () { for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256); })();
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  var h = [];
  for (var i = 0; i < 16; i++) h.push((b[i] + 0x100).toString(16).slice(1));
  return h.slice(0, 4).join('') + '-' + h.slice(4, 6).join('') + '-' + h.slice(6, 8).join('') +
    '-' + h.slice(8, 10).join('') + '-' + h.slice(10, 16).join('');
}

function fingerprint(text) {
  var a = 5381, b = 52711;
  for (var i = 0; i < text.length; i++) {
    var c = text.charCodeAt(i);
    a = (a * 33 ^ c) >>> 0;
    b = (b * 31 + c) >>> 0;
  }
  return a.toString(36) + b.toString(36);
}

function submissionId(contents) {
  var print = fingerprint(JSON.stringify(contents));
  if (!currentSubmissionId) {
    /* Survives a reload mid-retry, so a customer who refreshes after a timeout
       still deduplicates against the attempt that may have landed. */
    try { currentSubmissionId = localStorage.getItem(SUBMISSION_KEY) || null; } catch (e) {}
  }
  /* "id|fingerprint". */
  var held = String(currentSubmissionId || '').split('|');
  if (held[0] && held[1] === print) return held[0];

  var id = uuidv4();
  currentSubmissionId = id + '|' + print;
  try { localStorage.setItem(SUBMISSION_KEY, currentSubmissionId); } catch (e) {}
  return id;
}

function retireSubmissionId() {
  currentSubmissionId = null;
  try { localStorage.removeItem(SUBMISSION_KEY); } catch (e) {}
}

/* ---------- validation ---------- */

/* US only for now. The customer types whatever shape feels natural and it is
   reduced to one canonical form here; the same rule runs again server-side,
   which is the one that counts. Returns '+1XXXXXXXXXX' or null. */
function normalizeUsPhone(raw) {
  if (blank(raw)) return null;
  /* A number pasted from a contact card or a web page brings its typography with
     it: invisible direction marks, non-breaking hyphens, en dashes. */
  var s = String(raw).replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-').trim();
  if (s.length > 40) return null;
  if (/[a-z]/i.test(s)) return null;              /* letters, extensions */
  if (/[^0-9+()\-.\s]/.test(s)) return null;
  var digits = s.replace(/\D/g, '');
  if (digits.length === 11 && digits.charAt(0) === '1') digits = digits.slice(1);
  if (digits.length !== 10) return null;
  if (/^[01]/.test(digits) || /^[01]/.test(digits.slice(3))) return null;
  return '+1' + digits;
}

var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function setFieldError(name, message) {
  var el = byId('err-' + name);
  var input = $('#inquiry-form [name="' + name + '"]');
  if (el) {
    el.textContent = message || '';
    el.classList.toggle('hidden', !message);
  }
  if (input) {
    /* Not colour alone: the message is real text beside the field, and the
       state is announced. */
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
}

function clearFieldErrors() {
  ['name', 'phone', 'email', 'state', 'preferred_size', 'note']
    .forEach(function (n) { setFieldError(n, ''); });
  var box = byId('inq-error');
  if (box) { box.textContent = ''; box.classList.add('hidden'); }
}

/* Returns the first invalid field name, or null. Messages say what to do rather
   than what went wrong. */
function validateInquiryForm(form) {
  clearFieldErrors();
  var first = null;
  var fail = function (n, m) { setFieldError(n, m); if (!first) first = n; };

  if (blank(form.name.value)) fail('name', 'Please tell us your name.');

  if (blank(form.phone.value)) fail('phone', 'Please add a phone number so we can reach you.');
  else if (!normalizeUsPhone(form.phone.value)) fail('phone', 'Enter a valid 10-digit U.S. phone number.');

  if (!blank(form.email.value) && !EMAIL_RE.test(form.email.value.trim().toLowerCase())) {
    fail('email', 'This email address doesn\'t look right.');
  }

  if (blank(form.state.value)) fail('state', 'Please choose your state.');
  if (blank(form.preferred_size.value)) fail('preferred_size', 'Please choose a preferred size.');

  if (form.note.value.length > 2000) fail('note', 'Please keep this under 2000 characters.');

  return first;
}

function focusField(name) {
  var input = $('#inquiry-form [name="' + name + '"]');
  if (!input) return;
  try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
  if (input.scrollIntoView) input.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function setSubmitting(on) {
  var btn = byId('inq-submit');
  if (!btn) return;
  btn.disabled = on || state.bag.length === 0;
  btn.dataset.sending = String(on);
  btn.textContent = on ? 'Sending…' : 'Request these looks';
}

function showFormError(message) {
  var box = byId('inq-error');
  if (!box) return;
  box.textContent = message;
  box.classList.remove('hidden');
  /* It sits under the button, which on a phone is often the last thing on the
     screen. A failure nobody sees looks like an inquiry that was sent. */
  box.scrollIntoView({ block: 'nearest' });
}

/* ---------- image viewer ---------- */

/* Opening a photograph is for looking at the embroidery, so the viewer loads
   the master rather than a rendition — image.src is the master, and no srcset
   is set here on purpose. The responsive selection on the page itself is
   untouched; this is a separate, deliberate request for the largest source.

   Only PDP gallery images open it. A catalogue card is a link to a product and
   stays one. */
var lightbox = { open: false, shots: [], index: 0, returnFocus: null, scrollY: 0 };

/* Which product the PDP is currently rendered for, and a counter that changes
   on every render. Between them they let anything asynchronous work out
   whether the page still belongs to it. */
var renderedSlug = null;
var pdpRender = 0;
var touchStart = null;

/* Hand the gallery over to a different product.
 *
 * Called on every change of piece, whether or not the viewer was closed
 * properly — the point is that it cannot be left holding photographs of a
 * garment that is no longer on screen. Safe to call when nothing is open. */
function resetGallery() {
  if (lightbox.open) closeLightbox(true);

  lightbox.shots = [];
  lightbox.index = 0;
  lightbox.returnFocus = null;
  touchStart = null;

  var img = byId('lb-img');
  if (img) { img.removeAttribute('src'); img.removeAttribute('srcset'); img.alt = ''; }
  byId('lightbox').classList.add('hidden');
  byId('lb-count').textContent = '';
}

/* iOS ignores `overflow:hidden` on body often enough to be unreliable, so the
   page is pinned by position and put back exactly where it was on close. */
function lockPageScroll() {
  lightbox.scrollY = window.scrollY || window.pageYOffset || 0;
  document.body.style.position = 'fixed';
  document.body.style.top = -lightbox.scrollY + 'px';
  document.body.style.left = '0';
  document.body.style.right = '0';
  document.body.style.width = '100%';
}

function unlockPageScroll(leaving) {
  document.body.style.position = '';
  document.body.style.top = '';
  document.body.style.left = '';
  document.body.style.right = '';
  document.body.style.width = '';
  /* Going to another page: where that one starts is the router's to say. */
  if (leaving) return;
  /* Two goes on purpose. Un-fixing the body does not restore the document's
     full height synchronously, so the first scroll can still be clamped
     against the collapsed page; the second runs once layout has settled and
     lands exactly. Reading scrollHeight forces the reflow in between. */
  var y = lightbox.scrollY;
  void document.documentElement.scrollHeight;
  window.scrollTo(0, y);
  requestAnimationFrame(function () { if (!lightbox.open) window.scrollTo(0, y); });
}

function renderLightbox() {
  var shot = lightbox.shots[lightbox.index];
  if (!shot) return;
  var img = byId('lb-img');
  /* The master, at full size. No srcset: a rendition is the wrong answer to
     "let me look closely". */
  img.removeAttribute('srcset');
  img.removeAttribute('sizes');
  img.src = shot.src;
  img.alt = shot.alt || '';

  var many = lightbox.shots.length > 1;
  byId('lb-prev').classList.toggle('hidden', !many);
  byId('lb-next').classList.toggle('hidden', !many);
  byId('lb-count').textContent = many ? (lightbox.index + 1) + ' / ' + lightbox.shots.length : '';
}

function openLightbox(shots, index, trigger) {
  if (!shots || !shots.length) return;
  lightbox.shots = shots;
  lightbox.index = Math.max(0, Math.min(index || 0, shots.length - 1));
  lightbox.returnFocus = trigger || null;
  lightbox.open = true;

  lockPageScroll();
  byId('lightbox').classList.remove('hidden');
  renderLightbox();
  /* Focus lands on Close so the first key press does the obvious thing, and so
     focus is never left sitting behind the overlay. */
  byId('lb-close').focus();
}

function closeLightbox(leaving) {
  if (!lightbox.open) return;
  lightbox.open = false;
  byId('lightbox').classList.add('hidden');
  /* Release the master so a long browse does not hold every photograph open. */
  byId('lb-img').removeAttribute('src');
  unlockPageScroll(leaving === true);
  if (leaving !== true && lightbox.returnFocus && lightbox.returnFocus.focus) {
    lightbox.returnFocus.focus({ preventScroll: true });
  }
  lightbox.returnFocus = null;
}

function stepLightbox(delta) {
  if (!lightbox.open || lightbox.shots.length < 2) return;
  var n = lightbox.shots.length;
  lightbox.index = (lightbox.index + delta + n) % n;   /* wraps both ways */
  renderLightbox();
}

/* The customer photographs of the piece currently on screen. Deliberately its
   own accessor beside currentGalleryShots(): the two sets are never appended,
   never interleaved, and the viewer is handed one or the other — so stepping
   through customer photographs cannot wander into the studio ones. */
function currentCustomerShots() {
  var p = findProductBySlug(state.slug);
  return (p && p.customerPhotos) || [];
}

/* The photographs of the piece currently on screen. */
function currentGalleryShots() {
  var p = findProductBySlug(state.slug);
  return p ? p.images : [];
}

/* The main photograph carries button semantics in the markup, so it also has
   to answer to the keys a button answers to. */
byId('pdp-hero').addEventListener('keydown', function (e) {
  if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
  e.preventDefault();
  openLightbox(currentGalleryShots(), state.shot, byId('pdp-hero'));
});

byId('lb-close').addEventListener('click', function () { closeLightbox(); });
byId('lb-prev').addEventListener('click', function () { stepLightbox(-1); });
byId('lb-next').addEventListener('click', function () { stepLightbox(1); });

/* Backdrop closes; the photograph itself does not, so an attempt to pinch or
   pan cannot dismiss it by accident. */
byId('lightbox').addEventListener('click', function (e) {
  if (e.target === this || e.target === byId('lb-stage')) closeLightbox();
});

document.addEventListener('keydown', function (e) {
  if (!lightbox.open) return;
  if (e.key === 'Escape') { closeLightbox(); return; }
  if (e.key === 'ArrowLeft') { stepLightbox(-1); return; }
  if (e.key === 'ArrowRight') { stepLightbox(1); return; }
  if (e.key !== 'Tab') return;
  /* It says it is modal, so the keyboard stays inside it. */
  var stops = [byId('lb-close'), byId('lb-prev'), byId('lb-next')]
    .filter(function (b) { return !b.classList.contains('hidden'); });
  var at = stops.indexOf(document.activeElement);
  e.preventDefault();
  stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
});

/* Swipe between photographs. Deliberately crude: one axis, one threshold, and
   it defers to a vertical gesture so panning a zoomed image still works.
   Declared with the rest of the viewer's state so resetGallery can clear it. */
byId('lb-stage').addEventListener('touchstart', function (e) {
  if (e.touches.length !== 1) { touchStart = null; return; }   /* a pinch, leave it alone */
  touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });

byId('lb-stage').addEventListener('touchend', function (e) {
  if (!touchStart || !e.changedTouches.length) return;
  var dx = e.changedTouches[0].clientX - touchStart.x;
  var dy = e.changedTouches[0].clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) stepLightbox(dx < 0 ? 1 : -1);
}, { passive: true });

/* ---------- routing ---------- */
/* ---------------------------------------------------------------------------
 * Consent, and the Meta Pixel that depends on it.
 *
 * The pixel used to sit in <head> and fire while the page parsed, which set
 * _fbp before the visitor had been asked anything. Nothing Meta-related now
 * happens until someone has said yes: no script tag, no init, no event.
 *
 * The whole thing is one small module on purpose. Analytics that is scattered
 * is analytics nobody can audit, and this is the part of the site a visitor is
 * most entitled to have an accurate answer about.
 * ------------------------------------------------------------------------- */

var CONSENT_KEY = 'meraki.consent.v1';
var META_PIXEL_ID = '1110330678318896';

/* 'accepted' | 'declined' | null for not yet asked. Anything else in storage —
   an older value, something hand-edited — reads as unanswered, which errs
   towards asking again rather than towards tracking. */
function readConsent() {
  try {
    var v = localStorage.getItem(CONSENT_KEY);
    return v === 'accepted' || v === 'declined' ? v : null;
  } catch (e) { return null; }   /* private mode: treat as unanswered */
}

var consent = readConsent();

function saveConsent(value) {
  consent = value;
  try { localStorage.setItem(CONSENT_KEY, value); } catch (e) { /* private mode */ }
}

/* Loaded once per page life. Meta's own snippet is idempotent, but init is not,
   so the flag guards the init as much as the script tag. */
var pixelReady = false;

function initMetaPixel() {
  if (pixelReady || consent !== 'accepted') return false;
  try {
    /* Meta's loader, unchanged in what it does — only in when it runs. */
    /* eslint-disable */
    !function (f, b, e, v, n, t, s) {
      if (f.fbq) return; n = f.fbq = function () {
        n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
      };
      if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0';
      n.queue = []; t = b.createElement(e); t.async = !0;
      t.src = v; s = b.getElementsByTagName(e)[0];
      s.parentNode.insertBefore(t, s);
    }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
    /* eslint-enable */
    if (typeof window.fbq !== 'function') return false;
    /* Meta's script otherwise watches the history API and reports a PageView of
       its own when it is used. The router uses it to remember where a visitor
       was, which is not a visit, and reports every real one itself. */
    window.fbq.disablePushState = true;
    window.fbq('init', META_PIXEL_ID);
    pixelReady = true;
  } catch (e) {
    /* A blocked script, an ad blocker, a CSP — none of it is the page's
       problem. The site does not depend on Meta for anything. */
    pixelReady = false;
  }
  return pixelReady;
}

/* Every Meta event on the site goes through here. Returns whether it actually
   went, which is what the dedupe keys are set from — an event that never left
   should not be remembered as sent. */
function trackMetaEvent(name, params) {
  if (consent !== 'accepted' || !pixelReady) return false;
  try {
    if (typeof window.fbq !== 'function') return false;
    if (params) window.fbq('track', name, params);
    else window.fbq('track', name);
    return true;
  } catch (e) { return false; }
}

/* The route as Meta should see it. The same hash the router already trusts —
   there is no second interpretation of where the visitor is. */
function routeKey() {
  return currentRoute() || 'home';
}

/* What has already been reported for the navigation the visitor is on.
   route() runs more than once per URL by design — the catalogue landing calls
   it, an error calls it, a sent inquiry calls it — so these are keyed on the
   route rather than counted per call. Cleared by moving somewhere else, which
   is why leaving a piece and coming back reports it again: that is a second
   visit to it, not a re-render of the first. */
var lastPageViewKey = null;
var lastViewContentKey = null;

function reportViewContent(key) {
  if (key.indexOf('product/') !== 0) { lastViewContentKey = null; return; }
  if (lastViewContentKey === key) return;

  /* The catalogue may not have answered yet on a direct load. Reporting a
     piece we cannot name would be worse than reporting it a moment later, and
     the key stays unset so the next route() through here still sends it. */
  var p = findProductBySlug(state.slug);
  if (!p) return;

  var params = {
    content_type: 'product',
    content_name: p.name,
    /* The app's own reference where there is one, its id otherwise. Never
       invented, and never the slug. */
    content_ids: [p.sku || p.id]
  };
  if (typeof p.priceValue === 'number') {
    params.value = p.priceValue;
    params.currency = p.currency || 'USD';
  }
  if (trackMetaEvent('ViewContent', params)) lastViewContentKey = key;
}

/* One PageView per real navigation, plus ViewContent when that navigation is a
   piece. Nothing here fires for a lightbox, a modal, a resize or a re-render,
   because none of those change the hash. */
function reportRouteView() {
  if (consent !== 'accepted') return;
  if (!pixelReady && !initMetaPixel()) return;

  var key = routeKey();
  if (lastPageViewKey !== key && trackMetaEvent('PageView')) lastPageViewKey = key;
  reportViewContent(key);
}

/* Both pixels observe the same one navigation. reportRouteView is Meta's and
   stays exactly as it was, including its own consent and readiness checks; this
   wrapper is what route() calls so neither platform can end up with an observer
   of its own counting a different set of moves. */
function reportRoute() {
  var key = routeKey();
  reportRouteView();
  oaiReportRouteView(key);
}

/* ---------------------------------------------------------------------------
 * OpenAI Ads measurement.
 *
 * A shell. There is no Ads account yet, so there is no pixel id, and with no
 * pixel id nothing here loads, initialises, stores or sends anything at all —
 * every call below returns without touching the page. Setting the one constant
 * under this comment is the whole of turning it on.
 *
 * Deliberately its own small layer rather than a generic analytics abstraction
 * over both platforms. Meta and OpenAI disagree about event names, payload
 * shapes and money units, and a shared wrapper would have to encode both
 * dialects anyway — so Meta above is untouched and this sits beside it.
 * ------------------------------------------------------------------------- */

/* The account's pixel. Blank is off, and it was blank until the account
   existed; nothing below runs without it. */
var OPENAI_ADS_PIXEL_ID = 'L9eYq3LkDgb32AseysRHU6';

var OPENAI_ADS_SDK = 'https://bzrcdn.openai.com/sdk/oaiq.min.js';

/* The pixel's own debug mode, which echoes what it is about to send. Useful
   while checking a preview against OpenAI's event stream, and not something to
   leave running for customers — so it is on everywhere except the live domain
   rather than behind a setting nobody would remember to turn off.

   The live host is the one named in this page's canonical link. A preview
   deployment, a local server and anything else answer to a different name and
   get debug; production does not. */
function oaiDebug() {
  return !/(^|\.)merakibysaima\.com$/i.test(location.hostname);
}

function oaiConfigured() {
  return typeof OPENAI_ADS_PIXEL_ID === 'string' && OPENAI_ADS_PIXEL_ID !== '';
}

/* Has the SDK been asked for, and has it answered. Separate flags: a request
   that is still in flight must not be made twice, and a request that failed —
   an ad blocker, a CSP, an outage — must not be treated as ready. */
var oaiRequested = false;
var oaiReady = false;

/* The SDK is fetched only once the visitor has accepted, which is the same rule
   the Meta loader follows and the same promise the privacy page makes: nothing
   from an advertising platform is requested, and no advertising cookie can be
   set, before someone has said yes.
 *
 * Consent is then stated explicitly rather than left to the pixel's own
 * default, and stated before init, which is the order the contract asks for.
 * Nothing is queued ahead of that: oaiMeasure refuses while consent is anything
 * but accepted, so there is no event waiting to escape the moment init runs. */
function oaiBoot() {
  if (!oaiConfigured() || oaiRequested || consent !== 'accepted') return false;
  oaiRequested = true;
  try {
    var el = document.createElement('script');
    el.async = true;
    el.src = OPENAI_ADS_SDK;
    el.onload = function () {
      try {
        if (typeof window.oaiq !== 'function') return;
        /* Consent first, then init. Re-read rather than trusting the value this
           was called with: the script is fetched over a network and the visitor
           may have changed their mind while it was arriving. */
        window.oaiq('consent', consent === 'accepted');
        var init = { pixelId: OPENAI_ADS_PIXEL_ID };
        if (oaiDebug()) init.debug = true;
        window.oaiq('init', init);
        oaiReady = true;
        /* The SDK arrives over a network, which is always after the navigation
           that asked for it — the landing page, or the piece someone was
           reading when they accepted. Without this that first view is simply
           lost, because route() has already been and gone. The dedupe keys are
           still empty here, so it is reported once and the next route() through
           sees it as already sent. */
        oaiReportRouteView(routeKey());
      } catch (e) { oaiReady = false; }
    };
    el.onerror = function () { oaiReady = false; };
    document.head.appendChild(el);
  } catch (e) { oaiRequested = false; }
  return true;
}

/* Told on every change, not only on the first yes. Accepting brings the pixel
   in; declining afterwards says so to a pixel that is already here, and the
   gate in oaiMeasure refuses regardless of whether the SDK heard. */
function oaiSetConsent(accepted) {
  if (!oaiConfigured()) return;
  if (accepted) { oaiBoot(); }
  if (!oaiReady || typeof window.oaiq !== 'function') return;
  try { window.oaiq('consent', accepted === true); } catch (e) { /* nothing owed */ }
}

/* Every OpenAI event on the site goes through here, and it is the only place
   that talks to the pixel. Returns whether the event actually went, which is
   what the dedupe keys are set from — an event that never left should not be
   remembered as sent. */
function oaiMeasure(name, payload, options) {
  if (!oaiConfigured() || consent !== 'accepted' || !oaiReady) return false;
  try {
    if (typeof window.oaiq !== 'function') return false;
    if (options && options.event_id) window.oaiq('measure', name, payload, options);
    else window.oaiq('measure', name, payload);
    return true;
  } catch (e) { return false; }
}

/* Money as the contract wants it: whole minor units, never a display string.
   Rounding rather than truncating is what keeps 25.99 from arriving as 2598 —
   the product of a float and 100 lands just under the integer as often as on
   it. Currency is the piece's own, and every price the catalogue publishes is
   in USD, which has two minor digits. */
function toMinorUnits(value) {
  if (typeof value !== 'number' || !isFinite(value)) return null;
  return Math.round(value * 100);
}

/* One piece, as a contents entry.
 *
 * Identity is the app's own reference where there is one and the row's id
 * otherwise — the same rule Meta already follows here, and for the same reason:
 * a name is display copy that changes, and a slug is an address that a rename
 * can retire. An old address and the current one resolve to the same piece and
 * therefore to the same id.
 *
 * Price is included only when the piece actually has one. An item with no
 * amount is honest; an item with an amount of zero is wrong. */
function oaiContent(p, extra) {
  var item = {
    id: p.sku || p.id,
    name: p.name,
    content_type: 'product'
  };
  var minor = toMinorUnits(p.priceValue);
  if (minor !== null) {
    item.amount = minor;
    item.currency = p.currency || 'USD';
  }
  if (extra) Object.keys(extra).forEach(function (k) { item[k] = extra[k]; });
  return item;
}

/* A contents event carrying one piece, with the piece's own money repeated at
   the top level where the contract puts the event total. */
function oaiContentsEvent(name, p, extra, options) {
  var item = oaiContent(p, extra);
  var payload = { type: 'contents', contents: [item] };
  if (typeof item.amount === 'number') {
    payload.amount = item.amount;
    payload.currency = item.currency;
  }
  return oaiMeasure(name, payload, options);
}

/* What has already been reported for the navigation the visitor is on. Kept
   apart from Meta's keys rather than shared: the two pixels can become ready at
   different moments — one blocked, one not, or one accepted before the other
   had loaded — and a key set by an event that went nowhere would silently
   swallow the next real one. */
var lastOaiPageKey = null;
var lastOaiContentKey = null;

/* The route the visitor is on, as the pixel sees it. Deliberately the route and
   nothing else: a page event describes a page, and what piece is on it is the
   business of contents_viewed below. */
function oaiReportPageView(key) {
  if (lastOaiPageKey === key) return;
  var sent = oaiMeasure('page_viewed', {
    type: 'contents',
    contents: [{ id: key, name: oaiPageName(key), content_type: 'page' }]
  });
  if (sent) lastOaiPageKey = key;
}

function oaiPageName(key) {
  if (key === 'home') return 'Home';
  if (key === 'collection') return 'Collection';
  if (key === 'ready') return 'Ready Now';
  if (key === 'made-to-order') return 'Made to Order';
  if (key === 'sale') return 'Sale';
  if (key === 'inquiry') return 'Inquiry';
  if (key === 'privacy') return 'Privacy';
  if (key === 'story') return 'Our Story';
  if (key.indexOf('product/') === 0) return 'Product';
  if (key.indexOf('collection/') === 0) return 'Collection';
  if (key.indexOf('edit/') === 0) return 'Edit';
  return key;
}

function oaiReportContentsViewed(key) {
  if (key.indexOf('product/') !== 0) { lastOaiContentKey = null; return; }
  if (lastOaiContentKey === key) return;

  /* The catalogue may not have answered yet on a direct load. The key stays
     unset so the next route() through here still sends it. */
  var p = findProductBySlug(state.slug);
  if (!p) return;

  if (oaiContentsEvent('contents_viewed', p)) lastOaiContentKey = key;
}

/* Called from reportRouteView, which route() already calls exactly once per
   navigation. Nothing here listens to hashchange, history or the router on its
   own account: a second observer would be a second chance to miscount, and the
   one the site already has is the one that knows a re-render from a move. */
function oaiReportRouteView(key) {
  if (!oaiConfigured() || consent !== 'accepted') return;
  if (!oaiReady) { oaiBoot(); return; }
  oaiReportPageView(key);
  oaiReportContentsViewed(key);
}

/* ---------- the consent UI ---------- */

function showConsentBanner(show) {
  var el = byId('consent');
  if (!el) return;
  el.classList.toggle('hidden', !show);
  /* The banner sits over the foot of the screen, which on a phone is where a
     campaign's button is. The stylesheet lifts that button by this much. */
  document.body.style.setProperty('--consent-h', show ? el.offsetHeight + 'px' : '0px');
  renderBuyBar();
}

/* Meta's own switch, beside our refusal to send. Its script is still on the page
   after someone changes their mind, and events it raises by itself never pass
   through trackMetaEvent. */
function metaSetConsent(accepted) {
  if (!pixelReady || typeof window.fbq !== 'function') return;
  try { window.fbq('consent', accepted ? 'grant' : 'revoke'); } catch (e) { /* nothing owed */ }
}

function answerConsent(value) {
  saveConsent(value);
  showConsentBanner(false);
  applyConsent();
}

/* What an answer means, however it arrived: from this tab's banner, or from
   another tab's. */
function applyConsent() {
  if (consent === 'accepted') {
    /* Accepting on a product page owes them both events for where they already
       are, without making them navigate again to be counted. */
    metaSetConsent(true);
    initMetaPixel();
    oaiSetConsent(true);
    reportRoute();
  } else {
    /* Declining after accepting: the pixel is told, and oaiMeasure refuses from
       here whether or not it was ever listening. */
    metaSetConsent(false);
    oaiSetConsent(false);
  }
  /* Declining sends nothing and unsends nothing. Whatever a previous accept
     already dispatched has left; from here trackMetaEvent simply refuses. */
}

(function setupConsent() {
  var accept = byId('consent-accept');
  var decline = byId('consent-decline');
  var prefs = byId('cookie-prefs');
  if (accept) accept.addEventListener('click', function () { answerConsent('accepted'); });
  if (decline) decline.addEventListener('click', function () { answerConsent('declined'); });
  if (prefs) {
    prefs.addEventListener('click', function () {
      showConsentBanner(true);
      /* Asked for it, so put them in it — the first choice takes focus. */
      var first = byId('consent-decline');
      if (first) first.focus();
    });
  }
  /* Reading the banner should not require answering it first. */
  var link = byId('consent-privacy');
  if (link) link.addEventListener('click', function () { showConsentBanner(false); });

  if (consent === null) showConsentBanner(true);
  else if (consent === 'accepted') { initMetaPixel(); oaiBoot(); }
})();

var VIEWS = ['home', 'collection', 'product', 'inquiry', 'privacy', 'story'];

function show(view) {
  state.view = view;
  VIEWS.forEach(function (v) { byId('view-' + v).classList.toggle('hidden', v !== view); });
}

/* Where the visitor is, tidied: what a messaging app or an ad platform adds to
   the end of a link — a query, a stray slash — is not part of the address. */
function currentRoute() {
  return location.hash.replace(/^#\/?/, '').split('?')[0].replace(/\/+$/, '');
}

/* ---------------------------------------------------------------------------
 * Where a piece was opened from.
 *
 * The link at the top of a piece used to be a fixed address: whatever you were
 * looking at, it returned you to every piece. Opening something from a
 * collection and being put back at the top of the whole catalogue loses the
 * visitor's place, which is the one thing a back link exists to keep.
 *
 * history.back() alone will not do. A piece is opened from a message, a
 * bookmark or a search as often as from the site, and then the previous entry
 * belongs to somebody else — or does not exist. The context is therefore
 * explicit, with a deterministic answer when there is none.
 * ------------------------------------------------------------------------- */

/* Somewhere a back link may point. A piece is deliberately not on this list:
   following a related piece keeps the listing the visitor actually arrived
   from, rather than stacking one piece on top of another and asking them to
   press back three times to get out. */
function isListingRoute(hash) {
  return hash === '' || hash === 'collection' || hash === 'ready'
    || hash === 'made-to-order' || hash === 'sale'
    || hash.indexOf('collection/') === 0 || hash.indexOf('edit/') === 0;
}

/* The last listing this visit passed through. Null on a page opened cold. */
var lastListing = null;
/* Whether that listing is the page being left right now, which is what puts it
   directly underneath whatever is opened next. */
var leavingListing = false;
/* What a piece being replaced by a related one hands on to it. */
var carried = null;

/* Written into the history entry rather than into the address.
 *
 * A query parameter would be visible in every address anyone copies, and the
 * address someone shares should be the address they were looking at. An entry's
 * own state survives a reload and travels with back and forward, so stepping
 * back to a piece restores the place that piece was opened from rather than
 * the most recent one.
 *
 * The URL is passed through unchanged: this stores state beside the address, it
 * does not rewrite it. Nothing here fires a hashchange, so the router does not
 * re-run and nothing is reported twice. */
function stampHistory(patch) {
  try {
    var prev = (history.state && typeof history.state === 'object') ? history.state : {};
    var next = {};
    var changed = false;
    Object.keys(prev).forEach(function (k) { next[k] = prev[k]; });
    Object.keys(patch).forEach(function (k) {
      if (next[k] !== patch[k]) { next[k] = patch[k]; changed = true; }
    });
    if (changed) history.replaceState(next, '', location.href);
  } catch (e) { /* a browser that refuses state still routes perfectly well */ }
}

/* ---------------------------------------------------------------------------
 * Coming back to the same place.
 *
 * Every history entry is given a key, and the scroll position of each is kept
 * under it, so back and forward land where the visitor was and a fresh link
 * lands at the top. The browser would do this by itself for ordinary pages; it
 * cannot here, because it restores before the view it is restoring has been
 * drawn. Positions live in memory, and the latest is written into the entry
 * itself so that a reload finds it.
 * ------------------------------------------------------------------------- */
var scrollMemory = {};
var entryKey = null;
var owedScroll = null;

try { history.scrollRestoration = 'manual'; } catch (e) { /* the browser's own then */ }

function pageScroll() {
  return lightbox.open ? lightbox.scrollY : (window.scrollY || window.pageYOffset || 0);
}

function rememberScroll() { if (entryKey) scrollMemory[entryKey] = pageScroll(); }

function entryState() {
  return (history.state && typeof history.state === 'object') ? history.state : {};
}

/* Takes the entry the visitor has just arrived on. Returns the position it was
   left at, or null for one that is new. */
function adoptEntry() {
  var s = entryState();
  if (s.key) {
    entryKey = s.key;
    return typeof scrollMemory[s.key] === 'number' ? scrollMemory[s.key]
      : typeof s.y === 'number' ? s.y : 0;
  }
  entryKey = uuidv4();
  stampHistory({ key: entryKey });
  return null;
}

/* Back on a page whose pieces have not arrived there is nothing to scroll
   through yet, so the position is owed until there is. The settings count as
   much as the catalogue: the homepage and an edit are not their full height
   without them. */
function stillArriving() {
  return catalogue.status === 'loading' || homepageState === 'loading';
}

function landAt(y) {
  window.scrollTo(0, y);
  owedScroll = stillArriving() && y > 0 ? y : null;
}

function restoreScrollIfOwed() {
  if (owedScroll === null) return;
  window.scrollTo(0, owedScroll);
  if (!stillArriving()) owedScroll = null;
}

/* Unless the visitor has moved in the meantime, in which case where they are is
   where they want to be. Told from what they do rather than from the position:
   a page that is still filling moves by itself. */
['wheel', 'touchmove', 'pointerdown', 'keydown'].forEach(function (type) {
  window.addEventListener(type, function () { owedScroll = null; }, { passive: true });
});

/* Written once scrolling has settled rather than on the way out: a browser may
   discard a change made to an entry while its page is being torn down. */
var settle = null;
window.addEventListener('scroll', function () {
  if (settle) clearTimeout(settle);
  settle = setTimeout(function () {
    if (!lightbox.open && owedScroll === null) stampHistory({ y: pageScroll() });
  }, 400);
}, { passive: true });

function onProductRoute() { return currentRoute().indexOf('product/') === 0; }

/* Looking at pieces is one excursion from the listing, and it occupies exactly
   one history entry however many pieces are looked at.
 *
 * The first piece opened from a listing is pushed on top of it. Every piece
 * followed from there — a related piece, and a related piece of that — replaces
 * that same entry instead of pushing another. So the stack is always the
 * listing with a single piece above it, whatever the visitor does, and leaving
 * is one step back with nothing to count.
 *
 * Replacing loses the entry's stored state, so where the excursion began is
 * handed on in `carried` and stamped again on arrival.
 *
 * Not for a piece opened cold. There is no listing underneath it to collapse
 * back to, so following a related piece from a shared link pushes as any link
 * does and the browser's back button walks the pieces one by one. */
function collapseIntoExcursion(href) {
  if (!state.inExcursion || !onProductRoute()) return false;
  carried = { href: state.returnTo, over: true };
  location.replace(href);
  return true;
}

/* What this piece's back link should point at, in order of authority: what this
   history entry already decided, then what the piece it replaced handed on, then
   where the visitor came from, then nothing — and renderProduct falls back to
   the piece's own collection.
 *
 * `over` says the entry sits directly on top of that listing, which is the only
 * claim the back link needs: one step back and the visitor is where they were.
 * It is claimed only when it is known. A piece opened from a message has
 * somebody else's page underneath it, and stepping back from there would take
 * the visitor off the site. */
function resolveReturn() {
  var s = entryState();
  if (typeof s.over === 'boolean') return { href: s.from || null, over: s.over };
  if (carried) return carried;
  return { href: lastListing, over: leavingListing };
}

/* Leaving a piece by its own back link.
 *
 * A plain link would push a second copy of the listing, leaving the piece
 * underneath it — press back twice from the next piece and the piece the
 * visitor had already left comes back. Stepping back consumes the excursion
 * instead, and because the excursion is always exactly one entry this is always
 * exactly one step: no arithmetic, no counter, and nothing that grows with the
 * number of pieces looked at.
 *
 * Returns false when there is no excursion to leave — a piece opened from a
 * message or a bookmark — and the link then navigates as any link does. */
function leaveByBackLink() {
  if (!state.inExcursion) return false;
  /* One step, however many times it is pressed before the page has changed. */
  state.inExcursion = false;
  history.back();
  return true;
}

/* The router proper is applyRoute; route() is what everything calls, so that
   every path into a new view reports it exactly once.
 *
 * `again` is the visitor pressing a link to the page they are already on, which
 * means "from the top". Nothing in the address changes, so no entry is made. */
function route(again) {
  if (lightbox.open) closeLightbox(true);
  if (again !== true) again = false;

  var left = again ? entryState().y : adoptEntry();
  if (again) {
    stampHistory({ filter: null });
    /* From the thank-you to the looks chosen since. */
    if (state.bag.length) state.sent = false;
  }
  applyRoute();
  carried = null;
  leavingListing = isListingRoute(currentRoute());
  renderView();
  landAt(again || left === null ? 0 : left);
  reportRoute();
}

/* Moved to by the visitor rather than drawn for them on arrival: the reading
   position goes with them, or a keyboard is left on a link that no longer
   exists and a screen reader says nothing at all. */
function focusView() {
  /* The first heading that can be seen: a view can hold one that cannot, inside
     a part of it that is put away. */
  var target = Array.prototype.filter.call(byId('view-' + state.view).querySelectorAll('h1'),
    function (h) { return h.offsetParent; })[0] || byId('main');
  target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
}

function applyRoute() {
  var hash = currentRoute();

  /* Leaving the inquiry page retires the thank-you screen, so the next visit
     starts a fresh inquiry rather than showing the old confirmation forever —
     unless it has not been seen yet, because the inquiry finished sending after
     they had moved on. */
  if (hash === 'inquiry') { state.sentUnseen = false; sayUnsent(false); }
  else if (!state.sentUnseen) state.sent = false;

  if (hash.indexOf('product/') === 0) {
    state.slug = safeDecode(hash.slice(8));
    state.size = null; state.shot = 0;
    var back = resolveReturn();
    state.returnTo = back.href;
    state.inExcursion = back.over;
    stampHistory({ from: back.href || '', over: back.over });
    show('product');
    return;
  }

  /* Everything below is somewhere a piece can be returned to, so the last one
     is remembered as it is left. Recorded here rather than per link, so it
     holds however the visitor arrived — a menu, a card, the back button, or an
     address typed in. */
  if (isListingRoute(hash)) lastListing = '#/' + hash;

  /* Each listing is one of these and only one. */
  state.sale = hash === 'sale';
  /* A curated edit. Deliberately its own route rather than a collection with
     a different name: an edit may draw from several collections or from none,
     and pointing its link at a collection page would show the wrong pieces. */
  state.edit = hash.indexOf('edit/') === 0 ? safeDecode(hash.slice(5)) : null;
  /* A collection of its own. The slug is resolved against the live catalogue
     in renderListing(), which also handles one that no longer resolves. */
  state.collection = hash.indexOf('collection/') === 0 ? safeDecode(hash.slice(11)) : null;

  if (state.sale || state.edit || state.collection
      || hash === 'collection' || hash === 'ready' || hash === 'made-to-order') {
    /* The address says which filter to begin with; the entry remembers one the
       visitor chose since, so coming back from a piece does not undo it. */
    state.filter = entryState().filter
      || (hash === 'ready' ? 'ready' : hash === 'made-to-order' ? 'mto' : 'all');
    show('collection');
    return;
  }
  /* Reachable whatever the visitor decided, and whether or not they decided. */
  if (hash === 'privacy') { show('privacy'); return; }
  if (hash === 'inquiry') {
    byId('inq-form-wrap').classList.toggle('hidden', state.sent);
    byId('inq-thanks').classList.toggle('hidden', !state.sent);
    renderBag();
    show('inquiry');
    return;
  }

  /* Our Story has a page of its own now that the homepage band it used to
     scroll to has become the customer photographs. Same address as before, so
     the header link and any shared URL still land on the same words. */
  if (hash === 'story') { show('story'); return; }

  show('home');
}

/* ---------- sharing a piece ---------- */
var shareReset = null;

function sayShared() {
  byId('pdp-share-label').textContent = 'Link copied';
  clearTimeout(shareReset);
  shareReset = setTimeout(function () { byId('pdp-share-label').textContent = 'Share'; }, 2500);
}

/* For a browser that will not let a page write to the clipboard, which includes
   the ones built into some apps. Shown to be copied by hand as a last resort. */
function copyByHand(url) {
  var box = document.createElement('textarea');
  box.value = url;
  box.setAttribute('readonly', '');
  box.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(box);
  box.select();
  var done = false;
  try { done = document.execCommand('copy'); } catch (e) { /* asked for below */ }
  document.body.removeChild(box);
  byId('pdp-share').focus({ preventScroll: true });
  if (done) sayShared();
  else window.prompt('Copy this link', url);
}

function copyLink(url) {
  if (!navigator.clipboard || !navigator.clipboard.writeText) { copyByHand(url); return; }
  navigator.clipboard.writeText(url).then(sayShared, function () { copyByHand(url); });
}

/* The share sheet on a phone or tablet, where it is how people send things. A
   computer's own is slower than pasting, so there the link is simply copied.
   Closing the sheet is an answer, not a failure, and a second tap while it is
   opening is refused because the first one worked. */
function sharePiece(p) {
  var url = shareUrl(p);
  var touch = window.matchMedia && window.matchMedia('(pointer:coarse)').matches;
  if (!touch || !navigator.share) { copyLink(url); return; }
  navigator.share({ title: p.name, url: url }).catch(function (err) {
    if (!err || (err.name !== 'AbortError' && err.name !== 'InvalidStateError')) copyLink(url);
  });
}

/* ---------- events (delegated) ---------- */
document.addEventListener('click', function (e) {
  if (!e.target || !e.target.closest) return;

  if (e.target.closest('#skip')) {
    /* The router owns the hash, so this cannot be an ordinary #main link. */
    e.preventDefault();
    byId('main').focus();
    return;
  }

  /* The link out of a piece. It stays a real link — its address is correct, so
     a middle click, a modified click and a crawler all behave — and a plain
     click is intercepted only to walk back over the entries the visitor made
     rather than push another copy of the listing on top of them. Anything the
     walk cannot do falls through to the link itself. */
  var back = e.target.closest('#pdp-back');
  if (back) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (leaveByBackLink()) e.preventDefault();
    return;
  }

  /* A piece followed from inside an excursion replaces it rather than stacking
     on it. The link keeps its real address, so a middle or modified click still
     opens a new tab from the listing the visitor is really in. */
  var piece = e.target.closest('a[href^="#/product/"]');
  if (piece && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
    if (collapseIntoExcursion(piece.getAttribute('href'))) { e.preventDefault(); return; }
  }

  /* A link to the page already on screen changes no address, so the router would
     never hear about it — and pressing the logo from halfway down the homepage,
     or Ready Now after choosing another filter, would do nothing at all. */
  var here = e.target.closest('a[href^="#/"], [data-nav]');
  if (here && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
    var to = (here.dataset.nav || here.getAttribute('href')).replace(/^#\/?/, '');
    if (to === currentRoute()) { e.preventDefault(); route(true); return; }
  }

  var nav = e.target.closest('[data-nav]');
  if (nav) { location.hash = nav.dataset.nav; return; }

  if (e.target.closest('[data-retry]')) {
    loadCatalogue();
    if (homepageState === 'error') loadSettings();
    return;
  }

  /* A thumbnail chooses the photograph; it does not open the viewer.
     Doing both meant a visitor who only wanted to see another angle was put
     into a full-screen viewer they had to dismiss — a tap to look became two
     taps and a way back out. Choosing and magnifying are separate intentions,
     so they are separate gestures: the thumbnail sets the main image, and the
     main image is what opens the viewer. */
  /* Customer photographs open into the same viewer with their own set. The
     studio photographs are not appended, so next and previous stay inside the
     photographs customers actually sent. */
  var seen = e.target.closest('[data-seen]');
  if (seen) {
    openLightbox(currentCustomerShots(), Number(seen.dataset.seen), seen);
    return;
  }

  var shot = e.target.closest('[data-shot]');
  if (shot) {
    state.shot = Number(shot.dataset.shot);
    renderProduct();
    return;
  }

  /* Only the PDP gallery opens the viewer. A catalogue card is a link to a
     product and stays one — it is not caught here at all. */
  if (e.target.id === 'pdp-hero') {
    openLightbox(currentGalleryShots(), state.shot, byId('pdp-hero'));
    return;
  }

  var size = e.target.closest('[data-size]');
  if (size) { state.size = size.dataset.size; renderProduct(); return; }

  var filt = e.target.closest('[data-filter]');
  if (filt) {
    state.filter = filt.dataset.filter;
    stampHistory({ filter: state.filter });
    renderListing();
    return;
  }

  var rm = e.target.closest('[data-remove]');
  if (rm) {
    var gone = state.bag[Number(rm.dataset.remove)];
    syncBag();
    state.bag = state.bag.filter(function (b) { return !gone || b.id !== gone.id; });
    saveBag(); renderBag();
    /* The button that was pressed no longer exists. */
    byId('bag-label').focus();
    return;
  }

  if (e.target.closest('#pdp-share')) {
    var sharing = findProductBySlug(state.slug);
    if (sharing) sharePiece(sharing);
    return;
  }

  if (e.target.closest('#pdp-seen-jump')) {
    var seenTitle = byId('pdp-seen-title');
    byId('pdp-seen').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
    seenTitle.setAttribute('tabindex', '-1');
    seenTitle.focus({ preventScroll: true });
    return;
  }

  /* The bar's button is the page's button, until the piece is in the inquiry.
     Then it leads there — but not on the second half of a double tap. */
  var bar = e.target.closest('#buybar-add');
  if (bar && bar.dataset.state === 'added') {
    if (Date.now() - buybar.addedAt > 600) location.hash = '#/inquiry';
    return;
  }

  if (bar || e.target.closest('#pdp-add')) {
    var p = findProductBySlug(state.slug);
    syncBag();
    if (!p || state.bag.some(function (b) { return b.id === p.id; })) return;
    /* A size is required only when one was actually offered. */
    var offered = SHOW_SIZE_SELECTION && p.sizes.length > 0;
    if (offered && !state.size) return;
    state.bag.push({ id: p.id, size: offered ? state.size : null });   /* identity is the id, never the slug */
    /* After the push, so a click that was refused above — no piece, already in
       the bag, a size still to choose — reports nothing. One piece per add;
       the bag holds a piece once and the guard above is what enforces it. */
    oaiContentsEvent('items_added', p, { quantity: 1 });
    buybar.addedAt = Date.now();
    saveBag(); renderProduct(); renderBag();
    /* The button just pressed is now switched off, which would drop a keyboard
       back at the top of the page. */
    if (!bar) byId('pdp-go').focus({ preventScroll: true });
  }
});

var INQUIRIES_ENDPOINT = '/api/inquiries';

/* Meta's Lead event, reported once per inquiry that actually reached the
   atelier.

   Keyed on the submission id rather than a bare flag, because that id is what
   makes one *logical* inquiry one thing: it survives retries and a reload
   mid-retry, so a submission that lands after a dropped connection reports
   once, not twice.

   Everything here is wrapped: a blocked pixel, an ad blocker, a script that
   never loaded, or an fbq that throws must not cost the customer their
   thank-you screen. Analytics is the least important thing on this page. */
var leadReported = null;

function reportLead(id) {
  if (!id || leadReported === id) return;
  leadReported = id;
  /* The submission id, which the server deduplicates on and which survives a
     reload mid-retry, so it is already the durable name for this one inquiry.
     Namespaced because the identifier belongs to an inquiry, not to an event,
     and a later server-side event for the same inquiry must send this exact
     string to be recognised as the same conversion. */
  oaiMeasure('lead_created', { type: 'customer_action' },
    { event_id: 'meraki_lead_' + id });
  /* Consent is checked inside trackMetaEvent, so a declining customer's
     inquiry still completes in exactly the same way — it is simply not
     reported. The id is marked used either way: whether Meta heard about this
     inquiry is not a reason to consider reporting it again. */
  trackMetaEvent('Lead');
}

/* The inquiry failed while its sender was reading something else, where the
   form's own message cannot be seen. Everything they typed is still there. */
function sayUnsent(on) {
  byId('inq-unsent').innerHTML = on
    ? 'Your inquiry wasn’t sent. <a href="#/inquiry">Go back and try again</a>' : '';
}

function unavailableMessage(id) {
  var p = blank(id) ? null : findProduct(id);
  return (p ? p.name + ' is' : 'One of these pieces is')
    + ' no longer available. Please remove it and try again.';
}

function renderSentLooks(ids) {
  var names = ids.map(function (id) { var p = findProduct(id); return p ? p.name : ''; }).filter(Boolean);
  var el = byId('inq-sent-looks');
  el.textContent = names.length ? 'You asked about: ' + names.join(', ') + '.' : '';
  el.classList.toggle('hidden', !names.length);
}

/* The bag is cleared and the thank-you shown only after the server has
   confirmed. A failure leaves everything exactly as the customer left it —
   their looks, their typed answers — so retrying costs them nothing. */
byId('inquiry-form').addEventListener('submit', function (e) {
  e.preventDefault();
  var form = e.target;

  if (submitting || !state.bag.length) return;

  var invalid = validateInquiryForm(form);
  if (invalid) { focusField(invalid); return; }

  submitting = true;
  setSubmitting(true);

  var payload = inquiryPayload(form);

  /* A connection that has gone quiet rather than failed would otherwise leave
     "Sending…" up for good. Long enough for the endpoint's own limits, and safe
     to give up on: the retry carries the same id. */
  var controller = window.AbortController ? new AbortController() : null;
  var giveUp = setTimeout(function () { if (controller) controller.abort(); }, 25000);

  fetch(INQUIRIES_ENDPOINT, {
    method: 'POST',
    signal: controller ? controller.signal : undefined,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload)
  })
    .then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        return { status: res.status, ok: res.ok, data: data };
      });
    })
    .then(function (r) {
      if (!r.ok || !r.data || r.data.ok !== true) throw r;

      /* Confirmed saved. A duplicate means the first answer never reached this
         browser, so nothing has been reported for this inquiry yet and it still
         counts once. The id comes from the payload rather than the global,
         which is retired just below. */
      reportLead(payload.client_submission_id);

      /* Committed. Only now is anything thrown away — and the submission id is
         retired so the next inquiry starts a new one. */
      retireSubmissionId();
      state.sent = true;
      /* What was sent, and only that. The visitor may have gone on browsing
         while it was on its way and added something else. */
      var sentIds = payload.items.map(function (i) { return i.product_id; });
      renderSentLooks(sentIds);
      syncBag();
      state.bag = state.bag.filter(function (b) {
        var p = findBagProduct(b.id);
        return sentIds.indexOf(p ? p.id : b.id) === -1;
      });
      saveBag();
      form.reset();
      clearFieldErrors();
      renderBag();
      if (state.view === 'inquiry') {
        applyRoute();
        renderTitle();
        landAt(0);
        focusView();
      } else {
        /* Not pulled away from whatever they are reading. The thank-you is
           there when they next open the inquiry. */
        state.sentUnseen = true;
        if (state.view === 'product') renderProduct();
      }
    })
    .catch(function (r) {
      /* The bag survives, the form keeps its values, and the same submission id
         is reused on the next attempt. */
      var code = r && r.data && r.data.error;
      showFormError(
        code === 'invalid_phone' ? 'Enter a valid 10-digit U.S. phone number.'
        : code === 'invalid_email' ? 'This email address doesn\'t look right.'
        : code === 'name_required' ? 'Please tell us your name.'
        : (code === 'state_required' || code === 'invalid_state') ? 'Please choose your state.'
        : (code === 'preferred_size_required' || code === 'invalid_preferred_size') ? 'Please choose a preferred size.'
        : code === 'product_unavailable' ? unavailableMessage(r.data.product_id)
        /* A saved entry too old to name its piece by anything the shop knows. */
        : code === 'invalid_product_id' ? unavailableMessage(null)
        : code === 'too_many_items' ? 'Please send up to 25 looks at a time.'
        : code === 'too_many_requests' ? 'That was a lot of tries at once. Please wait a moment and send again.'
        : 'We couldn\'t send your inquiry just now. Please try again in a moment.');
      sayUnsent(state.view !== 'inquiry');
      if (code === 'invalid_phone') { setFieldError('phone', 'Enter a valid 10-digit U.S. phone number.'); focusField('phone'); }
      if (code === 'invalid_email') { setFieldError('email', 'This email address doesn\'t look right.'); focusField('email'); }
      if (code === 'state_required' || code === 'invalid_state') { setFieldError('state', 'Please choose your state.'); focusField('state'); }
      if (code === 'preferred_size_required' || code === 'invalid_preferred_size') { setFieldError('preferred_size', 'Please choose a preferred size.'); focusField('preferred_size'); }
    })
    .then(function () {
      clearTimeout(giveUp);
      submitting = false;
      setSubmitting(false);
    });
});

/* Validate on the way out of a field rather than on every keystroke: nobody
   wants to be told their phone number is wrong while they are still typing it. */
/* A select answers on change rather than on blur — the error should clear the
   moment a choice is made, not when focus happens to leave. */
['state', 'preferred_size'].forEach(function (name) {
  var el = $('#inquiry-form [name="' + name + '"]');
  if (el) el.addEventListener('change', function () { if (!blank(el.value)) setFieldError(name, ''); });
});

['name', 'phone', 'email'].forEach(function (name) {
  var input = $('#inquiry-form [name="' + name + '"]');
  if (!input) return;
  /* An error goes the moment it is put right, not when the field is left. Leaving
     it is usually the press on the send button, and a message vanishing above
     that button moves it out from under the press: nothing is sent and nothing
     says why. */
  input.addEventListener('input', function () {
    if (input.getAttribute('aria-invalid') !== 'true') return;
    var v = input.value;
    var fine = name === 'phone' ? !!normalizeUsPhone(v)
      : name === 'email' ? blank(v) || EMAIL_RE.test(v.trim().toLowerCase())
      : !blank(v);
    if (fine) setFieldError(name, '');
  });
  input.addEventListener('blur', function () {
    if (blank(input.value)) return;
    if (name === 'phone' && !normalizeUsPhone(input.value)) {
      setFieldError('phone', 'Enter a valid 10-digit U.S. phone number.');
    } else if (name === 'email' && !EMAIL_RE.test(input.value.trim().toLowerCase())) {
      setFieldError('email', 'This email address doesn\'t look right.');
    } else {
      setFieldError(name, '');
    }
  });
});

/* Fetch the published catalogue and hand every product through the same
   mapProduct() the fixtures went through. There is deliberately no embedded
   fallback catalogue: if this fails the storefront says so, rather than
   quietly serving a copy of the products baked in at deploy time. */
function loadCatalogue() {
  setCatalogueState('loading');

  return fetch(PRODUCTS_ENDPOINT, { headers: { Accept: 'application/json' } })
    .then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    })
    .then(function (payload) {
      var mapped = mapProducts(payload && payload.products);
      PRODUCTS.length = 0;
      PRODUCTS.push.apply(PRODUCTS, mapped);
      return 'ready';
    }, function () {
      PRODUCTS.length = 0;
      return 'error';
    })
    /* Drawn after the outcome is settled, so a fault in drawing one piece is
       never mistaken for the catalogue having failed to arrive. */
    .then(setCatalogueState);
}

/* ---------- website settings ---------- */

/* Fill an element with text, or hide it. Every settings-driven line on the page
   goes through here, so "Saima has not filled this in" always renders the same
   way: the line is absent, never an empty label, a dangling separator or a
   placeholder standing in for a real answer. The prefix is the punctuation that
   only makes sense once there is something to punctuate. */
function setSettingLine(id, value, prefix) {
  var el = byId(id);
  if (!el) return null;
  var empty = blank(value);
  el.textContent = empty ? '' : (prefix || '') + String(value).trim();
  el.classList.toggle('hidden', empty);
  return empty ? null : el;
}

/* The app stores WhatsApp as international digits and renders it as "+digits".
   wa.me wants the digits alone, so anything a human may have typed around them
   — plus, spaces, brackets, dashes — is stripped here rather than assumed
   absent. No digits means no link: a bare https://wa.me/ is a broken promise,
   not a contact detail. */
function whatsappHref(value) {
  var digits = blank(value) ? '' : String(value).replace(/\D+/g, '');
  return digits ? 'https://wa.me/' + digits : null;
}

/* Saved as a full profile URL by the app, but a bare handle or a scheme-less
   host would both otherwise resolve as a relative path on this site. */
function externalHref(value) {
  if (blank(value)) return null;
  var url = String(value).trim();
  return /^https?:\/\//i.test(url) ? url : 'https://' + url.replace(/^\/+/, '');
}

function setContactLink(id, href, label) {
  var el = byId(id);
  if (!el) return false;
  if (!href) {
    el.classList.add('hidden');
    el.removeAttribute('href');
    return false;
  }
  el.href = href;
  if (label) el.textContent = label;
  el.classList.remove('hidden');
  return true;
}

/* Everything Saima maintains in the app, written onto the page in one place.
   Called once at load with blank settings and again when the fetch resolves,
   so it has to be idempotent in both directions — each branch sets *and*
   clears, and none of them leaves a stale value behind on failure. */
function applySettings() {
  var s = SETTINGS;

  /* Reads "…cut, embroidered and shipped in 4–6 weeks", or just "…and shipped"
     when no lead time is published. */
  setSettingLine('step-lead-time', s.made_to_order_lead_time, ' in ');
  setSettingLine('footer-lead-time', s.made_to_order_lead_time, ' · ');
  setSettingLine('footer-size-note', sizeServiceNote());
  setSettingLine('footer-location', s.location);
  setSettingLine('pdp-size-note', sizeServiceNote());
  setSettingLine('inq-response-note', s.inquiry_response_note);
  byId('inq-default-note').classList.toggle('hidden', !blank(s.inquiry_response_note));
  setContactLink('legal-email-link', blank(s.contact_email) ? null : 'mailto:' + s.contact_email, s.contact_email);
  byId('legal-email').classList.toggle('hidden', blank(s.contact_email));

  var contacts = [
    setContactLink('contact-whatsapp', whatsappHref(s.whatsapp), 'WhatsApp'),
    setContactLink('contact-email', blank(s.contact_email) ? null : 'mailto:' + s.contact_email, s.contact_email),
    setContactLink('contact-instagram', externalHref(s.instagram_url), 'Instagram')
  ].filter(Boolean).length;

  /* A "Contact" heading with nothing under it reads as a broken page rather
     than an unfilled setting, so the column goes with its last link. */
  var col = byId('footer-contact');
  if (col) col.classList.toggle('hidden', contacts === 0);
}

/* Settings are not load-bearing: the catalogue is the storefront, and a
   settings outage must cost a few optional lines rather than the shop. So the
   failure path is blank settings, not an error state, and the promise always
   resolves. */
function loadSettings() {
  return fetch(SETTINGS_ENDPOINT, { headers: { Accept: 'application/json' } })
    .then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    })
    .then(function (payload) {
      var incoming = (payload && payload.settings) || {};
      var next = blankSettings();
      Object.keys(next).forEach(function (k) {
        next[k] = blank(incoming[k]) ? null : String(incoming[k]).trim();
      });
      SETTINGS = next;

      /* null until the app has merchandised the homepage — the endpoint says so
         explicitly rather than sending an object of defaults, so an untouched
         installation cannot accidentally look configured. */
      HOMEPAGE = (payload && payload.homepage) || null;
      CURATED_EDITS = (payload && Array.isArray(payload.curated_edits))
        ? payload.curated_edits : [];
      homepageState = 'ready';
    })
    .catch(function (err) {
      SETTINGS = blankSettings();
      /* An outage must not rearrange the homepage either — and the default
         hero is the established answer when the question cannot be asked, so
         the film loads now rather than never. */
      HOMEPAGE = null;
      CURATED_EDITS = [];
      homepageState = 'error';
      if (window.console && console.warn) console.warn('Site settings unavailable:', err);
    })
    .then(function () {
      applySettings();
      dataChanged();
    });
}

/* Nobody should have to redeploy the site in January. */
function renderCopyrightYear() {
  var el = byId('copyright-year');
  if (el) el.textContent = String(new Date().getFullYear());
}

/* A candidate chosen from srcset that fails to load does NOT make the browser
   fall back to src — the element just goes broken. So a failure steps down:
   from the optimizer to the app's own renditions, and from any srcset at all to
   the master, which every image here has in src.
 *
 * One refusal from the optimizer is taken as an answer for the rest of the
 * visit, so a page of photographs does not each find out separately.
 *
 * Nothing is swallowed: if the master fails too the image stays visibly broken,
 * which is a real failure worth seeing. Error events do not bubble, so this
 * listens in the capture phase. */
document.addEventListener('error', function (e) {
  var img = e.target;
  if (!img || img.tagName !== 'IMG') return;
  var srcset = img.getAttribute('srcset');
  if (!srcset) return;

  /* Three ways an error can arrive for a load nobody is waiting for any more,
     and acting on any of them would damage whatever is on screen now.

     Detached: the element belonged to a grid that has since been rebuilt. */
  if (!img.isConnected) return;
  /* Already showing a photograph: the failure was for an earlier load that has
     since been superseded, and this element is fine. */
  if (img.complete && img.naturalWidth > 0) return;
  /* The shared PDP photograph, carrying a different product than the one this
     event was fired for. */
  if (img.dataset.render && img.dataset.render !== String(pdpRender)) return;

  if (window.console && console.warn) {
    console.warn('Image candidate failed; stepping down:', img.currentSrc || img.src);
  }
  if (srcset.indexOf('/_vercel/image') === 0) IMAGE_OPTIMIZER = false;

  /* Read by the rails' own listener, which runs after this one. */
  if (img.dataset.watched) img.dataset.retrying = '1';
  var renditions = img.dataset.renditions;
  if (renditions) {
    delete img.dataset.renditions;
    img.setAttribute('srcset', renditions);
    return;
  }
  img.removeAttribute('srcset');
  img.removeAttribute('sizes');
  /* Reassigning src is what restarts the load now that the candidate list is
     gone; without it the element keeps its failed state. */
  var src = img.getAttribute('src');
  if (src) img.src = src;
}, true);

/* The Roselle film.
 *
 * It autoplays from the markup so it starts as early as possible; the only
 * thing needed here is to stop it for a visitor who has asked for less motion.
 * Pausing leaves the frame it reached on screen — or the poster, if it had not
 * started — which is a still image rather than a blank rectangle, and the
 * caption and its link keep working either way. No player is built.
 *
 * The preference is watched rather than read once, so turning it on in the OS
 * takes effect without a reload. */
function setupHeroFilm() {
  var video = byId('hero-video');
  if (!video) return;

  var query = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  var apply = function () {
    if (query && query.matches) {
      video.autoplay = false;
      video.removeAttribute('autoplay');
      video.loop = false;
      if (!video.paused) video.pause();
    } else {
      video.loop = true;
      /* Autoplay can be refused — a data saver, a battery mode, a browser
         policy. Nothing is done about it on purpose: the poster stays, which
         is exactly the fallback wanted. */
      var attempt = video.play();
      if (attempt && attempt.catch) attempt.catch(function () {});
    }
  };

  apply();
  if (query) {
    if (query.addEventListener) query.addEventListener('change', apply);
    else if (query.addListener) query.addListener(apply);
  }

  /* A tap on the film plays or pauses it where it stands. The film is no longer
     inside a link, so this is the only thing a tap can do — it cannot route.
     Nothing here asks for fullscreen and nothing builds a player: the browser's
     own inline playback is left to do its job. */
  var startedAt = 0;
  video.addEventListener('play', function () { startedAt = Date.now(); });

  video.addEventListener('click', function () {
    if (video.paused) {
      var attempt = video.play();
      if (attempt && attempt.catch) attempt.catch(function () {});
      return;
    }
    /* When a phone refuses autoplay it draws its own play affordance, and the
       tap that dismisses it both starts playback and reaches this handler.
       Pausing then would undo the very tap that started the film, so a click
       arriving on the heels of playback is left alone. */
    if (Date.now() - startedAt > 400) video.pause();
  });
}

/* The Collections menus, desktop and compact.

   Hover opens the desktop one where a pointer can hover, but it is never the
   only way in: the control is a real button, it toggles on click and on Enter
   or Space for free, Escape closes it and returns focus, and tabbing out of it
   closes it behind you. */
function setupCollectionMenus() {
  var menus = [
    { btn: byId('collections-toggle'), panel: byId('collections-list'),
      wrap: byId('collections-menu'), hover: true },
    { btn: byId('mob-collections-toggle'), panel: byId('mob-collections-list'),
      wrap: null, hover: false }
  ].filter(function (m) { return m.btn && m.panel; });

  if (!menus.length) return;

  function setOpen(m, open) {
    m.panel.classList.toggle('hidden', !open);
    m.btn.setAttribute('aria-expanded', String(open));
  }
  function closeAll() {
    menus.forEach(function (m) { m.pinned = false; setOpen(m, false); });
  }
  function isOpen(m) { return m.btn.getAttribute('aria-expanded') === 'true'; }

  var canHover = !!(window.matchMedia && window.matchMedia('(hover:hover)').matches);

  menus.forEach(function (m) {
    setOpen(m, false);
    /* Hover opens the menu, but a click pins it: without that, hovering would
       open it and the click that followed would read as "already open" and
       shut it again — the control would feel broken to the one gesture most
       people reach for. Pinned, it stays put until it is dismissed. */
    m.pinned = false;

    m.btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var next = !m.pinned;
      closeAll();
      m.pinned = next;
      setOpen(m, next);
    });

    if (m.hover && m.wrap && canHover) {
      m.wrap.addEventListener('mouseenter', function () { if (!m.pinned) setOpen(m, true); });
      m.wrap.addEventListener('mouseleave', function () { if (!m.pinned) setOpen(m, false); });
    }

    var region = m.wrap || m.panel;
    region.addEventListener('focusout', function (e) {
      var to = e.relatedTarget;
      if (to && (region.contains(to) || to === m.btn)) return;
      m.pinned = false;
      setOpen(m, false);
    });
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' && e.keyCode !== 27) return;
    var open = menus.filter(isOpen)[0];
    if (open) { closeAll(); open.btn.focus(); }
  });

  /* Anywhere else on the page closes it, and so does going somewhere. */
  document.addEventListener('click', function (e) {
    if (menus.some(function (m) { return m.btn.contains(e.target); })) return;
    closeAll();
  });
  window.addEventListener('hashchange', closeAll);
  /* The compact panel belongs to the compact header; turning a tablet must not
     leave it lying across the wide one. */
  if (window.matchMedia) {
    var wide = window.matchMedia('(min-width:1200px)');
    if (wide.addEventListener) wide.addEventListener('change', closeAll);
    else if (wide.addListener) wide.addListener(closeAll);
  }
}

setupCollectionMenus();

/* Another tab changed something both of them hold. */
window.addEventListener('storage', function (e) {
  if (e.key === BAG_KEY) {
    syncBag();
    renderBag();
    if (state.view === 'product') renderProduct();
  }
  if (e.key === CONSENT_KEY) {
    consent = readConsent();
    if (consent === null) return;
    showConsentBanner(false);
    applyConsent();
  }
});

window.addEventListener('hashchange', function () {
  rememberScroll();
  route();
  focusView();
});
renderCopyrightYear();
applySettings();   /* blank until the fetch lands: hides every line it cannot fill */
loadBag();
renderNav();
route();
loadCatalogue();
loadSettings();
