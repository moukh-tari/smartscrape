# SmartScrape

SmartScrape is a Chrome extension (Manifest V3) that extracts structured data from websites. It can detect the data on a page automatically, or you can click the elements you want. It follows pagination, "Load more" buttons and infinite scroll, removes duplicates, and saves progress as it goes so interrupted jobs can resume. Results export to CSV, Excel (XLSX) or JSON, or can be copied into Google Sheets.

All data stays in your browser (IndexedDB and `chrome.storage`). Nothing is sent to any server.

## What it does
- **Point it at any page** with a list (products, listings, directories, tables). It finds the repeating items and proposes columns: title, price, link, image and so on.
- **Collects every page**: follows "Next" links, clicks "Load more", scrolls infinite lists, or reads a URL list or a sitemap.
- **Opens each item's own page** (optional) to add details like brand, SKU, availability and the full spec sheet, read from the page's structured data. It downloads several pages at a time.
- **Keeps a history**: re-running a project updates known items, records every change (for example a price drop) and can show a Chrome notification.
- **Exports** to Excel (with real numbers, dates, clickable links and optional embedded pictures), CSV or JSON, or copies the data for Google Sheets.
- **Runs on a schedule**, resumes after a crash or restart, respects robots.txt, and stops at logins and CAPTCHAs instead of bypassing them.

## How it works
1. **Analyze**: a content script is injected into the page. It scores repeating DOM structures (cards, lists, tables) and infers each column's type (price, date, URL, image, email…). Selectors are relaxed automatically so items with slightly different markup (for example discounted vs. full-price cards) still match.
2. **Run**: the background service worker opens the page in a background tab, waits until the content has loaded, extracts the items, then moves to the next page. Job state is saved after every page, so a job continues where it stopped.
3. **Clean**: values are normalized (prices become numbers plus a currency, dates become ISO, links become absolute) and each record gets a key, so known items are updated instead of duplicated.
4. **Store and export**: records live in IndexedDB in your browser. The dashboard lets you search, filter, edit and export them.

Built with TypeScript, React 19, Tailwind CSS v4 and Vite, with unit tests (Vitest) and end-to-end tests that drive the built extension in a real Chromium.

## Install (developer mode)

Requirements: Node.js 20.11 or newer, and Chrome 116 or newer.

```bash
npm install
npm run build
```

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `dist/` folder.
4. Pin SmartScrape from the puzzle-piece menu.

After changing the code, run `npm run build` again and click the reload icon on the extension card.

> On some Windows setups, `npm run` fails with `'"node"' is not recognized`. That is an npm shim issue, not a project issue. In that case, call the tools directly:
>
> ```bash
> node node_modules/typescript/bin/tsc --noEmit
> node node_modules/vite/bin/vite.js build
> node node_modules/vite/bin/vite.js build -c vite.content.config.ts
> node node_modules/vitest/vitest.mjs run
> ```

## Using it

### From the popup (current tab)
- **Analyze page**: detects tables, repeated lists or cards, and page-level contact details. Each result shows how many items it found and which fields. Click **Use** to create a project from it; the dashboard then opens on that project.
- **Visual select**: opens the click-to-select overlay on the current page (see below).
- **Active tasks**: shows progress for running jobs, with pause, resume and stop.

### Dashboard
Open it from the popup, or from the extension's **Options**.

| Page | What it does |
| --- | --- |
| Dashboard | Records extracted, projects, active, completed and failed tasks, running tasks, projects and recent activity |
| Projects | Run now, edit, open results, duplicate, save as template, delete. Scheduled projects show their interval |
| New project / edit | A 5-step editor: Source → Extraction → Fields → Navigation and limits → Quality and automation, with **Preview extraction**, **Save** and **Save and start** |
| Live tasks | Progress bar, current URL, new records, pages, queue, duplicates, validation issues and errors, pause, resume and stop, and the latest log lines |
| Results | **All records** or **New or changed in last run**, search, per-column filter, sort by clicking a header, show/hide and reorder columns (drag or arrows in the Columns menu, saved per project, with Reset order), inline cell editing, delete selected rows, **Remove duplicates**, clear all, and export **CSV**, **Excel**, **JSON** or **Copy for Sheets**. If rows are selected, exports use only the selection. Projects with more than 5000 records load one page at a time from IndexedDB until you search, filter or sort (or click **Load all**) |
| Templates | Reusable project configurations, with import and export as JSON |
| History & logs | Every task run, the full log with a level filter, CSV export (named "Error report" when filtered to errors) |
| Settings | Open pages in a background tab or a separate window, tasks running at the same time, close worker tab when done, log entries to keep, export options, approved sites (with Remove), storage used, delete all data |

