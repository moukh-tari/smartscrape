import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES, PER_PAGE, product, route, setPriceBump } from '../test-site/pages.mjs';
import { defaultConfig } from '../src/shared/defaults.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const siteUrls = process.argv.slice(2).filter((a) => a.startsWith('--url=')).map((a) => a.slice(6));
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (name) => {
  const a = process.argv.slice(2).find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  return a === undefined ? '' : a.includes('=') ? a.slice(a.indexOf('=') + 1) : '1';
};
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'ms-playwright') : join(process.env.HOME ?? '', '.cache', 'ms-playwright');
  if (existsSync(base)) {
    const dirs = (await readdir(base)).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    for (const d of dirs) {
      for (const rel of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
        const p = join(base, d, rel);
        if (existsSync(p)) return p;
      }
    }
  }
  throw new Error('No Chromium found. Set CHROME_PATH to a Chromium or Chrome for Testing binary (branded Chrome ignores --load-extension).');
}

function startSite() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const out = route(url.pathname, url.search, `http://${req.headers.host}`);
      if (!out) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'content-type': `${out.type}; charset=utf-8`, 'cache-control': 'no-store' });
      res.end(out.body);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      const p = m.id && this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message));
      else p.resolve(m.result);
    });
    this.ready = new Promise((r, j) => {
      this.ws.addEventListener('open', r, { once: true });
      this.ws.addEventListener('error', j, { once: true });
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  close() {
    this.ws.close();
  }
}

const HELPERS = `window.__e2e = {
  bg: (msg) => new Promise((res, rej) => chrome.runtime.sendMessage(msg, (r) => { const e = chrome.runtime.lastError; if (e) return rej(new Error(e.message)); r && r.ok ? res(r.data) : rej(new Error(r ? r.error : 'no response')); })),
  db: () => new Promise((res, rej) => { const q = indexedDB.open('smartscrape'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }),
  req: (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }),
  async put(store, value) { const d = await this.db(); const tx = d.transaction(store, 'readwrite'); tx.objectStore(store).put(value); await new Promise((r, j) => { tx.oncomplete = r; tx.onerror = () => j(tx.error); }); d.close(); },
  async get(store, key) { const d = await this.db(); const v = await this.req(d.transaction(store).objectStore(store).get(key)); d.close(); return v; },
  async byIndex(store, index, key) { const d = await this.db(); const v = await this.req(d.transaction(store).objectStore(store).index(index).getAll(key)); d.close(); return v; },
};true`;

async function main() {
  const chrome = await findChrome();
  const { server, origin } = await startSite();
  const tmp = await mkdtemp(join(tmpdir(), 'smartscrape-e2e-'));
  const ext = join(tmp, 'ext');
  const profile = join(tmp, 'profile');
  await cp(join(root, 'dist'), ext, { recursive: true });
  const manifest = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'));
  manifest.host_permissions = siteUrls.length ? ['<all_urls>'] : ['http://127.0.0.1/*'];
  await writeFile(join(ext, 'manifest.json'), JSON.stringify(manifest));
  const headless = process.env.HEADFUL ? [] : ['--headless=new'];
  const proc = spawn(chrome, [...headless, `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-search-engine-choice-screen', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
  let page;
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    let port = 0;
    for (let i = 0; i < 100 && !port; i++) {
      await sleep(200);
      if (existsSync(portFile)) port = Number((await readFile(portFile, 'utf8')).split('\n')[0]);
    }
    if (!port) throw new Error('Chromium did not open a DevTools port');
    const http = `http://127.0.0.1:${port}`;
    let extId = '';
    for (let i = 0; i < 50 && !extId; i++) {
      const targets = await (await fetch(`${http}/json/list`)).json();
      const sw = targets.find((t) => t.type === 'service_worker' && t.url.endsWith('/background.js'));
      if (sw) extId = new URL(sw.url).host;
      else await sleep(200);
    }
    if (!extId) throw new Error('Extension service worker did not start');
    const target = await (await fetch(`${http}/json/new?chrome-extension://${extId}/dashboard.html`, { method: 'PUT' })).json();
    page = new Cdp(target.webSocketDebuggerUrl);
    await sleep(1500);
    await page.eval(HELPERS);
    await page.eval(`__e2e.bg({ type: 'schedule:sync' })`);
    if (siteUrls.length) for (const u of siteUrls) await checkSite(page, u);
    else await runScenarios(page, origin);
  } finally {
    page?.close();
    proc.kill();
    server.close();
    await sleep(500);
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}

const bg = (page, msg) => page.eval(`__e2e.bg(${JSON.stringify(msg)})`);

let seq = 0;
async function makeProject(page, name, config) {
  const now = Date.now();
  const project = { id: `e2e_${++seq}_${now}`, name, createdAt: now, updatedAt: now, config };
  await page.eval(`__e2e.put('projects', ${JSON.stringify(project)})`);
  return project;
}

async function runProject(page, project, timeoutMs = 180000) {
  const job = await bg(page, { type: 'job:start', projectId: project.id });
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const j = await page.eval(`__e2e.get('jobs', ${JSON.stringify(job.id)})`);
    if (j && ['completed', 'failed', 'stopped'].includes(j.status)) {
      const records = await page.eval(`__e2e.byIndex('records', 'projectId', ${JSON.stringify(project.id)})`);
      const logs = await page.eval(`__e2e.byIndex('logs', 'jobId', ${JSON.stringify(job.id)})`);
      return { job: j, records, logs };
    }
    await sleep(500);
  }
  throw new Error(`Job did not finish within ${timeoutMs / 1000}s`);
}

function check(cond, message) {
  if (!cond) throw new Error(message);
}

async function configFromAnalysis(page, url, extra = {}) {
  const a = await bg(page, { type: 'analyze:url', url });
  const c = a.candidates[0];
  check(c, `No candidate found on ${url}`);
  const cfg = defaultConfig(url);
  cfg.itemSelector = c.itemSelector;
  cfg.fields = c.fields;
  if (a.pagination.mode !== 'none' && c.kind !== 'page') cfg.pagination = { ...cfg.pagination, mode: a.pagination.mode, nextSelector: a.pagination.nextSelector };
  cfg.limits = { ...cfg.limits, delayMinMs: 100, delayMaxMs: 200, maxRecords: 10000 };
  return { analysis: a, candidate: c, cfg: { ...cfg, ...extra } };
}

const fieldOf = (cfg, pred) => cfg.fields.find(pred)?.name;

const scenarios = {
  async pagination(page, origin) {
    const { candidate, cfg, analysis } = await configFromAnalysis(page, `${origin}/products`);
    check(candidate.count === PER_PAGE, `expected ${PER_PAGE} items, analyzer found ${candidate.count}`);
    check(analysis.pagination.mode === 'next', `expected "next" pagination, got ${analysis.pagination.mode}`);
    const { job, records } = await runProject(page, await makeProject(page, 'E2E pagination', cfg));
    check(job.status === 'completed', `job ${job.status}: ${job.lastError}`);
    check(job.pagesVisited === PAGES, `visited ${job.pagesVisited}/${PAGES} pages`);
    check(records.length === PER_PAGE * PAGES, `got ${records.length} records, expected ${PER_PAGE * PAGES}`);
    const price = fieldOf(cfg, (f) => f.type === 'price');
    check(price, 'no price field detected');
    const bad = records.filter((r) => !/^\d+(\.\d+)?$/.test(r.data[price] ?? ''));
    check(!bad.length, `${bad.length} records without a numeric ${price}`);
    return `${records.length} records over ${job.pagesVisited} pages`;
  },

  async jsRendered(page, origin) {
    const { cfg, candidate } = await configFromAnalysis(page, `${origin}/js`);
    const { job, records } = await runProject(page, await makeProject(page, 'E2E js', cfg));
    check(job.status === 'completed', `job ${job.status}: ${job.lastError}`);
    check(records.length === 18, `got ${records.length}/18 records (analyzer saw ${candidate.count})`);
    return `${records.length} records`;
  },

  async loadMore(page, origin) {
    const { cfg, analysis } = await configFromAnalysis(page, `${origin}/load-more`);
    check(analysis.pagination.mode === 'loadMore', `expected loadMore, got ${analysis.pagination.mode}`);
    const { job, records } = await runProject(page, await makeProject(page, 'E2E load more', cfg));
    check(job.status === 'completed', `job ${job.status}: ${job.lastError}`);
    check(records.length === 40, `got ${records.length}/40 records`);
    return `${records.length} records`;
  },

  async infiniteScroll(page, origin) {
    const { cfg } = await configFromAnalysis(page, `${origin}/infinite`);
    cfg.pagination = { ...cfg.pagination, mode: 'scroll', maxScrolls: 20 };
    const { job, records } = await runProject(page, await makeProject(page, 'E2E infinite', cfg));
    check(job.status === 'completed', `job ${job.status}: ${job.lastError}`);
    check(records.length === 60, `got ${records.length}/60 records`);
    return `${records.length} records`;
  },

  async table(page, origin) {
    const { cfg } = await configFromAnalysis(page, `${origin}/table`);
    const { job, records } = await runProject(page, await makeProject(page, 'E2E table', cfg));
    check(job.status === 'completed', `job ${job.status}: ${job.lastError}`);
    check(records.length === 24, `got ${records.length}/24 rows`);
    const email = fieldOf(cfg, (f) => f.type === 'email');
    check(email && records.every((r) => /@/.test(r.data[email] ?? '')), 'emails missing');
    return `${records.length} rows`;
  },

  async robots(page, origin) {
    const { cfg } = await configFromAnalysis(page, `${origin}/products`);
    const blocked = { ...cfg, sourceMode: 'list', urls: [`${origin}/private/secret`], pagination: { ...cfg.pagination, mode: 'none' } };
    const { job, records } = await runProject(page, await makeProject(page, 'E2E robots', blocked));
    check(job.status === 'failed', `expected failed, got ${job.status}`);
    check(records.length === 0, 'records were saved from a disallowed page');
    return `failed as expected: ${job.lastError}`;
  },

  async itemPages(page, origin) {
    const { cfg } = await configFromAnalysis(page, `${origin}/products`);
    const link = fieldOf(cfg, (f) => f.type === 'url' || f.source === 'href');
    check(link, 'no link field detected');
    cfg.limits.maxPages = 1;
    cfg.detail = { ...cfg.detail, enabled: true, linkField: link };
    const found = await bg(page, { type: 'detail:analyze', config: cfg });
    const names = found.fields.map((f) => f.name);
    for (const n of ['SKU', 'Brand', 'Weight', 'Origin']) check(names.includes(n), `item page analysis missed ${n} (got ${names.join(', ')})`);
    cfg.detail.fields = found.fields.filter((f) => ['SKU', 'Weight', 'Origin', 'Availability'].includes(f.name));
    const preview = await bg(page, { type: 'preview', config: cfg });
    const skuCov = preview.coverage.find((c) => c.field === 'SKU');
    check(skuCov && skuCov.filled >= 3, `preview item-page coverage too low: ${JSON.stringify(skuCov)}`);
    const { job, records } = await runProject(page, await makeProject(page, 'E2E item pages', cfg));
    check(job.status === 'completed', `job ${job.status}: ${job.lastError}`);
    check(records.length === PER_PAGE, `got ${records.length}/${PER_PAGE} records`);
    const missing = records.filter((r) => !/^SS-\d{4}$/.test(r.data.SKU ?? '') || !/kg$/.test(r.data.Weight ?? ''));
    check(!missing.length, `${missing.length} records lack item-page fields`);
    check(job.detailVisited === PER_PAGE, `visited ${job.detailVisited} item pages`);
    check(job.detailMode === 'fast', `expected fast mode, got ${job.detailMode}`);
    return `${records.length} records enriched from ${job.detailVisited} item pages (fast mode)`;
  },

  async itemPagesNeedJs(page, origin) {
    const { cfg } = await configFromAnalysis(page, `${origin}/js-items`);
    const link = fieldOf(cfg, (f) => f.type === 'url' || f.source === 'href');
    check(link, 'no link field detected');
    cfg.limits.maxPages = 1;
    cfg.detail = { ...cfg.detail, enabled: true, mode: 'fast', linkField: link };
    const found = await bg(page, { type: 'detail:analyze', config: cfg });
    cfg.detail.fields = found.fields.filter((f) => ['SKU', 'Weight'].includes(f.name));
    check(cfg.detail.fields.length === 2, `analysis found ${found.fields.map((f) => f.name).join(', ')}`);
    const { job, records, logs } = await runProject(page, await makeProject(page, 'E2E js item pages', cfg));
    check(job.status === 'completed', `job ${job.status}: ${job.lastError}`);
    check(job.detailMode === 'browser', `expected a switch to browser tabs, mode is ${job.detailMode}`);
    check(logs.some((l) => /built by JavaScript/.test(l.message)), 'switch was not logged');
    const missing = records.filter((r) => !/^SS-\d{4}$/.test(r.data.SKU ?? ''));
    check(records.length === 6 && !missing.length, `${missing.length} of ${records.length} records lack the SKU`);
    return '6 records; fast mode switched to browser tabs';
  },

  async changesAndAlerts(page, origin) {
    const { cfg } = await configFromAnalysis(page, `${origin}/products`);
    cfg.limits.maxPages = 1;
    const price = fieldOf(cfg, (f) => f.type === 'price');
    cfg.alerts = { enabled: true, onNew: false, onChange: true, field: price, direction: 'down' };
    const project = await makeProject(page, 'E2E changes', cfg);
    setPriceBump(0);
    const first = await runProject(page, project);
    check(first.job.recordsAdded === PER_PAGE, `first run added ${first.job.recordsAdded}`);
    setPriceBump(5);
    try {
      const second = await runProject(page, project);
      const expected = Array.from({ length: PER_PAGE }, (_, i) => i + 1).filter((id) => id % 3 === 0).length;
      check(second.job.recordsAdded === 0, `second run added ${second.job.recordsAdded} duplicates`);
      check(second.job.recordsUpdated === expected, `second run updated ${second.job.recordsUpdated}, expected ${expected}`);
      const changed = second.records.filter((r) => r.changedJobId === second.job.id);
      check(changed.length === expected && changed.every((r) => r.changes?.some((c) => c.field === price && Number(c.to) < Number(c.from))), 'price drops were not recorded');
      check(second.job.summary?.matched === expected, `alert matched ${second.job.summary?.matched}`);
      check(second.logs.some((l) => /^Alert: /.test(l.message)), 'no alert was raised');
      check(changed.some((r) => r.data[price] === (Number(product(3).price)).toString()), 'stored price did not update');
      return `${expected} price drops tracked and alerted`;
    } finally {
      setPriceBump(0);
    }
  },

  async dashboardScreens(page) {
    const projects = await page.eval(`(async () => { const d = await __e2e.db(); const v = await __e2e.req(d.transaction('projects').objectStore('projects').getAll()); d.close(); return v; })()`);
    const changed = projects.find((p) => p.name === 'E2E changes') ?? projects[0];
    check(changed, 'run the other scenarios first');
    await page.send('Runtime.enable');
    const errors = [];
    page.ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    });
    const visit = async (hash, wanted) => {
      await page.eval(`location.hash = ${JSON.stringify(hash)}; true`);
      for (let i = 0; i < 20; i++) {
        await sleep(250);
        const text = await page.eval('document.body.innerText');
        if (wanted.every((w) => text.includes(w))) return text;
      }
      throw new Error(`${hash} did not show: ${wanted.join(', ')}`);
    };
    await visit(`#/projects/${changed.id}`, ['Item pages', 'Show a Chrome notification after a run']);
    const results = await visit(`#/results/${changed.id}/changed`, ['New or changed in last run', 'Last change']);
    const rowsShown = await page.eval("document.querySelectorAll('tbody tr').length");
    check(!/^\s*0 of/m.test(results) && rowsShown > 0, 'changed-only view is empty');
    check(!errors.length, `page errors: ${errors.join(' | ')}`);
    return `editor and Results render; changed-only view shows ${rowsShown} rows`;
  },
};

