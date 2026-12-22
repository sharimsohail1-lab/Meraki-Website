# AGENTS.md — Meraki by Saima (public Website)

This is the **public storefront repository** for Meraki by Saima (Pakistani womenswear; prices
in USD; US customers). It is plain static HTML/CSS/JS on Vercel, with no build step and no
shipped npm dependencies.

The **Admin App is a separate repository and project** (`sharimsohail1-lab/meraki-by-sam`),
and it shares this site's Supabase project. The App owns the catalogue, homepage configuration
and sales. This repository reads that data. Its only write is customer inquiries.

## Instruction precedence
This file is the primary instruction source for agents and developers working here.
`README.md`, `PLACEHOLDERS.md`, `sql/README.md` and other historical notes can give useful
context, but parts of them are out of date. When they conflict with this file or with the
current code, this file and the code win.

## Hard rules
- **Never modify the Admin/App repository from this project.** If a Website change needs an
  App change, stop and report exactly what the App must provide: the columns, the JSON shape,
  the semantics, and the migration. The owner coordinates App changes.
- **Exactly three Vercel functions:** `api/inquiries.js`, `api/products.js`,
  `api/site-settings.js`. Every file in `api/` becomes a function, so shared server code goes
  in `lib/`. If a task seems to need a fourth function, stop and report instead of adding one.
- **The Supabase boundary is server-side only.** The browser never calls Supabase.
  `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` exist only as Vercel environment variables, read
  by server code. No key ever goes into HTML or browser JS. Never weaken RLS.
- **Don't write App-owned data.** That covers `website_settings`/`homepage_config`, products
  and sales. The only write is `POST /api/inquiries` → RPC `create_website_inquiry`.
- **API responses are explicit allowlist projections.** Select named columns and project
  named fields. Never spread a DB row.
- **No tracking before consent.** localStorage holds only the inquiry bag, the submission id
  and the consent choice. No cookies are set before consent.
- **Invent nothing.** No testimonials, customer names, prices, pixel/account IDs or
  credentials. Never regenerate or approximate `img/meraki-feather.webp`; it is supplied
  artwork.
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
  - It is rate-limited per instance only.
- **`script.js`** holds everything client-side: the hash router, rendering, the bag, consent
  and both pixels.
  - Style is ES5: `var` and `function`, no arrow functions or `const`, and explanatory block
    comments. Match it.
  - Mobile/desktop split is `max-width:899px`, in both JS and CSS.
- **Routes:** `#/product/<slug>`, `#/collection`, `#/collection/<slug>`, `#/edit/<slug>`,
  `#/sale`, `#/ready`, `#/made-to-order`, `#/inquiry`, `#/privacy`, `#/story`.
- **`sql/`** holds the inquiry tables and the RPC only; the App owns all other migrations.
  Files are run by hand, in order, in the Supabase SQL editor.
  - Keep migrations additive and safe to re-run.
  - Never change an existing RPC signature in place; overloads keep old deployments working.

## Contract with the App
- **New App columns** go in the endpoint's `OPTIONAL_*_COLUMNS`. They are requested
  optimistically and retried once without them on 42703, 42P01, "does not exist" or "schema
  cache". A Website deploy must never depend on the order migrations run in.
- **`homepage_config`** keys are `campaigns[]`, `sale_campaign`, `featured_edit`,
  `new_arrivals` and `section_order`.
  - A new section key must be added to `SECTION_KEYS` (server) **and** `SECTION_NODES`
    (client). Unknown keys are dropped silently.
  - Campaign CTAs are resolved server-side.
  - `sale_campaign` has one fixed destination (`#/sale`). It renders only when
    `show === true` **and** at least one visible product is on sale.
- **Transitional mirrors are still emitted:** the singular `campaign` beside `campaigns[]`,
  and `garment_details` beside `garment_specs`. Remove them only after the App confirms
  nothing reads them.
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
  deduplicated by the inquiry's submission id.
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
  Until it runs, sale snapshots are not recorded, but inquiries still work.
- **Optional cleanup:** drop the legacy 6-argument
  `create_website_inquiry(uuid,text,text,text,text,jsonb)`.
- **Curated edit order is nondeterministic,** because `curated_edits` is read without
  ORDER BY.
- **Older campaigns frame at `50% 50%`:** campaigns saved before the App cropper existed fall
  back to it.
- **Slug aliases Phase B belongs to the App:** enforcing uniqueness across slugs and aliases
  together.
- **No test harness is committed.** Browser checks use Playwright against a local fixture
  server.

## Accounts
Read `ACCOUNTS.md` before any GitHub, Vercel or other service command. It records which account this project uses.