### Sources
- **One start page**: one page, plus pagination if configured.
- **List of URLs**: one URL per line.
- **Sitemap**: XML sitemap or sitemap index, with an optional "Only URLs containing" filter (plain text or `/regex/`). **Check sitemap** lists the matching URLs, up to the page limit.

### Extraction modes
- **Automatic**: analyzes the page and picks the best-scoring candidate. You can choose a different one.
- **Visual**: an overlay on the real page. Hover and click one item, for example a product card. SmartScrape finds all similar items and proposes fields. Use **Narrower** or **Wider** to change the item level, click elements inside an item to add fields, rename fields or change what they read (text, link, image, attribute), optionally pick the "Next" button, then **Save**. Press Esc to cancel.
- **Manual**: write CSS selectors yourself. Field selectors are relative to each item. Start with `:scope >` for direct children, or leave the selector empty to read from the item itself.

### Fields and custom rules
Each field has a name, a selector, a source (text, href, src, a named attribute, a **JSON-LD** path such as `Product:offers.price`, or a **Spec label** such as `Processor`, read from spec tables, definition lists and "Label: value" lines), and a type: text, number, price, email, phone, URL, image, date or address. Optional settings:
- regex (the first capture group is used)
- **Pick** for price and number fields: when the text holds several numbers ("was 1 299, now 999"), choose First, Last, Lowest or Highest
- multiple matches
- transform (lowercase, uppercase, number, strip prefix)
- default value
- required (records missing a required field are dropped)

Values are validated and normalized:
- Prices become numbers, with an extra `<field> currency` column.
- Dates become ISO format.
- URLs become absolute (`javascript:` URLs are rejected).
- Email and phone formats are checked.

Invalid values are counted in the job stats. At the end of a run, and in **Preview extraction**, a field check lists the fields that were never or only partly filled, so broken selectors show up early.

### Item pages
Under **Item pages**, turn on **Open each item's link and collect more fields from its page**, choose the link column to follow, and click **Analyze an item page**. SmartScrape opens the first item's page and proposes fields from its structured data (JSON-LD `Product`: name, brand, SKU, price, currency, availability, rating), meta tags and spec tables, which works on most shops without writing selectors. Fields whose value repeats a list column for the same item (for example the same price) and a second picture are added switched off; tick them if you want them. You can edit them like list fields.

**How to open item pages**:
- **Fast** (default): downloads each item page's HTML from the list page, **Pages at a time** in parallel (4 by default, up to 8), and reads the fields without rendering the page. On ultrapc.ma, 32 item pages took 16 s instead of 209 s. A robots.txt `Crawl-delay` drops it to one page at a time at that pace. Links to other sites, and pages that answer "too many requests", go through a browser tab instead. If the downloaded pages don't contain the fields (pages built by JavaScript), the run switches to browser tabs by itself and says so in the log.
- **Browser tab**: each page loads fully in a second background tab, with the same delays as list pages.

Options: **Only open pages of items not collected yet** (on by default) and **Maximum item pages per run** (500). Preview fetches the first 3 item pages. If item pages show bot protection, the run continues with list data only.

### Navigation and limits
Pagination modes (only for "One start page"; listed and sitemap URLs are each visited once):
- **Single page only**
- **Follow "Next" button or link**: links are followed directly, buttons are clicked. The selector is auto-detected unless you set one
- **Click "Load more" button**
- **Infinite scroll**: with a maximum number of scrolls
- **URL pattern (?page=N)**: for example `https://site/list?page={page}`, with a first page number

Limits: maximum pages, maximum records, random delay between pages (minimum to maximum), page timeout, and number of retries per page.