async function checkSite(page, url) {
  const t = Date.now();
  try {
    const { cfg, candidate, analysis } = await configFromAnalysis(page, url);
    console.log(`\n${url}\n  list: "${candidate.label}" ${candidate.count} items, ${cfg.fields.length} fields, pagination: ${analysis.pagination.mode}`);
    cfg.limits.maxPages = 1;
    const preview = await bg(page, { type: 'preview', config: cfg });
    console.log(`  preview: ${preview.itemCount} items, ${preview.records.length} rows`);
    for (const c of preview.coverage) console.log(`    ${c.filled === c.total ? '✓' : c.filled === 0 ? '✗' : '~'} ${c.field}: ${c.filled}/${c.total}  e.g. ${JSON.stringify((preview.records.find((r) => r[c.field])?.[c.field] ?? '').slice(0, 60))}`);
    const link = fieldOf(cfg, (f) => f.type === 'url' || f.source === 'href');
    if (link) {
      const found = await bg(page, { type: 'detail:analyze', config: { ...cfg, detail: { ...cfg.detail, enabled: true, linkField: link } } });
      console.log(`  item page ${found.link}\n    ${found.fields.length} fields: ${found.fields.map((f) => `${f.name}=${JSON.stringify((found.sample[f.name] ?? '').slice(0, 40))}`).join(', ')}`);
    }
    if (flag('job') && link) {
      const found = await bg(page, { type: 'detail:analyze', config: { ...cfg, detail: { ...cfg.detail, enabled: true, linkField: link } } });
      const jobCfg = { ...cfg, limits: { ...defaultConfig().limits, maxPages: 1, maxRecords: 10000 }, detail: { ...cfg.detail, enabled: true, linkField: link, fields: found.fields } };
      const started = Date.now();
      const { job, records } = await runProject(page, await makeProject(page, `Site ${url}`, jobCfg), 1800000);
      const secs = (Date.now() - started) / 1000;
      console.log(`  job: ${job.status}, ${records.length} records, ${job.detailVisited ?? 0} item pages in ${secs.toFixed(0)}s (${(secs / Math.max(1, job.detailVisited ?? 1)).toFixed(1)}s per item)`);
      if (flag('out')) await writeFile(flag('out'), JSON.stringify({ cfg: jobCfg, job, records, secs }));
    }
    const empty = preview.coverage.filter((c) => c.filled === 0).length;
    results.push({ name: url, ok: preview.records.length > 0, note: '', ms: Date.now() - t });
    if (empty) console.log(`  note: ${empty} field(s) never filled`);
  } catch (e) {
    results.push({ name: url, ok: false, note: e.message, ms: Date.now() - t });
    console.log(`\n${url}\n  ✗ ${e.message}`);
  }
}

async function runScenarios(page, origin) {
  for (const [name, fn] of Object.entries(scenarios)) {
    if (only.length && !only.includes(name)) continue;
    const t = Date.now();
    try {
      const note = await fn(page, origin);
      results.push({ name, ok: true, note, ms: Date.now() - t });
      console.log(`  ✓ ${name} (${((Date.now() - t) / 1000).toFixed(1)}s) ${note}`);
    } catch (e) {
      results.push({ name, ok: false, note: e.message, ms: Date.now() - t });
      console.log(`  ✗ ${name}: ${e.message}`);
    }
  }
}

console.log('SmartScrape end-to-end tests (real Chromium, built dist/)');
main()
  .then(() => {
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n${results.length - failed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
