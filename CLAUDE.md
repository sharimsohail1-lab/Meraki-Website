# CLAUDE.md — Meraki by Saima (public Website)

This is the **public storefront repository** for Meraki by Saima (Pakistani womenswear; prices
in USD; US customers). It is plain static HTML/CSS/JS on Vercel, with no build step and no
shipped npm dependencies.

The **Admin App is a separate repository and project** (`sharimsohail1-lab/meraki-by-sam`),
and it shares this site's Supabase project. The App owns the catalogue, homepage configuration
and sales. This repository reads that data. Its only write is customer inquiries.

## Instruction precedence
This file is the primary instruction source for agents and developers working here.
`README.md` is the plain-language overview and `sql/README.md` covers the inquiry tables. When
either conflicts with this file or with the current code, this file and the code win. Update them,
and this file, in the same PR as the change that makes them wrong. `CLAUDE.md` and `AGENTS.md` are
the same document under two names: edit both.

## Hard rules
- **Never modify the Admin/App repository from this project.** If a Website change needs an
  App change, stop and report exactly what the App must provide: the columns, the JSON shape,
  the semantics, and the migration. The owner coordinates App changes.
- **Exactly three Vercel functions:** `api/inquiries.js`, `api/products.js`,
  `api/site-settings.js`. Every file in `api/` becomes a function, so shared server code goes
  in `lib/`. If a task seems to need a fourth function, stop and report instead of adding one.
- **The Supabase boundary is server-side only.** The browser never calls Supabase.
  `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` and `RESEND_API_KEY` exist only as Vercel environment variables, read
  by server code. No key ever goes into HTML or browser JS. Never weaken RLS.
- **Don't write App-owned data.** That covers `website_settings`/`homepage_config`, products
  and sales. The only write is `POST /api/inquiries` → RPC `create_website_inquiry`.
- **API responses are explicit allowlist projections.** Select named columns and project
  named fields. Never spread a DB row.
