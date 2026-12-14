import { Jobs, Logs, Projects, Records, getSettings } from '../shared/db';
import { uid } from '../shared/defaults';
import type { PreviewResult } from '../shared/messages';
import { isAllowed, parseRobots, type RobotsRules } from '../shared/robots';
import { resolveSitemap } from '../shared/sitemap';
import { addFieldStats, coverageNotes } from '../shared/quality';
import { addToSummary, alertText } from '../shared/alerts';
import type { DetailAnalysis, Job, LogLevel, PageCursor, ProjectConfig, RawExtraction, RecordRow } from '../shared/types';
import { SOURCE_KEY, keyFieldsFor, keySignature, processRecord, recordKey } from '../shared/validate';
import { allFields, detailOn } from '../shared/defaults';
import {
  closeWorker,
  createWorkerTab,
  ensureInjected,
  inject,
  keepAliveSleep,
  navigate,
  sendToTab,
  sleep,
  tabExists,
  waitForNavigationStart,
  waitForTabComplete,
} from './tabs';

type Control = { control: 'run' | 'pause' | 'stop'; done: Promise<void> };
const running = new Map<string, Control>();
const BLOCKED_MSG = 'This site is showing a bot-protection or CAPTCHA page (for example Cloudflare "Just a moment"). SmartScrape does not bypass it. Open the site in a normal tab, complete the check, then run again; if the site keeps blocking automated access, it cannot be scraped with this tool.';
const robotsCache = new Map<string, RobotsRules | null>();

const ACTIVE: Job['status'][] = ['queued', 'running', 'paused'];

