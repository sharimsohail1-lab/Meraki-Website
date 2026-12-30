# Checks

GitHub runs these on every pull request and on `main`
([checks.yml](../.github/workflows/checks.yml)). None of them can reach the live site, a preview or the
real database: they run the real code against an invented shop held in memory.

| File | What it protects |
|---|---|
| `sales.test.js` | Sale prices: rounding, which sale wins, New York days, and that no price is kept past midnight there. |
| `catalogue.test.js` | Only published, unarchived pieces and named fields ever leave the server. Shared links and homepage settings too. |
| `availability-cases.test.js` | What a piece shows as its sizes sell, on the cases the App tests too. |
| `inquiries.test.js` | The price saved is the shop's and not the browser's, a repeat is saved once, and unavailable pieces are refused. |
| `alert.test.js` | The email about a new inquiry: once, without the customer's details, live site only, and never at the inquiry's expense. |
| `contracts.test.js` | Rules written in two places: image sizes, addresses, form choices, three functions, `AGENTS.md` = `CLAUDE.md`, and nothing extra published. |
| `browser/journey.test.js` | One customer on a phone, from the homepage to a sent inquiry whose first reply is lost. |
| `browser/trouble.test.js` | What a customer is told when an inquiry fails, including after they have left the form. |
| `browser/first-view.test.js` | The first photograph is not made to wait for the others, and the feather loads only for the homepage. |
| `browser/sold-out.test.js` | A sold-out piece says so everywhere, is not offered as ready, and can still be asked about. |
| `sql/inquiries.sql` | The files in `sql/`, on a real but empty Postgres: one submission saves one inquiry. |

## Running them

```
node --test test/*.test.js
```

That needs only Node 22 or newer. The browser ones also need Chrome, and Playwright's driver, which is installed
here and is never part of the site:

```
npm ci --prefix test --ignore-scripts
node --test test/browser/*.test.js
```

Set `CHROME_PATH` if Chrome is somewhere unusual, for example `CHROME_PATH=/usr/bin/chromium`. The database one
is for GitHub; to run it by hand, use a throwaway Postgres and never Supabase.

## Adding one

- `support/fake-shop.js` stands in for the App's database. Anything the public must never see starts with
  `PRIVATE` there, so a test only has to look for that word.
- `support/storefront.js` takes a function out of `script.js` so it can be compared with the server's copy.
- A new `test/*.test.js` is picked up by itself.

`fixtures/products.json` is invented, and **nothing in the shipped site reads it**. If the database is
unreachable the site shows its error state; it never falls back to this file, which would hide a broken
API and show customers products and prices that do not exist.
