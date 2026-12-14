import { Logs, Projects } from '../shared/db';
import type { BgRequest } from '../shared/messages';
import { PICKER_KEY_PREFIX, toEnvelope } from '../shared/messages';
import { resolveSitemap } from '../shared/sitemap';
import { analyzeDetailFor, analyzeTab, analyzeUrl, controlJob, createJob, deleteProject, previewConfig, pump, recover } from './engine';
import { createWorkerTab, ensureInjected, navigate, sendToTab } from './tabs';

const SCHEDULE_PREFIX = 'schedule:';
const WATCHDOG = 'watchdog';

async function syncSchedules(): Promise<void> {
  const projects = await Projects.list();
  const alarms = await chrome.alarms.getAll();
  const wanted = new Map(projects.filter((p) => p.config.schedule.enabled).map((p) => [SCHEDULE_PREFIX + p.id, Math.max(15, p.config.schedule.intervalMinutes)]));
  for (const a of alarms) {
    if (!a.name.startsWith(SCHEDULE_PREFIX)) continue;
    const period = wanted.get(a.name);
    if (period === undefined || a.periodInMinutes !== period) await chrome.alarms.clear(a.name);
  }
  const existing = new Set((await chrome.alarms.getAll()).map((a) => a.name));
  for (const [name, period] of wanted) {
    if (!existing.has(name)) await chrome.alarms.create(name, { delayInMinutes: period, periodInMinutes: period });
  }
}

async function focusDashboard(hash = ''): Promise<void> {
  const base = chrome.runtime.getURL('dashboard.html');
  const url = hash ? `${base}#${hash.replace(/^#/, '')}` : base;
  const contexts = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB] });
  const ctx = contexts.find((c) => c.documentUrl?.startsWith(base) && c.tabId !== undefined && c.tabId >= 0);
  if (ctx) {
    await chrome.tabs.update(ctx.tabId, hash ? { active: true, url } : { active: true });
    if (ctx.windowId !== undefined && ctx.windowId >= 0) await chrome.windows.update(ctx.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}

async function startPicker(projectId: string, url?: string, tabId?: number): Promise<{ started: boolean }> {
  const project = await Projects.get(projectId);
  if (!project) throw new Error('Project not found');
  let target = tabId;
  if (target === undefined) {
    const startUrl = url || project.config.startUrl || project.config.urls[0];
    if (!startUrl) throw new Error('Set a start URL first');
    target = (await createWorkerTab('tab', true)).tabId;
    await navigate(target, startUrl, project.config.limits.pageTimeoutMs);
  }
  const tab = await chrome.tabs.update(target, { active: true });
  if (tab?.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true });
  await ensureInjected(target);
  await sendToTab(target, { type: 'waitReady', itemSelector: '', timeoutMs: 5000 }, 15000);
  const c = project.config;
  return sendToTab(target, {
    type: 'picker:start',
    projectId,
    itemSelector: c.extractionMode === 'visual' ? c.itemSelector : undefined,
    fields: c.extractionMode === 'visual' ? c.fields : undefined,
    nextSelector: c.pagination.mode === 'next' ? c.pagination.nextSelector : undefined,
  });
}

async function handle(msg: BgRequest): Promise<unknown> {
  switch (msg.type) {
    case 'job:start':
      return createJob(msg.projectId, 'manual');
    case 'job:pause':
      return controlJob(msg.jobId, 'pause');
    case 'job:resume':
      return controlJob(msg.jobId, 'resume');
    case 'job:stop':
      return controlJob(msg.jobId, 'stop');
    case 'analyze:url':
      return analyzeUrl(msg.url);
    case 'analyze:tab':
      return analyzeTab(msg.tabId);
    case 'preview':
      return previewConfig(msg.config);
    case 'detail:analyze':
      return analyzeDetailFor(msg.config, msg.url);
    case 'picker:start':
      return startPicker(msg.projectId, msg.url, msg.tabId);
    case 'picker:result': {
      const r = msg.result;
      const project = await Projects.get(r.projectId);
      if (project) {
        project.config.extractionMode = 'visual';
        project.config.itemSelector = r.itemSelector;
        project.config.fields = r.fields;
        if (!project.config.startUrl) project.config.startUrl = r.url;
        if (r.nextSelector) project.config.pagination = { ...project.config.pagination, mode: 'next', nextSelector: r.nextSelector };
        project.updatedAt = Date.now();
        await Projects.put(project);
        await Logs.add('info', `Visual selection saved: ${r.fields.length} field(s)`, { projectId: project.id, url: r.url });
      }
      await chrome.storage.local.set({ [PICKER_KEY_PREFIX + r.projectId]: { ...r, ts: Date.now() } });
      await focusDashboard(`/projects/${r.projectId}`);
      return { saved: true };
    }
    case 'picker:cancel':
      return { cancelled: true };
    case 'project:delete':
      await deleteProject(msg.projectId);
      await syncSchedules();
      return { deleted: true };
    case 'schedule:sync':
      await syncSchedules();
      return { ok: true };
    case 'sitemap:resolve':
      return resolveSitemap(msg.url, msg.filter, msg.limit);
    case 'open:dashboard':
      await focusDashboard(msg.hash);
      return { ok: true };
    default:
      throw new Error(`Unknown request ${(msg as { type: string }).type}`);
  }
}

chrome.runtime.onMessage.addListener((msg: BgRequest & { target?: string }, _sender, sendResponse) => {
  if (!msg || msg.target === 'content') return false;
  return toEnvelope(handle(msg), sendResponse);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === WATCHDOG) {
    void recover();
    return;
  }
  if (alarm.name.startsWith(SCHEDULE_PREFIX)) {
    const projectId = alarm.name.slice(SCHEDULE_PREFIX.length);
    void createJob(projectId, 'schedule').catch((e: unknown) =>
      Logs.add('warn', `Scheduled run skipped: ${e instanceof Error ? e.message : String(e)}`, { projectId }),
    );
  }
});

chrome.notifications?.onClicked.addListener((id) => {
  const m = id.match(/^job:[^:]+:(.+)$/);
  if (m) void focusDashboard(`/results/${m[1]}/changed`);
  void chrome.notifications.clear(id);
});

async function boot(): Promise<void> {
  await chrome.alarms.create(WATCHDOG, { periodInMinutes: 1 });
  await syncSchedules();
  await recover();
}

chrome.runtime.onInstalled.addListener(() => void boot());
chrome.runtime.onStartup.addListener(() => void boot());
void recover().then(pump);