function log(level: LogLevel, message: string, job?: Pick<Job, 'id' | 'projectId'>, url?: string) {
  return Logs.add(level, message, { jobId: job?.id, projectId: job?.projectId, url }).catch(() => undefined);
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export async function initialQueue(cfg: ProjectConfig): Promise<string[]> {
  if (cfg.sourceMode === 'list') {
    const seen = new Set<string>();
    for (const raw of cfg.urls) {
      const u = raw.trim();
      if (/^https?:\/\//i.test(u)) seen.add(u);
    }
    return Array.from(seen);
  }
  if (cfg.sourceMode === 'sitemap') {
    if (!cfg.sitemapUrl) throw new Error('Sitemap URL is empty');
    return resolveSitemap(cfg.sitemapUrl, cfg.sitemapFilter, Math.max(1, cfg.limits.maxPages));
  }
  if (cfg.pagination.mode === 'urlPattern' && cfg.pagination.urlPattern?.includes('{page}')) {
    const start = cfg.pagination.startPage ?? 1;
    return Array.from({ length: Math.max(1, cfg.limits.maxPages) }, (_, i) => cfg.pagination.urlPattern!.replace(/\{page\}/g, String(start + i)));
  }
  if (!/^https?:\/\//i.test(cfg.startUrl)) throw new Error('Start URL must begin with http:// or https://');
  return [cfg.startUrl];
}

async function robotsFor(url: string): Promise<RobotsRules | null> {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return null;
  }
  if (robotsCache.has(origin)) return robotsCache.get(origin)!;
  let rules: RobotsRules | null = null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const r = await fetch(`${origin}/robots.txt`, { credentials: 'omit', signal: ctrl.signal });
    clearTimeout(t);
    if (r.ok) rules = parseRobots(await r.text());
  } catch {
    rules = null;
  }
  robotsCache.set(origin, rules);
  return rules;
}

async function fetchDetail(tabId: number, url: string, cfg: ProjectConfig): Promise<Record<string, string>> {
  const fields = cfg.detail?.fields ?? [];
  await navigate(tabId, url, cfg.limits.pageTimeoutMs);
  await inject(tabId);
  const ready = await sendToTab(tabId, { type: 'waitReady', itemSelector: '', timeoutMs: Math.min(12000, cfg.limits.pageTimeoutMs) }, cfg.limits.pageTimeoutMs + 5000);
  if (ready.blocked) throw new Error(BLOCKED_MSG);
  const raw = await sendToTab(tabId, { type: 'extract', itemSelector: '', fields }, 30000);
  return processRecord(raw.records[0] ?? {}, fields, raw.url || url).data;
}

export async function processBatch(raw: RawExtraction, cfg: ProjectConfig, projectId: string, jobId: string) {
  const rows: RecordRow[] = [];
  let invalid = 0;
  let dropped = 0;
  for (const r of raw.records) {
    const p = processRecord(r, cfg.fields, raw.url);
    if (p.dropReason) {
      if (p.dropReason !== 'empty record') invalid++;
      dropped++;
      continue;
    }
    if (p.invalidFields.length) invalid++;
    const hash = cfg.dedupe.enabled ? await recordKey(p.data, keyFieldsFor(cfg), raw.url) : uid('u_');
    rows.push({ projectId, jobId, hash, data: p.data, sourceUrl: raw.url, createdAt: Date.now() });
  }
  return { rows, invalid, dropped };
}

function fingerprint(rec: Record<string, string> | undefined): string {
  return rec ? JSON.stringify(rec).slice(0, 2000) : '';
}

export function unseenRecords(records: Record<string, string>[], cursor: PageCursor | undefined): { fresh: Record<string, string>[]; cursor: PageCursor } {
  const next = { count: records.length, last: fingerprint(records[records.length - 1]) };
  if (!cursor || cursor.count === 0 || records.length < cursor.count) return { fresh: records, cursor: next };
  if (fingerprint(records[cursor.count - 1]) !== cursor.last) return { fresh: records, cursor: next };
  return { fresh: records.slice(cursor.count), cursor: next };
}

function computeProgress(job: Job, cfg: ProjectConfig): number {
  const parts: number[] = [];
  if (cfg.limits.maxRecords > 0) parts.push(job.recordsAdded / cfg.limits.maxRecords);
  if (cfg.sourceMode !== 'single' || cfg.pagination.mode === 'urlPattern') {
    const total = job.pagesVisited + job.queue.length;
    if (total > 0) parts.push(job.pagesVisited / total);
  } else if (cfg.pagination.mode === 'scroll') {
    parts.push(job.stepsOnPage / Math.max(1, cfg.pagination.maxScrolls ?? 20));
  } else if (cfg.pagination.mode !== 'none') {
    parts.push(job.pagesVisited / Math.max(1, cfg.limits.maxPages));
  }
  return Math.min(1, Math.max(0, ...parts));
}

export async function createJob(projectId: string, trigger: Job['trigger']): Promise<Job> {
  const project = await Projects.get(projectId);
  if (!project) throw new Error('Project not found');
  if (!project.config.fields.some((f) => f.enabled)) throw new Error('Add at least one enabled field before starting');
  const existing = (await Jobs.forProject(projectId)).find((j) => ACTIVE.includes(j.status));
  if (existing) throw new Error(`This project already has an active task (${existing.status})`);
  const job: Job = {
    id: uid('j_'),
    projectId,
    projectName: project.name,
    status: 'queued',
    trigger,
    createdAt: Date.now(),
    queue: [],
    visited: [],
    currentUrl: project.config.startUrl,
    onPage: false,
    initialized: false,
    consecutiveEmpty: 0,
    pagesVisited: 0,
    stepsOnPage: 0,
    recordsAdded: 0,
    duplicates: 0,
    invalid: 0,
    errors: 0,
    progress: 0,
  };
  await Jobs.put(job);
  await log('info', `Task queued (${trigger})`, job);
  void pump();
  return job;
}

let pumping = false;
export async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    const settings = await getSettings();
    const queued = await Jobs.byStatus('queued');
    for (const j of queued) {
      if (running.size >= Math.max(1, settings.maxConcurrentJobs)) break;
      if (!running.has(j.id)) void runJob(j.id);
    }
  } finally {
    pumping = false;
  }
}

export async function recover(): Promise<void> {
  const stale = (await Jobs.byStatus('running')).filter((j) => !running.has(j.id));
  for (const j of stale) {
    j.status = 'queued';
    await Jobs.put(j);
    await log('warn', 'Task was interrupted (browser or service worker restarted). Resuming from the last saved page.', j);
  }
  await pump();
}

export async function controlJob(jobId: string, action: 'pause' | 'resume' | 'stop'): Promise<void> {
  const job = await Jobs.get(jobId);
  if (!job) throw new Error('Task not found');
  const ctrl = running.get(jobId);
  if (action === 'resume') {
    if (job.status !== 'paused' && job.status !== 'failed' && job.status !== 'stopped') return;
    job.status = 'queued';
    job.finishedAt = undefined;
    await Jobs.put(job);
    await log('info', 'Task resumed', job);
    await pump();
    return;
  }
  if (ctrl) {
    ctrl.control = action;
    await log('info', action === 'pause' ? 'Pause requested; finishing current page' : 'Stop requested; finishing current page', job);
    return;
  }
  if (action === 'pause' && job.status === 'queued') {
    job.status = 'paused';
    await Jobs.put(job);
  } else if (action === 'stop' && ACTIVE.includes(job.status)) {
    job.status = 'stopped';
    job.finishedAt = Date.now();
    await Jobs.put(job);
    await closeWorker(job.tabId, job.windowId);
    await log('info', 'Task stopped', job);
  }
}