### Reliability
- **Continuous saving**: records are written to IndexedDB after every page. Job state (queue, visited URLs, counters) is saved after each step.
- **Resume**: if Chrome or the service worker stops, a watchdog alarm (every minute) and browser startup put interrupted jobs back in the queue. They continue from where they stopped. Paused jobs stay paused until you resume them.
- **Retries**: each page is retried up to the configured count (maximum 5), waiting 2 s, 4 s, 6 s… between attempts. Each retry and final failure is logged with its URL.
- **Recognizing known records**: each record gets a key (SHA-256 of the key fields you choose; by default the item's link, else its title, else the first text field). There is a unique index per project. With **Update it and track changes** (the default), re-running a project adds new items and updates known ones: every changed value is kept in the record's history and shown in Results → **Last change**. With **Skip it**, known items are left untouched. Tracking parameters, `www.` and trailing slashes are ignored when comparing links. Results → **Remove duplicates** also cleans up rows that became duplicates after editing.
- **Wait for dynamic content**: waits for the item selector to match and for the DOM and network to go quiet. Analysis also waits while a loading indicator is visible (spinner, skeleton, `aria-busy`, or a short "Loading…" text). After "Load more" it waits for the item count to grow.

### Scheduling
Under Quality and automation, turn on **Run automatically on a schedule** and choose **Repeat every** (15 minutes to 1 week). This uses `chrome.alarms`, so it only runs while Chrome is open.

**Show a Chrome notification after a run** alerts you when new records appear and/or when known records change. You can watch one column and, for prices and numbers, only drops or only rises (for example "Price goes down"). Clicking the notification opens Results filtered to **New or changed in last run**; exporting from there gives a changes-only file.

### Export
- **CSV**: RFC 4180, UTF-8 with BOM (optional) so Excel shows accents correctly. Formula-injection protection is on by default.
- **XLSX**: a real Office Open XML workbook with a bold, frozen header row and an autofilter. All cells are vertically centered (so text lines up with pictures), and link columns are capped at a readable width. Prices are numbers with a thousands separator and 2 decimals, number columns are numbers, date columns are real Excel dates, and link, image-URL and email columns are clickable.
- **Excel + pictures**: shown on Results when a project has an Image field. Downloads each picture (up to 1500 unique), shrinks it to a 100 px thumbnail and embeds it in the cell. Chrome asks once for access to the image hosts. Pictures that cannot be downloaded keep their link as text. Picture cells hold only the picture; each picture column is followed by an "… URL" column with the link, so filtering still works. Text is vertically centered beside the pictures.
- **JSON**: an array of objects. Number and price columns are written as numbers.
- **Google Sheets**: **Copy for Sheets** puts tab-separated data on the clipboard. Paste it into cell A1 of any sheet.

Exports use the visible columns in their current order (and the selected rows, if any), with clean, unique column names. When every price shares the same currency on each row, the separate "… currency" columns are merged into one **Currency** column (empty ones are dropped).

## Permissions and privacy

| Permission | Why |
| --- | --- |
| `storage`, `unlimitedStorage` | Settings and the local database |
| `scripting` | Inject the content script only into tabs SmartScrape is working on |
| `activeTab` | Analyze the current tab from the popup without asking for broad access |
| `alarms` | Watchdog that resumes jobs, and scheduled runs |
| `notifications` | Optional alerts after a run (new or changed records) |
| `optional_host_permissions: *://*/*` | **Not granted at install.** Chrome asks for each site when you first run or preview a project on it |

- SmartScrape fetches `robots.txt` and follows `Disallow` rules and `Crawl-delay` (you can turn this off per project).
- It uses your normal browser session. It never bypasses logins, CAPTCHAs or paywalls. A page that shows one instead of the data simply yields no matching items, which is logged as a warning.
- Extracted text is sanitized: control characters are removed, length is limited, and dangerous URL schemes are dropped. Cells starting with `=`, `+`, `-` or `@` are neutralized in exports.

## Testing

### Automated
```bash
npm test
```
82 tests in 4 files:
- `tests/shared.test.ts`: column ordering, validation and normalization, number and currency parsing (including ranges, multiple prices and First/Last/Lowest/Highest picking), time-zone-safe dates, record keys and canonical links, field coverage notes, change alerts, CSV, TSV and JSON writers, XLSX package structure (unzipped and XML-parsed) with number formats, Excel dates, hyperlinks, the Normal cell style and merged currency columns, robots.txt matching, sitemap index resolution, config helpers.
- `tests/content.test.ts`: the analyzer on real test-site HTML (product grid, data table, contact page), next and load-more detection, custom selectors, attributes and regex rules, selector round-trips, field selectors that tolerate per-item class variants (e.g. discounted vs. full-price cards), including repair of stale selectors saved in older projects. Item-page analysis (JSON-LD through `@graph` and offer arrays, spec tables, definition lists, "Label: value" lines) loading-placeholder detection, and fast item-page downloads (parallel limit, relative links, HTTP errors, bot protection).
- `tests/loadmore.test.ts`: the "Load more" flow in jsdom through the real content-script message handler. Covers click, wait for new items, timeout without growth, missing button, repeated batches, and skipping items already read on the same page.
- `tests/db.test.ts`: IndexedDB storage with `fake-indexeddb`. Covers deduplication across and within batches, editing, deleting, clearing, deleting a project with its jobs, the record limit counting only new records, updating known records with change history (keeping item-page values a later run did not collect), re-keying old projects, paging records in list order, and reading logs through their job and project indexes.

`npm run typecheck` runs strict TypeScript over `src` and `tests`.

### End to end (real Chromium)
```bash
npm run build
npm run e2e                                  # all scenarios
node scripts/e2e.mjs itemPages loadMore      # some scenarios
node scripts/e2e.mjs --url=https://shop.example/category   # check a real site
node scripts/e2e.mjs --url=https://shop.example/category --job --out=run.json   # also run it with item pages and time it
```
Loads the built `dist/` into a headless Chromium (the one Playwright installs in `ms-playwright`, or `CHROME_PATH`; branded Chrome ignores `--load-extension`), serves the test site on a free port, and drives the extension through its own messages and IndexedDB. Scenarios: auto-detection plus Next pagination (60 records over 5 pages), JS-rendered list, Load more, infinite scroll, data table, robots.txt block, item pages in fast mode (12 records enriched with SKU and spec fields), item pages built by JavaScript (fast mode switches to browser tabs), re-run with lowered prices (changes tracked and alert raised), and the project editor and changed-only Results view rendering without errors. `--url=` analyzes any page, previews it, prints each field's fill rate and the fields found on the first item page. Set `HEADFUL=1` to watch.

### Local test site
```bash
npm run test:site        # http://localhost:8787  (PORT=xxxx to change)
```

| URL | Scenario |
| --- | --- |
| `/products` | 5 pages × 12 product cards, `rel="next"` link, Next is disabled on the last page |
| `/products?page={page}` | Same list, for testing URL-pattern pagination |
| `/js` | List rendered by JavaScript after 900 ms |
| `/load-more` | 10 items, plus "Load more" (600 ms delay) up to 40 |
| `/infinite` | 12 items, plus 12 more on each scroll up to 60 |
| `/table` | 24-row business directory (email, phone, website) |
| `/contact` | Contact page: 2 emails, a phone number, a postal address |
| `/product/1` … | Item pages with JSON-LD, a spec table and a definition list (all listed in `/sitemap.xml`) |
| `/js-items` | 6 products whose item pages (`/product-js/…`) render their content with JavaScript after 400 ms |
| `/__dev/bump?n=5` | Lowers every third product's price by 5 (`n=0` resets), for testing change tracking |
| `/private/secret` | Blocked by `/robots.txt` |
| `/__dev/content.js` | Serves the built content script, so you can debug it in a normal tab |

### Manual checklist (in Chrome, with the extension loaded)
1. Open `http://localhost:8787/products` → popup → **Analyze page**. You should see "Product listing (12 items)" with pagination "Next-page control found". Click **Use** → the dashboard opens the project. Click **Preview extraction** → 12 rows. Click **Save and start** and allow localhost → Live shows 5 pages and 60 records. Results → export CSV, XLSX and JSON and open the files.
2. Run the same project again → 0 new records and 60 duplicates in History.
3. New project → URL `/infinite`, Automatic, pagination **Infinite scroll** → 60 records.
4. `/load-more` with **Load more** → 40 records. `/js` with no pagination → 18 records.
5. `/table` → popup **Analyze** → Data table (24 rows) with typed Email and Phone columns.
6. Popup **Visual select** on `/products` → click a card, add the price, pick "Next ›", **Save** → the project editor shows the selection.
7. Source **Sitemap** `http://localhost:8787/sitemap.xml`, filter `/product/` → **Check sitemap** shows "20 matching URL(s)" (with the page limit at 20 or more). Run with the page as one record.
8. A URL list containing `http://localhost:8787/private/secret` → the log shows "Skipped: disallowed by robots.txt".
9. While a job is running, click Pause, then Resume, then Stop. Close the dashboard mid-run, reopen it, and the job is still progressing. Reload the extension mid-run, and within about a minute the job resumes.

## Architecture

```
public/manifest.json         MV3 manifest, icons
src/background/              service worker
  index.ts                   message router, schedules, watchdog, visual picker bridge
  engine.ts                  resumable job loop: queue, robots, delays, retries, pagination, limits
  tabs.ts                    worker tab/window, navigation, injection, timed messaging
src/content/                 injected only when needed (IIFE bundle: dist/content.js)
  analyzer.ts                table / list / card / page detection and field inference
  extractor.ts               field extraction for each item
  pagination.ts              next / load-more detection
  detail.ts                  item-page analysis (JSON-LD, meta, spec tables)
  waiter.ts                  readiness, DOM and network quiet, loading indicators, scrolling, growth waiting
  picker.ts                  visual selector overlay (Shadow DOM, isolated styles)
src/shared/                  code used by both sides
  db.ts                      IndexedDB (projects, jobs, records, logs, templates)
  validate.ts                sanitizing, type normalization, rules, hashing
  export.ts                  CSV / TSV / JSON / XLSX writers
  quality.ts, alerts.ts      field coverage notes, change alerts
  robots.ts, sitemap.ts      robots.txt and sitemap parsing
  messages.ts, types.ts      typed message protocol and data model
src/ui/                      shared React components, hooks, API helpers
src/popup/                   popup (React)
src/dashboard/               dashboard SPA (React, hash routes)
test-site/, scripts/         local test site, end-to-end runner (e2e.mjs), icon generator
tests/                       Vitest suites
```

Flow: the UI sends typed messages to the service worker. The worker opens or reuses a background tab, injects `content.js`, and asks it to wait, extract, find the next page, click or scroll. Rows go through validation, hashing and deduplication, then are stored in IndexedDB. With item pages on, each new row is first enriched from its own page in a second background tab. The job state is saved after every step. The UI refreshes live through a debounced version key in `chrome.storage.local`.

## Known limitations
- **Google Sheets** works by copying to the clipboard, not through a direct API connection. A direct connection would need OAuth credentials and a Google Cloud project, which would break the "data stays local" design.
- **Schedules** run only while Chrome is open. The minimum interval is 15 minutes, and a missed run is not made up later.
- **Background tabs**: Chrome slows down timers in background tabs, so infinite scroll can be slower there. In Settings → Open pages in, choose *A separate unfocused window* if a site stalls.
- **Not scraped**: cross-origin iframes, closed shadow DOM, canvas-rendered content, and content behind logins or CAPTCHAs.
- **Detection is heuristic**: unusual layouts may need you to pick another candidate, use visual mode, or adjust selectors.
- **Google-style click handlers**: "Next" controls that use JavaScript without a URL are clicked and then awaited. If the page changes but the item list does not, the job stops after two pages with no new records.
- **Sitemaps** are fetched from the service worker. Very large sitemaps are capped at 50 files and at your record and page limits.
- **No cloud sync**: there is no backend. Use the Templates export to move configurations between machines.

## License

[MIT](LICENSE) © 2026 moukh-tari. You may use, copy, modify and distribute this project freely, as long as the copyright notice is kept. It comes with no warranty.

Use it responsibly: follow each website's terms of service and robots.txt, and do not scrape personal data without a legal basis.
