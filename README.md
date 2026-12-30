# Meraki by Saima: website

The public storefront at [merakibysaima.com](https://www.merakibysaima.com). Plain HTML, CSS and
JavaScript on Vercel, with three small server functions. There is no build step, no framework and
no npm dependency.

Products, prices, sales, photographs, collections and the homepage are all managed in the
**Admin App**, a separate repository. Nothing about the catalogue is edited here.

The rules for working on this code are in [CLAUDE.md](CLAUDE.md) (the same text is in
[AGENTS.md](AGENTS.md)). Which account to use for which service is in [ACCOUNTS.md](ACCOUNTS.md).

## Files

| File | What it does |
|---|---|
| `index.html` | Every view of the site. JavaScript shows one at a time. |
| `404.html` | What a visitor sees at an address that does not exist. No script. |
| `styles.css` | All styling. Palette and spacing variables are at the top, under `:root`. |
| `script.js` | Routing, rendering, the inquiry bag and form, cookie consent and both ad pixels. |
| `api/products.js` | `GET /api/products`: the published catalogue, with sale prices already worked out. Also answers `/product/<slug>`. |
| `api/site-settings.js` | `GET /api/site-settings`: contact details, homepage content and curated edits. |
| `api/inquiries.js` | `POST /api/inquiries`: saves a customer's inquiry. The only thing the site writes. |
| `lib/sales.js` | Decides which sale applies to a piece and what it costs. |
| `lib/share-page.js` | The small page behind `/product/<slug>`, which gives a shared link its own preview. |
| `lib/alert.js` | Emails the shop that an inquiry came in, without the customer's details. |
| `lib/batch.js` | Splits large reads into groups so the catalogue can grow. |
| `lib/reuse.js` | Lets requests that arrive together share one read. |
| `sql/` | The inquiry tables, run by hand in Supabase. See [sql/README.md](sql/README.md). |
| `img/` | The logo, icons and editorial photographs that belong to the site itself. |
| `img/og.jpg` | The picture a shared link to the site shows: the logo beside a photograph. Made by `tools/optimize-images.py`. |
| `img/source/` | Originals of those photographs. Not published. |
| `tools/optimize-images.py` | Rebuilds `img/` from `img/source/`. Not used for product photographs. |
| `test/` | The checks run on every pull request. See [test/README.md](test/README.md). |
| `vercel.json` | Image resizing, the `/product/<slug>` address, cache and security headers. |
| `.vercelignore` | What is kept out of the published site: documents, SQL, tests, tools and originals. |

## How a page gets its content

1. The browser asks `/api/products` and `/api/site-settings`.
2. Those functions read Supabase with a key that exists only on the server, and return a fixed list
   of public fields.
3. Vercel keeps each answer for five minutes, so a change in the App shows on the site within about
   five minutes on a busy day. After a quiet spell the first visitor may see the previous copy
   once, up to about an hour old. Prices never outlast midnight in New York, when sales start and
   end.

The browser never talks to the Supabase database.

## Sharing a piece

Every page of the site lives behind a `#`, which WhatsApp and Instagram never see, so those links all
preview as the homepage. The **Share** button on a piece gives out `/product/<slug>` instead. A
messaging app reads that piece's photograph, name and price there; a person who opens it goes straight
to the piece. Older `#` links keep working, with the general preview.

A message already sent keeps the price it had when it was sent.

## Photographs

The App uploads each photograph once, at full quality. The site asks Vercel for a copy at the size
the visitor's screen needs (WebP, quality 85) and Vercel keeps that copy for a year. Supabase
therefore sends each photograph about once per size, rather than once per visitor. The originals
are never changed.

If Vercel declines to resize, for instance because a monthly allowance is used up, the page falls
back to the App's own files. Customers see the same photographs; the pages are heavier.

The widths and the quality are written in both `script.js` (`IMAGE_WIDTHS`, `IMAGE_QUALITY`) and
`vercel.json` (`images`). They must match, or Vercel refuses the request.

## Preview locally

```
python3 -m http.server 8000
```

This serves the pages but not the functions, so the catalogue shows its error message. To run
everything, use `vercel dev` with the environment variables below, or open the preview address
Vercel makes for each pull request.

## Deploying

Vercel deploys `main` to production and gives every other branch a preview address. Work happens on
a branch, through a pull request, where the checks in [test/](test/README.md) run by themselves.

Three environment variables are set in the Vercel project, and none may ever appear in this
repository or in browser code:

| Variable | What it is |
|---|---|
| `SUPABASE_URL` | The address of the Supabase project |
| `SUPABASE_SERVICE_KEY` | The server-side key |
| `RESEND_API_KEY` | Production only. Can only send email, and only from `mail.merakibysaima.com`. Without it the site works and no alert is sent. |

The primary domain is `www.merakibysaima.com`; the bare domain redirects to it. The canonical link,
Open Graph tags and structured data in `index.html`, `SHARE_ORIGIN` in `script.js`, `SITE` in
`lib/share-page.js`, plus `robots.txt` and `sitemap.xml`, all use the
`www` form. If the primary domain changes, those change with it.

## Things with a date on them

- The fallback film on the homepage uses a signed address that **expires on 2027-08-15**. It is
  shown only when no campaign is set.