async function runJob(jobId: string): Promise<void> {
  if (running.has(jobId)) return;
  let finish!: () => void;
  const ctrl: Control = { control: 'run', done: new Promise<void>((r) => (finish = r)) };
  running.set(jobId, ctrl);
  let job = await Jobs.get(jobId);
  try {
    if (!job) return;
    await loop(job, ctrl);
  } catch (e) {
    job = (await Jobs.get(jobId)) ?? job;
    if (job && !(await Projects.get(job.projectId))) {
      await Jobs.remove(job.id);
      await closeWorker(job.tabId, job.windowId);
    } else if (job) {
      job.status = 'failed';
      job.lastError = errMsg(e);
      job.errors++;
      job.finishedAt = Date.now();
      await Jobs.put(job);
      await log('error', `Task failed: ${errMsg(e)}`, job);
      const settings = await getSettings();
      if (settings.closeTabWhenDone) {
        await closeWorker(job.detailTabId);
        await closeWorker(job.tabId, job.windowId);
      }
    }
  } finally {
    running.delete(jobId);
    finish();
    void pump();
  }
}

export async function deleteProject(projectId: string): Promise<void> {
  for (const j of await Jobs.forProject(projectId)) {
    const ctrl = running.get(j.id);
    if (!ctrl) continue;
    ctrl.control = 'stop';
    await ctrl.done;
    const latest = (await Jobs.get(j.id)) ?? j;
    await closeWorker(latest.detailTabId);
    await closeWorker(latest.tabId, latest.windowId);
  }
  await Projects.remove(projectId);
}