- **No tracking before consent.** localStorage holds only the inquiry bag, the submission id
  and the consent choice. No cookies are set before consent. (`history.state` additionally holds
  a listing's filter and scroll position; it is not storage and never leaves the tab.)
- **Invent nothing.** No testimonials, customer names, prices, pixel/account IDs or
  credentials. Never redraw, regenerate or approximate the feather; it is supplied artwork.
  `img/meraki-feather.webp` is the original and stays as it is. `img/meraki-feather-600.webp` is that
  file resized to 600 px and nothing else, and is the one the site loads.
- **Tests never send real events.** Stub `fbq` and `bzrcdn.openai.com` and use stub pixel
  IDs. Only the deployed site uses the real IDs.
- **No Conversions API, enhanced matching, hashed PII or product feeds** unless the owner
  explicitly asks for them.

## Architecture: where things are decided
- **`lib/sales.js`** is the only sale resolver, shared by the products and inquiries
  endpoints.
  - Winner selection: scope (products > collections > sitewide), then priority descending,
    then lower sale price, then sale id.
  - Percentages and prices round down.
  - Dates are New York calendar days (America/New_York), inclusive at both ends, with the
    `-infinity`/`infinity` sentinels. A date that can't be read means the sale is not live.
  - The public output never includes a sale's internal name. The browser receives finished
    numbers and resolves nothing.
  - `readSaleData` reads the enabled sales first, then only the live ones' membership rows.
  - `pricedCacheControl()` is the cache policy for anything priced: 5 minutes fresh, up to an
    hour stale, and never past midnight in New York.
- **`lib/batch.js`** splits `in.(…)` reads into groups of 80 ids. Any new read keyed by product
  id goes through it; one long URL or PostgREST's 1,000-row cap would otherwise break a larger
  catalogue.
- **`lib/reuse.js`** lets requests within 5 seconds share one read of the shop, so made-up
  addresses the CDN has never seen cost one read, not one each. It never keeps a failure or an
  answer from before midnight in New York.
- **`api/products.js`** returns published (`website_status='published'`), non-archived
  products in visible collections.
  - `images` is split from `customer_photos` (`image_role='customer_photo'`).
  - Each product carries its resolved `pricing`.
- **`api/site-settings.js`** returns the `website_settings` singleton plus `homepage_config`
  and the curated edits.
- **`api/inquiries.js`** re-reads every product server-side; client-supplied prices are never
  trusted.
  - `price_snapshot` is the effective (sale) price.
  - Sale snapshot columns record the regular price, the discount and the sale id/name.
  - It is rate-limited per connection (an IPv6 /64 counts as one), and per instance only. It
    takes `application/json` only, so another site's page cannot post to it.
  - A new inquiry is announced by `lib/alert.js`, through Resend, to `hello@merakibysaima.com`. Only
    after the save, only in production, never for a duplicate, and a failed email never fails the
    inquiry. The email carries no customer details: keep it that way.
  - A 409 `product_unavailable` names the `product_id`, so the form can say which piece to remove.
- **`script.js`** holds everything client-side: the hash router, rendering, the bag, consent
  and both pixels.
  - Style is ES5: `var` and `function`, no arrow functions or `const`, and explanatory block
    comments. Match it.
  - Mobile/desktop split is `max-width:899px`, in both JS and CSS. The header navigation is the
    exception: it is a strip under the logo up to 1199px and sits beside it from 1200px, because
    the names do not fit between those widths.
  - **Rendering is per view.** `renderView()` draws only the view being looked at; `renderHome()`
    and `renderNav()` run when the data changes, through `dataChanged()`. Don't bring back a
    "render everything" call: hidden views download their photographs.
  - **Scroll and filter live in `history.state`.** Each entry has a key (`adoptEntry`), its
    position is restored by `landAt` / `restoreScrollIfOwed`, and `scrollRestoration` is
    `manual`. Anything new kept there goes through `stampHistory`, which merges.
  - **The submission id** is stored as `uuid|fingerprint`. An identical retry reuses it, and an
    edited form gets a new one, because the database keeps the first version it saw of an id.
  - **The sticky buy bar** (`renderBuyBar`, below 700px, where the piece page stacks) mirrors
    `#pdp-add` and shows once that button is off screen. It never shares the screen with the
    cookie banner. Any state the main button gains, the bar has to be given too.
  - **Related pieces** come from `relatedTo()`: same collection, then same occasion, then nearest
    price. The heading names the collection only when all four belong to it.
  - **A collection's introductory line** is the subheading of the homepage campaign that points at
    it. There is no separate field for it in the App.
- **Images go through Vercel's optimizer** (`/_vercel/image`, WebP, quality 85, kept a year) so
  Supabase serves each photograph once per size.
  - `IMAGE_WIDTHS` and `IMAGE_QUALITY` in `script.js` must equal `images.sizes` and
    `images.qualities` in `vercel.json`. A mismatch is a 400 on every photograph.
  - The `sizes` constants (`CARD_SIZES`, `RAIL_SIZES` and so on) describe the layout. Change the
    grid and they change too.
  - If the optimizer refuses (its monthly allowance answers 402), the page switches to the App's
    renditions, then to the master.
- **The first photograph goes first.** On a cold homepage `putFirstPhotographFirst()` holds back every
  other photograph until the first campaign's has loaded, someone scrolls, or 8 seconds pass. The
  feather (about 48 KB) is fetched only for the homepage: opened at any other address, `#view-home` starts
  with the class `passing`, which drops it from the waiting hero.
- **Routes:** `#/product/<slug>`, `#/collection`, `#/collection/<slug>`, `#/edit/<slug>`,
  `#/sale`, `#/ready`, `#/made-to-order`, `#/inquiry`, `#/privacy`, `#/story`.
- **`/product/<slug>` is the address a piece is shared by.** A rewrite in `vercel.json` sends it to
  `api/products.js` as `?share=<slug>`, and `lib/share-page.js` answers with a small page: that
  piece's photograph, name and price for messaging apps, and a script that sends a person on to
  `#/product/<slug>`, keeping the query string.
  - It is built from the same products as the catalogue. A hidden, archived or unknown piece gets a
    404 with the site's general card, and the visitor still lands on "We couldn't find that piece".
  - `findBySlug` there and `findProductBySlug` in `script.js` must resolve in the same order.
  - No pixel runs on it, so the visit is reported once, by the storefront.
  - The picture comes from the optimizer, which answers in JPEG unless the app asks for WebP. Its
    width and quality must be in `vercel.json`'s `images`.
  - The Share button gives out this address, always on the canonical host. Links inside the site stay
    `#` links.
- **`404.html`** is what Vercel answers with at an address that does not exist, at any depth. Its links
  start with `/`, and it has no script: there is no cookie banner on it, so it may not measure anything.
- **`.vercelignore`** keeps documents, SQL, tests, tools, `.github` and `img/source` off the public
  site. Never add `lib/`: the functions need it.
- **`test/`** holds the checks GitHub runs on every pull request; [test/README.md](test/README.md) says
  what each protects. Run `node --test test/*.test.js` before pushing. They use no credentials and must
  never call the live site, a preview or Supabase. `test/package.json` is the only one; the site has none.
- **The canonical host is `www.merakibysaima.com`**; the bare domain redirects to it.
- **`sql/`** holds the inquiry tables and the RPC only; the App owns all other migrations.
  Files are run by hand, in order, in the Supabase SQL editor.
  - Keep migrations additive and safe to re-run.
  - Never change an existing RPC signature in place; overloads keep old deployments working.

## Contract with the App
- **New App columns** go in the endpoint's `OPTIONAL_*_COLUMNS`. They are requested
  optimistically. The columns an error names are dropped and the rest are asked for again; an
  error that names none (42703, 42P01, "does not exist", "schema cache") drops them all. A Website deploy must never depend on the order migrations run in.
- **`homepage_config`** keys are `campaigns[]`, `sale_campaign`, `featured_edit`,
  `new_arrivals` and `section_order`.
  - A new section key must be added to `SECTION_KEYS` (server) **and** `SECTION_NODES`
    (client). Unknown keys are dropped silently.
  - Campaign CTAs are resolved server-side.
  - A campaign picture's `media_width`, `media_height` and `media_variants` (keyed `560`, `960`,
    `1400` by longest side, WebP or JPEG) are optional. They are used only when the optimizer
    refuses. The same goes for the Sale Edit's picture.
  - `sale_campaign` has one fixed destination (`#/sale`). It renders only when
    `show === true` **and** at least one visible product is on sale.