async function loop(job: Job, ctrl: Control): Promise<void> {
  const project = await Projects.get(job.projectId);
  if (!project) throw new Error('Project was deleted');
  const cfg = project.config;
  const settings = await getSettings();
  const save = async () => {
    job.progress = computeProgress(job, cfg);
    await Jobs.put(job);
  };

  job.status = 'running';
  job.startedAt ??= Date.now();
  job.lastError = undefined;
  await save();
  project.lastRunAt = Date.now();
  const sig = keySignature(cfg);
  if (cfg.dedupe.enabled && project.keySig !== sig) {
    const keys = keyFieldsFor(cfg);
    const { merged } = await Records.rehash(project.id, (r) => recordKey(r.data, keys, r.sourceUrl));
    await log('info', `Records are now matched by ${keys.length ? keys.map((k) => (k === '__source' ? 'page URL' : `"${k}"`)).join(' + ') : 'all columns'}${merged ? `; merged ${merged} older duplicate row(s)` : ''}`, job);
  }
  project.keySig = sig;
  await Projects.put(project);
  const seenThisRun = new Set<string>();

  if (!job.initialized) {
    job.queue = await initialQueue(cfg);
    job.initialized = true;
    job.totalEstimate = job.queue.length;
    await log('info', `Starting with ${job.queue.length} URL(s)`, job);
    if (cfg.sourceMode !== 'single' && job.queue.length > cfg.limits.maxPages) {
      await log('warn', `Queue has ${job.queue.length} URLs but the page limit is ${cfg.limits.maxPages}; extra URLs will be skipped`, job);
    }
    await save();
  }

  let tabReady = await tabExists(job.tabId);
  if (tabReady && job.onPage) {
    try {
      await ensureInjected(job.tabId!);
    } catch {
      tabReady = false;
    }
  }
  if (!tabReady) {
    const w = await createWorkerTab(settings.workerMode);
    job.tabId = w.tabId;
    job.windowId = w.windowId;
    if (job.onPage && job.currentUrl) {
      job.queue.unshift(job.currentUrl);
      job.visited = job.visited.filter((u) => u !== job.currentUrl);
      job.onPage = false;
    }
    await save();
  }
  const visited = new Set(job.visited);
  const tabId = () => job.tabId!;

  const loadPage = async (url: string): Promise<boolean> => {
    for (let attempt = 0; attempt <= cfg.limits.retries; attempt++) {
      try {
        if (!(await tabExists(job.tabId))) {
          const w = await createWorkerTab(settings.workerMode);
          job.tabId = w.tabId;
          job.windowId = w.windowId;
        }
        const tab = await navigate(tabId(), url, cfg.limits.pageTimeoutMs);
        await inject(tabId());
        const ready = await sendToTab(tabId(), { type: 'waitReady', itemSelector: cfg.itemSelector, timeoutMs: Math.min(15000, cfg.limits.pageTimeoutMs) }, cfg.limits.pageTimeoutMs + 5000);
        if (ready.blocked) throw new Error(BLOCKED_MSG);
        job.currentUrl = tab.url ?? url;
        job.onPage = true;
        return true;
      } catch (e) {
        job.errors++;
        job.lastError = errMsg(e);
        const final = attempt === cfg.limits.retries;
        await log(final ? 'error' : 'warn', `${final ? 'Giving up on page' : `Retry ${attempt + 1}/${cfg.limits.retries}`}: ${errMsg(e)}`, job, url);
        if (/No access to this page/.test(errMsg(e)) || errMsg(e) === BLOCKED_MSG) throw e;
        if (!final) await keepAliveSleep(2000 * (attempt + 1));
      }
    }
    return false;
  };

  const extract = async (): Promise<RawExtraction> => {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= cfg.limits.retries; attempt++) {
      try {
        return await sendToTab(tabId(), { type: 'extract', itemSelector: cfg.itemSelector, fields: cfg.fields }, 30000);
      } catch (e) {
        lastErr = e;
        await sleep(1000 * (attempt + 1));
        await ensureInjected(tabId()).catch(() => undefined);
      }
    }
    throw lastErr;
  };

  const politeDelay = async (url: string) => {
    const crawl = cfg.respectRobots ? ((await robotsFor(url))?.crawlDelay ?? 0) * 1000 : 0;
    const min = Math.max(cfg.limits.delayMinMs, crawl);
    const max = Math.max(min, cfg.limits.delayMaxMs);
    await keepAliveSleep(min + Math.random() * (max - min));
  };

  const labelField = allFields(cfg).find((f) => f.enabled && /^(title|name|heading|product)\b/i.test(f.name)) ?? allFields(cfg).find((f) => f.enabled && f.type === 'text');
  const recordLabel = (d: Record<string, string>) => (labelField ? d[labelField.name] : '') || Object.values(d).find(Boolean) || 'Item';

  let detailBlocked = false;
  let detailCapLogged = false;
  const enrichWithDetails = async (rows: RecordRow[]) => {
    const d = cfg.detail!;
    const detailNames = d.fields.filter((f) => f.enabled).map((f) => f.name);
    const listingNames = new Set(cfg.fields.filter((f) => f.enabled).map((f) => f.name));
    const keys = keyFieldsFor(cfg);
    const keysFromListing = keys.every((k) => k === SOURCE_KEY || listingNames.has(k));
    const todo: { r: RecordRow; link: string }[] = [];
    for (const r of rows) {
      const link = r.data[d.linkField] ?? '';
      if (!/^https?:\/\//i.test(link)) continue;
      if ((job.detailVisited ?? 0) + todo.length >= d.maxPerRun) {
        if (!detailCapLogged) await log('warn', `Item page limit reached (${d.maxPerRun} per run); remaining items keep list data only`, job);
        detailCapLogged = true;
        break;
      }
      if (d.onlyNew && cfg.dedupe.enabled && keysFromListing) {
        const known = await Records.getByHash(job.projectId, r.hash);
        if (known && detailNames.some((n) => known.data[n])) continue;
      }
      if (cfg.respectRobots) {
        const rules = await robotsFor(link);
        if (rules && !isAllowed(rules, link)) continue;
      }
      todo.push({ r, link });
    }
    const filled = (data: Record<string, string>) => detailNames.some((n) => data[n]);
    const viaBrowser = async (link: string) => {
      if (!(await tabExists(job.detailTabId))) job.detailTabId = (await createWorkerTab('tab', false, job.windowId)).tabId;
      return fetchDetail(job.detailTabId!, link, cfg);
    };
    const onError = async (e: unknown, link: string) => {
      job.errors++;
      await log('warn', `Item page skipped: ${errMsg(e)}`, job, link);
      if (/No access to this page/.test(errMsg(e))) throw e;
      if (errMsg(e) === BLOCKED_MSG) {
        detailBlocked = true;
        await log('warn', 'Item pages show bot protection; continuing with list data only for this run', job);
      }
    };
    let slow = todo;
    if ((job.detailMode ?? d.mode ?? 'fast') === 'fast' && todo.length) {
      const origin = new URL(job.currentUrl || cfg.startUrl).origin;
      const fast = todo.filter((t) => new URL(t.link).origin === origin);
      slow = todo.filter((t) => new URL(t.link).origin !== origin);
      const crawlMs = cfg.respectRobots && fast.length ? ((await robotsFor(fast[0].link))?.crawlDelay ?? 0) * 1000 : 0;
      const concurrency = crawlMs > 0 ? 1 : Math.max(1, Math.min(8, d.concurrency ?? 4));
      const empties: { r: RecordRow; link: string }[] = [];
      for (let i = 0; i < fast.length && !detailBlocked; i += 12) {
        if (ctrl.control !== 'run') return;
        const chunk = fast.slice(i, i + 12);
        const res = await sendToTab(tabId(), { type: 'fetchDetails', urls: chunk.map((c) => c.link), fields: d.fields, concurrency, gapMs: crawlMs, timeoutMs: cfg.limits.pageTimeoutMs }, Math.ceil(chunk.length / concurrency) * (cfg.limits.pageTimeoutMs + crawlMs) + 30000);
        for (let k = 0; k < chunk.length; k++) {
          const f = res[k];
          if (f.ok) {
            const data = processRecord(f.raw ?? {}, d.fields, f.finalUrl ?? f.url).data;
            if (filled(data)) {
              Object.assign(chunk[k].r.data, data);
              job.detailVisited = (job.detailVisited ?? 0) + 1;
              if (!job.detailMode) job.detailMode = 'fast';
            } else empties.push(chunk[k]);
          } else if (f.blocked) {
            await onError(new Error(BLOCKED_MSG), f.url);
          } else if (f.status === 429 || f.status === 503) {
            slow.push(chunk[k]);
          } else await onError(new Error(f.error ?? 'Download failed'), f.url);
        }
      }
      if (empties.length && job.detailMode !== 'fast') {
        let trial: Record<string, string> = {};
        try {
          trial = await viaBrowser(empties[0].link);
        } catch (e) {
          await onError(e, empties[0].link);
        }
        if (filled(trial)) {
          job.detailMode = 'browser';
          await log('info', 'Item pages are built by JavaScript on this site; opening them in a browser tab instead', job);
          Object.assign(empties[0].r.data, trial);
          job.detailVisited = (job.detailVisited ?? 0) + 1;
          slow.push(...empties.slice(1));
        } else {
          job.detailVisited = (job.detailVisited ?? 0) + empties.length;
          if (!job.detailMode) job.detailMode = 'fast';
        }
      } else job.detailVisited = (job.detailVisited ?? 0) + empties.length;
    }
    for (const { r, link } of slow) {
      if (ctrl.control !== 'run' || detailBlocked) break;
      try {
        Object.assign(r.data, await viaBrowser(link));
        job.detailVisited = (job.detailVisited ?? 0) + 1;
      } catch (e) {
        await onError(e, link);
      }
      await politeDelay(link);
    }
    if (cfg.dedupe.enabled && !keysFromListing) for (const r of rows) r.hash = await recordKey(r.data, keys, r.sourceUrl);
  };

  let finishedReason = '';
  let robotsSkipped = 0;
  while (true) {
    if (ctrl.control === 'stop') {
      job.status = 'stopped';
      finishedReason = 'Stopped by user';
      break;
    }
    if (ctrl.control === 'pause') {
      job.status = 'paused';
      await save();
      await log('info', 'Task paused', job);
      return;
    }
    if (cfg.limits.maxRecords > 0 && job.recordsAdded >= cfg.limits.maxRecords) {
      finishedReason = `Record limit reached (${cfg.limits.maxRecords})`;
      break;
    }

    if (!job.onPage) {
      if (job.pagesVisited >= cfg.limits.maxPages) {
        finishedReason = `Page limit reached (${cfg.limits.maxPages})`;
        break;
      }
      const url = job.queue.shift();
      if (!url) {
        finishedReason = 'All pages processed';
        break;
      }
      if (visited.has(url)) continue;
      if (cfg.respectRobots) {
        const rules = await robotsFor(url);
        if (rules && !isAllowed(rules, url)) {
          await log('warn', 'Skipped: disallowed by robots.txt. Turn off "Respect robots.txt" in the project to override.', job, url);
          robotsSkipped++;
          visited.add(url);
          continue;
        }
      }
      job.currentUrl = url;
      await save();
      const ok = await loadPage(url);
      visited.add(url);
      job.visited = Array.from(visited).slice(-5000);
      if (!ok) {
        await save();
        continue;
      }
      job.pagesVisited++;
      job.stepsOnPage = 0;
      job.consecutiveEmpty = 0;
      job.pageCursor = undefined;
    }

    const raw = await extract();
    const { fresh, cursor } = unseenRecords(raw.records, job.pageCursor);
    job.pageCursor = cursor;
    const { rows, invalid, dropped } = await processBatch({ ...raw, records: fresh }, cfg, job.projectId, job.id);
    if (detailOn(cfg)) await enrichWithDetails(rows);
    const remaining = cfg.limits.maxRecords > 0 ? cfg.limits.maxRecords - job.recordsAdded : Infinity;
    if (!(await Projects.get(job.projectId))) throw new Error('Project was deleted');
    const dedupeMode = cfg.dedupe.enabled ? (cfg.dedupe.mode ?? 'update') : 'skip';
    const { added, updated, duplicates, changes } = await Records.upsertMany(rows, { mode: dedupeMode, limit: Math.max(0, remaining), jobId: job.id });
    job.recordsAdded += added;
    job.recordsUpdated = (job.recordsUpdated ?? 0) + updated;
    job.summary = addToSummary(job.summary, cfg.alerts, added, changes, recordLabel);
    job.fieldStats = addFieldStats(job.fieldStats ?? {}, rows.map((r) => r.data), allFields(cfg).filter((f) => f.enabled).map((f) => f.name));
    job.duplicates += duplicates;
    job.invalid += invalid;
    let newThisRun = 0;
    for (const r of rows) {
      const k = cfg.dedupe.enabled ? r.hash : JSON.stringify(r.data);
      if (!seenThisRun.has(k)) {
        seenThisRun.add(k);
        newThisRun++;
      }
    }
    job.consecutiveEmpty = newThisRun === 0 ? job.consecutiveEmpty + 1 : 0;
    const seen = raw.itemCount - fresh.length;
    await log(
      raw.itemCount === 0 ? 'warn' : 'info',
      raw.itemCount === 0
        ? 'No matching items on this page. The page layout may differ or content did not load.'
        : `Found ${fresh.length} item(s)${seen > 0 ? ` (${seen} already read on this page)` : ''}: ${added} new, ${updated ? `${updated} changed, ` : ''}${duplicates} ${dedupeMode === 'update' ? 'unchanged' : 'duplicate(s)'}${invalid ? `, ${invalid} with validation issues` : ''}${dropped > 0 ? `, ${dropped} empty/incomplete skipped` : ''}`,
      job,
      raw.url,
    );
    job.currentUrl = raw.url || job.currentUrl;
    job.onPage = false;
    await save();

    if (cfg.limits.maxRecords > 0 && job.recordsAdded >= cfg.limits.maxRecords) continue;
    if (ctrl.control !== 'run') continue;

    const mode = cfg.sourceMode === 'single' ? cfg.pagination.mode : 'none';
    if (mode === 'next' && job.pagesVisited < cfg.limits.maxPages) {
      const info = await sendToTab(tabId(), { type: 'findNext', selector: cfg.pagination.nextSelector, mode: 'next' });
      if (!info.found || info.disabled) {
        await log('info', 'No further "next page" control found; pagination finished', job);
      } else if (info.href) {
        if (!visited.has(info.href) && !job.queue.includes(info.href)) job.queue.unshift(info.href);
        else await log('info', 'Next page link points to an already visited page; pagination finished', job);
      } else if (job.consecutiveEmpty >= 2) {
        await log('info', 'Next button produced no new records twice; pagination finished', job);
      } else {
        const navStarted = waitForNavigationStart(tabId(), 2500);
        await sendToTab(tabId(), { type: 'click', selector: cfg.pagination.nextSelector, mode: 'next' });
        if (await navStarted) {
          const tab = await waitForTabComplete(tabId(), cfg.limits.pageTimeoutMs);
          await inject(tabId());
          job.currentUrl = tab.url ?? job.currentUrl;
        }
        await sendToTab(tabId(), { type: 'waitReady', itemSelector: cfg.itemSelector, timeoutMs: 10000 }, 20000);
        job.pagesVisited++;
        job.pageCursor = undefined;
        job.onPage = true;
      }
    } else if (mode === 'loadMore') {
      if (job.stepsOnPage < cfg.limits.maxPages - 1 && job.consecutiveEmpty < 2) {
        const info = await sendToTab(tabId(), { type: 'findNext', selector: cfg.pagination.nextSelector, mode: 'loadMore' });
        if (info.found && !info.disabled) {
          const clicked = await sendToTab(tabId(), { type: 'click', selector: cfg.pagination.nextSelector, mode: 'loadMore', itemSelector: cfg.itemSelector, timeoutMs: 12000 }, 30000);
          if (clicked.grew === false) await log('warn', '"Load more" was clicked but no new items appeared within 12 s', job);
          else if (!cfg.itemSelector.trim()) await sendToTab(tabId(), { type: 'waitReady', itemSelector: cfg.itemSelector, timeoutMs: 10000 }, 20000);
          job.stepsOnPage++;
          job.onPage = true;
        } else await log('info', '"Load more" button no longer available; finished', job);
      }
    } else if (mode === 'scroll') {
      if (job.stepsOnPage < (cfg.pagination.maxScrolls ?? 20) && job.consecutiveEmpty < 3) {
        const r = await sendToTab(tabId(), { type: 'scroll', itemSelector: cfg.itemSelector, timeoutMs: 8000 }, 30000);
        job.stepsOnPage++;
        if (r.grew) job.onPage = true;
        else await log('info', 'Scrolling loaded no more content; finished', job);
      }
    } else if (mode === 'urlPattern' && raw.itemCount === 0 && job.queue.length) {
      await log('info', 'Empty page reached; stopping URL-pattern pagination', job);
      job.queue = [];
    }

    await save();
    await politeDelay(job.currentUrl);
  }

  if (job.status !== 'stopped') job.status = 'completed';
  if (job.status === 'completed' && job.pagesVisited === 0) {
    job.status = 'failed';
    job.lastError = robotsSkipped > 0 ? 'Every page was skipped because robots.txt disallows it. Turn off "Respect robots.txt" for this project if you are allowed to scrape it.' : (job.lastError ?? 'No page could be opened. See History & logs for details.');
    finishedReason = job.lastError;
  }
  job.finishedAt = Date.now();
  job.progress = job.status === 'completed' ? 1 : job.progress;
  await Jobs.put(job);
  await log('info', `Task ${job.status}: ${finishedReason}. ${job.recordsAdded} new record(s), ${job.recordsUpdated ?? 0} changed, ${job.duplicates} already known, ${job.pagesVisited} page(s).`, job);
  for (const n of coverageNotes(job.fieldStats)) await log(n.level, `Field check: ${n.message}`, job);
  const alerts = cfg.alerts;
  const text = alerts?.enabled && job.status === 'completed' && job.summary ? alertText(job.projectName, alerts, job.summary) : null;
  if (text) {
    await notify(`job:${job.id}:${job.projectId}`, text.title, text.message).catch((e: unknown) => log('warn', `Could not show the alert: ${errMsg(e)}`, job));
    await log('info', `Alert: ${text.title}`, job);
  }
  if (settings.closeTabWhenDone) {
    await closeWorker(job.detailTabId);
    await closeWorker(job.tabId, job.windowId);
  }
  await Logs.prune(settings.keepLogs);
}