- **Transitional mirrors are still emitted:** the singular `campaign` beside `campaigns[]`,
  and `garment_details` beside `garment_specs`. Remove them only after the App confirms
  nothing reads them.
- **Sale prices** are worked out here and in the App. Both test against the same
  `sale-price-cases.json` (`test/fixtures/`). Change both copies together.
- **Collections** come from `product_collections`. The names on the product row are used only for
  a piece with no rows there, and `collection_name` only when no `collection_names` array is stored.
- **New Arrivals:** `new_arrivals_selection` says which pieces, never the order. Show newest first.
- **Availability** follows the sizes left: `both` with none in stock is published as `made_to_order`,
  and `ready_now` with every recorded size at 0 as `sold_out`. With no sizes recorded, `ready_now` is
  `sold_out` only when the App has marked the piece sold (`products.status`, read here and never
  published). A sold-out piece can still be asked about. The App works out the same, and both test
  against the same `availability-cases.json` (`test/fixtures/`). Change both copies together.
- **Slugs:** `collectionSlug()` exists in both `api/products.js` and `script.js` and the two
  must stay identical. Product URLs also resolve `slug_aliases`, so old links keep working.
- **Images:** App `variants` are keyed by the **longest side**, not the width. A `srcset`
  `w` descriptor must equal the file's real intrinsic width; use measured dimensions when the
  App supplies them. Never alter product images.

## Analytics
- Both pixels are consent-gated.
- **Meta:** `PageView`, `ViewContent`, `Lead`.
- **OpenAI Ads:** `page_viewed`, `contents_viewed`, `items_added` (after a successful bag
  add) and `lead_created`. Debug mode is on for every host except `merakibysaima.com`.
- Lead events fire only after a confirmed save (`res.ok && data.ok === true`) and are
  deduplicated by the inquiry's submission id. A `duplicate: true` answer still counts: it means
  the first reply was lost, so that Lead was never sent.
- Meta's own history listener is off (`disablePushState`), because the router reports views.
  Declining later calls `consent: revoke`.
- Every reported value is the effective price.

## Known pitfalls
- **Back/return links** use `location.replace` or `replaceState(…, location.href)`. Never
  `pushState`: extra history entries brought back product pages the visitor had already left.
- **`.hdr nav` must stay `overflow-x:clip`.** `overflow:hidden` clips the Collections dropdown.
- **The hero film** uses `data-src`, not `<source src>`, so the browser's preload scanner
  doesn't download it on campaign visits. Its URL is a signed Supabase Storage URL that
  **expires 2027-08-15**; replace it before then.
- **`getBoundingClientRect` ignores clipping.** Test visibility by hit-testing or checking
  painted pixels.
- **`aria-label` replaces** an element's visible text for screen readers; it does not add
  to it.
- **`test/fixtures/products.json` is invented data.** Never report fixture values as facts
  about the live site.
- **The dev sandbox may be unable to reach** Supabase, Vercel previews, the live site or the
  ad platforms. Say plainly what was not verified live.

## Owner workflow
- **One branch and one PR per task**, from the latest `main`. Once a PR has merged,
  follow-up work goes in a new PR.
- **Never merge until the owner says "merge".** Merges are squash merges, with titles ending
  `(#N)`.
- **Preview URL:** `https://meraki-website-git-<branch with "/" → "-">-meraki-by-sam.vercel.app`.
  Production is `merakibysaima.com`.
- **Briefs are numbered.** Answer with the same numbering, covering files changed, tests,
  commit, PR, preview URL and a merge recommendation. "Audit/report only" means change no
  code.
- **If a brief conflicts with the code or the facts,** stop and report rather than
  improvising.
- **Keep testing proportional:** focused browser checks on what changed, and no broad
  regression runs for copy or CSS tweaks. Long test runs are unwelcome.
- **No scheduled check-ins or PR activity subscriptions.**
- **Copy conventions:** "our team" replies to customers (not "Saima"), and "Color", not
  "Colour".
- Fresh-agent onboarding: For the first several tasks in a new agent environment, do not implement immediately. First inspect all code, configuration, data contracts, and documentation relevant to the requested change; trace affected dependencies and cross-repository implications; then report findings, proposed implementation, risks, and anything not verified. Stop and wait for owner approval before editing. Keep the audit proportional to the task rather than re-reading the entire repository. This temporary approval gate can be removed once the owner is satisfied that the new agent reliably understands the project.

## Open items
- **`sql/003_inquiry_sale_snapshot.sql`:** confirm it has been run (it requires 002 first).
  Until it runs, sale snapshots are not recorded, but inquiries still work. **Re-running 002 puts
  the older function back and silently stops the snapshots; run 003 again after it.**
- **Optional cleanup:** drop the legacy 6-argument
  `create_website_inquiry(uuid,text,text,text,text,jsonb)`.
- **Older campaigns frame at `50% 50%`:** campaigns saved before the App cropper existed fall
  back to it.

## Accounts
Read `ACCOUNTS.md` before any GitHub, Vercel or other service command. It records which account this project uses.