async function withTempTab<T>(url: string, timeoutMs: number, fn: (tabId: number) => Promise<T>): Promise<T> {
  const { tabId } = await createWorkerTab('tab', false);
  try {
    await navigate(tabId, url, timeoutMs);
    await inject(tabId);
    return await fn(tabId);
  } finally {
    await closeWorker(tabId);
  }
}

export async function analyzeUrl(url: string) {
  if (!/^https?:\/\//i.test(url)) throw new Error('Enter a URL starting with http:// or https://');
  return withTempTab(url, 30000, async (tabId) => {
    const ready = await sendToTab(tabId, { type: 'waitReady', itemSelector: '', timeoutMs: 8000 }, 20000);
    if (ready.blocked) throw new Error(BLOCKED_MSG);
    return sendToTab(tabId, { type: 'analyze' }, 60000);
  });
}

export async function analyzeTab(tabId: number) {
  await ensureInjected(tabId);
  return sendToTab(tabId, { type: 'analyze' }, 60000);
}

const PREVIEW_DETAILS = 3;

async function listingRows(cfg: ProjectConfig, tabId: number) {
  const ready = await sendToTab(tabId, { type: 'waitReady', itemSelector: cfg.itemSelector, timeoutMs: 12000 }, 25000);
  if (ready.blocked) throw new Error(BLOCKED_MSG);
  const raw = await sendToTab(tabId, { type: 'extract', itemSelector: cfg.itemSelector, fields: cfg.fields }, 30000);
  return { raw, ...(await processBatch(raw, cfg, 'preview', 'preview')) };
}

async function firstUrl(cfg: ProjectConfig): Promise<string> {
  const first = cfg.sourceMode === 'sitemap' ? (await resolveSitemap(cfg.sitemapUrl, cfg.sitemapFilter, 1))[0] : (await initialQueue(cfg))[0];
  if (!first) throw new Error('No URL to preview');
  return first;
}

export async function previewConfig(cfg: ProjectConfig): Promise<PreviewResult> {
  return withTempTab(await firstUrl(cfg), cfg.limits.pageTimeoutMs, async (tabId) => {
    const { raw, rows, invalid, dropped } = await listingRows(cfg, tabId);
    const listNames = cfg.fields.filter((f) => f.enabled).map((f) => f.name);
    let stats = addFieldStats({}, rows.map((r) => r.data), listNames);
    if (detailOn(cfg)) {
      const enriched = rows.filter((r) => /^https?:\/\//i.test(r.data[cfg.detail!.linkField] ?? '')).slice(0, PREVIEW_DETAILS);
      const detailNames = cfg.detail!.fields.filter((f) => f.enabled).map((f) => f.name);
      const filled = (data: Record<string, string>) => detailNames.some((n) => data[n]);
      const fast = (cfg.detail!.mode ?? 'fast') === 'fast' ? await sendToTab(tabId, { type: 'fetchDetails', urls: enriched.map((r) => r.data[cfg.detail!.linkField]), fields: cfg.detail!.fields, concurrency: 3, gapMs: 0, timeoutMs: 20000 }, 60000).catch(() => []) : [];
      for (const [i, r] of enriched.entries()) {
        const f = fast[i];
        const data = f?.ok ? processRecord(f.raw ?? {}, cfg.detail!.fields, f.finalUrl ?? f.url).data : {};
        if (filled(data)) {
          Object.assign(r.data, data);
          continue;
        }
        try {
          Object.assign(r.data, await fetchDetail(tabId, r.data[cfg.detail!.linkField], cfg));
        } catch {
          /* counted as empty below */
        }
      }
      stats = addFieldStats(stats, enriched.map((r) => r.data), cfg.detail!.fields.filter((f) => f.enabled).map((f) => f.name));
    }
    const names = allFields(cfg).filter((f) => f.enabled).map((f) => f.name);
    return { url: raw.url, itemCount: raw.itemCount, records: rows.slice(0, 25).map((r) => r.data), invalid, dropped, coverage: names.map((field) => ({ field, ...(stats[field] ?? { filled: 0, total: 0 }) })) };
  });
}

export async function analyzeDetailFor(cfg: ProjectConfig, url?: string): Promise<DetailAnalysis & { link: string }> {
  return withTempTab(url || (await firstUrl(cfg)), cfg.limits.pageTimeoutMs, async (tabId) => {
    let link = url ?? '';
    let listRow: Record<string, string> = {};
    if (!link) {
      const linkField = cfg.detail?.linkField;
      if (!linkField) throw new Error('Choose which link to follow first');
      const { rows } = await listingRows(cfg, tabId);
      const first = rows.find((r) => /^https?:\/\//i.test(r.data[linkField] ?? ''));
      link = first?.data[linkField] ?? '';
      listRow = first?.data ?? {};
      if (!link) throw new Error(`No item has a link in "${linkField}" on the first page`);
      await navigate(tabId, link, cfg.limits.pageTimeoutMs);
      await inject(tabId);
    }
    const ready = await sendToTab(tabId, { type: 'waitReady', itemSelector: '', timeoutMs: 12000 }, 25000);
    if (ready.blocked) throw new Error(BLOCKED_MSG);
    const a = await sendToTab(tabId, { type: 'analyzeDetail' }, 60000);
    const taken = new Set(cfg.fields.map((f) => f.name.toLowerCase()));
    const norm = (v: string) => v.trim().toLowerCase();
    const listValues = new Set(Object.values(listRow).filter(Boolean).map(norm));
    const listHasImage = cfg.fields.some((f) => f.enabled && f.type === 'image');
    const fields = a.fields.map((f) => {
      const value = a.sample[f.name] ?? '';
      const duplicate = (value && listValues.has(norm(value))) || (f.type === 'image' && listHasImage);
      const renamed = taken.has(f.name.toLowerCase()) ? { ...f, name: `${f.name} (page)` } : f;
      return duplicate ? { ...renamed, enabled: false } : renamed;
    });
    const sample: Record<string, string> = {};
    a.fields.forEach((f, i) => {
      for (const [k, v] of Object.entries(a.sample)) if (k === f.name || k.startsWith(`${f.name} `)) sample[k.replace(f.name, fields[i].name)] = v;
    });
    return { ...a, fields, sample, link };
  });
}

async function notify(id: string, title: string, message: string): Promise<void> {
  await chrome.notifications.create(id, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message, priority: 1 });
}

export function isRunning(jobId: string): boolean {
  return running.has(jobId);
}
