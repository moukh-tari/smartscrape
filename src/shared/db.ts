import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { DedupeMode, FieldChange, Job, LogEntry, LogLevel, Project, RecordRow, Settings, Template } from './types';
import { DEFAULT_SETTINGS } from './defaults';
import { canonicalKeyValue } from './validate';

interface SmartScrapeDB extends DBSchema {
  projects: { key: string; value: Project; indexes: { updatedAt: number } };
  jobs: { key: string; value: Job; indexes: { projectId: string; status: string; createdAt: number } };
  records: {
    key: number;
    value: RecordRow;
    indexes: { projectId: string; projectHash: [string, string]; jobId: string };
  };
  logs: { key: number; value: LogEntry; indexes: { ts: number; projectId: string; jobId: string } };
  templates: { key: string; value: Template };
}

export function diffRecord(before: Record<string, string>, after: Record<string, string>, at: number): FieldChange[] {
  const out: FieldChange[] = [];
  for (const k of Object.keys(after)) {
    const from = before[k] ?? '';
    const to = after[k] ?? '';
    if (from !== to && canonicalKeyValue(from) !== canonicalKeyValue(to)) out.push({ at, field: k, from, to });
  }
  return out;
}

export const VERSION_KEY = 'ss:version';
export const SETTINGS_KEY = 'ss:settings';

let dbPromise: Promise<IDBPDatabase<SmartScrapeDB>> | null = null;

export function db(): Promise<IDBPDatabase<SmartScrapeDB>> {
  if (!dbPromise) {
    dbPromise = openDB<SmartScrapeDB>('smartscrape', 1, {
      upgrade(d) {
        const p = d.createObjectStore('projects', { keyPath: 'id' });
        p.createIndex('updatedAt', 'updatedAt');
        const j = d.createObjectStore('jobs', { keyPath: 'id' });
        j.createIndex('projectId', 'projectId');
        j.createIndex('status', 'status');
        j.createIndex('createdAt', 'createdAt');
        const r = d.createObjectStore('records', { keyPath: 'id', autoIncrement: true });
        r.createIndex('projectId', 'projectId');
        r.createIndex('projectHash', ['projectId', 'hash'], { unique: true });
        r.createIndex('jobId', 'jobId');
        const l = d.createObjectStore('logs', { keyPath: 'id', autoIncrement: true });
        l.createIndex('ts', 'ts');
        l.createIndex('projectId', 'projectId');
        l.createIndex('jobId', 'jobId');
        d.createObjectStore('templates', { keyPath: 'id' });
      },
    });
  }
  return dbPromise;
}

export const RECORDS_VERSION_KEY = 'ss:version:records';

let bumpTimer: ReturnType<typeof setTimeout> | null = null;
let recordsChanged = false;
export function bumpVersion(immediate = false, records = false): void {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  if (records) recordsChanged = true;
  const run = () => {
    bumpTimer = null;
    const v = Date.now() + Math.random();
    const changes: Record<string, number> = { [VERSION_KEY]: v };
    if (recordsChanged) changes[RECORDS_VERSION_KEY] = v;
    recordsChanged = false;
    chrome.storage.local.set(changes).catch(() => undefined);
  };
  if (immediate) {
    if (bumpTimer) clearTimeout(bumpTimer);
    run();
    return;
  }
  if (!bumpTimer) bumpTimer = setTimeout(run, 250);
}

export async function getSettings(): Promise<Settings> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return DEFAULT_SETTINGS;
  const r = await chrome.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...((r[SETTINGS_KEY] as Partial<Settings>) ?? {}) };
}

export async function saveSettings(s: Settings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: s });
}

export const Projects = {
  async list(): Promise<Project[]> {
    const all = await (await db()).getAll('projects');
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async get(id: string): Promise<Project | undefined> {
    return (await db()).get('projects', id);
  },
  async put(p: Project): Promise<void> {
    await (await db()).put('projects', p);
    bumpVersion();
  },
  async remove(id: string): Promise<void> {
    const d = await db();
    await Records.clearProject(id);
    const tx = d.transaction(['projects', 'jobs'], 'readwrite');
    await tx.objectStore('projects').delete(id);
    let cur = await tx.objectStore('jobs').index('projectId').openCursor(id);
    while (cur) {
      await cur.delete();
      cur = await cur.continue();
    }
    await tx.done;
    bumpVersion(false, true);
  },
};

export const Jobs = {
  async list(limit = 200): Promise<Job[]> {
    const all = await (await db()).getAll('jobs');
    return all.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
  },
  async get(id: string): Promise<Job | undefined> {
    return (await db()).get('jobs', id);
  },
  async put(j: Job): Promise<void> {
    await (await db()).put('jobs', j);
    bumpVersion();
  },
  async byStatus(...statuses: Job['status'][]): Promise<Job[]> {
    const d = await db();
    const out: Job[] = [];
    for (const s of statuses) out.push(...(await d.getAllFromIndex('jobs', 'status', s)));
    return out.sort((a, b) => a.createdAt - b.createdAt);
  },
  async forProject(projectId: string): Promise<Job[]> {
    const all = await (await db()).getAllFromIndex('jobs', 'projectId', projectId);
    return all.sort((a, b) => b.createdAt - a.createdAt);
  },
  async remove(id: string): Promise<void> {
    await (await db()).delete('jobs', id);
    bumpVersion();
  },
};

export const Records = {
  async forProject(projectId: string): Promise<RecordRow[]> {
    return (await db()).getAllFromIndex('records', 'projectId', projectId);
  },
  async page(projectId: string, offset: number, limit: number): Promise<RecordRow[]> {
    const out: RecordRow[] = [];
    let cur = await (await db()).transaction('records').store.index('projectId').openCursor(IDBKeyRange.only(projectId));
    if (cur && offset > 0) cur = await cur.advance(offset);
    while (cur && out.length < limit) {
      out.push(cur.value);
      cur = await cur.continue();
    }
    return out;
  },
  async count(projectId?: string): Promise<number> {
    const d = await db();
    return projectId ? d.countFromIndex('records', 'projectId', projectId) : d.count('records');
  },
  async insertMany(rows: RecordRow[], limit = Infinity): Promise<{ added: number; duplicates: number }> {
    const { added, duplicates } = await Records.upsertMany(rows, { mode: 'skip', limit });
    return { added, duplicates };
  },
  async upsertMany(rows: RecordRow[], opts: { mode: DedupeMode; limit?: number; jobId?: string; now?: number }): Promise<{ added: number; updated: number; duplicates: number; changes: { id: number; data: Record<string, string>; changes: FieldChange[] }[] }> {
    const d = await db();
    const tx = d.transaction('records', 'readwrite');
    const idx = tx.store.index('projectHash');
    const limit = opts.limit ?? Infinity;
    const now = opts.now ?? Date.now();
    let added = 0;
    let updated = 0;
    let duplicates = 0;
    const changed: { id: number; data: Record<string, string>; changes: FieldChange[] }[] = [];
    for (const r of rows) {
      const existing = await idx.getKey([r.projectId, r.hash]);
      if (existing === undefined) {
        if (added >= limit) continue;
        await tx.store.add({ ...r, updatedAt: now, lastSeenAt: now });
        added++;
        continue;
      }
      if (opts.mode !== 'update') {
        duplicates++;
        continue;
      }
      const old = await tx.store.get(existing);
      if (!old) continue;
      const diffs = diffRecord(old.data, r.data, now);
      if (diffs.length) {
        await tx.store.put({ ...old, data: { ...old.data, ...r.data }, sourceUrl: r.sourceUrl, updatedAt: now, lastSeenAt: now, changedJobId: opts.jobId ?? r.jobId, changes: [...(old.changes ?? []), ...diffs].slice(-50) });
        changed.push({ id: existing, data: { ...old.data, ...r.data }, changes: diffs });
        updated++;
      } else {
        await tx.store.put({ ...old, lastSeenAt: now, updatedAt: now });
        duplicates++;
      }
    }
    await tx.done;
    if (added || updated || duplicates) bumpVersion(false, true);
    return { added, updated, duplicates, changes: changed };
  },
  async rehash(projectId: string, keyOf: (r: RecordRow) => Promise<string>): Promise<{ merged: number }> {
    const d = await db();
    const all = await d.getAllFromIndex('records', 'projectId', projectId);
    const sorted = all.sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt) || (b.id ?? 0) - (a.id ?? 0));
    const keep = new Map<string, RecordRow>();
    const drop: number[] = [];
    for (const r of sorted) {
      const hash = await keyOf(r);
      const winner = keep.get(hash);
      if (winner) {
        winner.createdAt = Math.min(winner.createdAt, r.createdAt);
        drop.push(r.id!);
      } else keep.set(hash, { ...r, hash });
    }
    const tx = d.transaction('records', 'readwrite');
    for (const id of drop) await tx.store.delete(id);
    for (const r of keep.values()) await tx.store.put(r);
    await tx.done;
    bumpVersion(false, true);
    return { merged: drop.length };
  },
  async getByHash(projectId: string, hash: string): Promise<RecordRow | undefined> {
    return (await db()).getFromIndex('records', 'projectHash', [projectId, hash]);
  },
  async update(row: RecordRow): Promise<void> {
    await (await db()).put('records', row);
    bumpVersion(false, true);
  },
  async removeMany(ids: number[]): Promise<void> {
    const d = await db();
    const tx = d.transaction('records', 'readwrite');
    for (const id of ids) await tx.store.delete(id);
    await tx.done;
    bumpVersion(false, true);
  },
  async clearProject(projectId: string): Promise<void> {
    const d = await db();
    const tx = d.transaction('records', 'readwrite');
    let cur = await tx.store.index('projectId').openKeyCursor(projectId);
    while (cur) {
      await tx.store.delete(cur.primaryKey);
      cur = await cur.continue();
    }
    await tx.done;
    bumpVersion(false, true);
  },
};

export const Logs = {
  async add(level: LogLevel, message: string, ctx: Partial<LogEntry> = {}): Promise<void> {
    await (await db()).add('logs', { ts: Date.now(), level, message, ...ctx });
    bumpVersion();
  },
  async recent(limit = 500, filter: { projectId?: string; jobId?: string } = {}): Promise<LogEntry[]> {
    const d = await db();
    const out: LogEntry[] = [];
    const store = d.transaction('logs').store;
    let cur = filter.jobId
      ? await store.index('jobId').openCursor(IDBKeyRange.only(filter.jobId), 'prev')
      : filter.projectId
        ? await store.index('projectId').openCursor(IDBKeyRange.only(filter.projectId), 'prev')
        : await store.index('ts').openCursor(null, 'prev');
    while (cur && out.length < limit) {
      const v = cur.value;
      if ((!filter.projectId || v.projectId === filter.projectId) && (!filter.jobId || v.jobId === filter.jobId)) out.push(v);
      cur = await cur.continue();
    }
    return filter.jobId || filter.projectId ? out.sort((a, b) => b.ts - a.ts || (b.id ?? 0) - (a.id ?? 0)) : out;
  },
  async prune(keep: number): Promise<void> {
    const d = await db();
    const total = await d.count('logs');
    if (total <= keep) return;
    const tx = d.transaction('logs', 'readwrite');
    let toDelete = total - keep;
    let cur = await tx.store.index('ts').openCursor();
    while (cur && toDelete > 0) {
      await cur.delete();
      toDelete--;
      cur = await cur.continue();
    }
    await tx.done;
  },
  async clear(): Promise<void> {
    await (await db()).clear('logs');
    bumpVersion();
  },
};

export const Templates = {
  async list(): Promise<Template[]> {
    const all = await (await db()).getAll('templates');
    return all.sort((a, b) => b.createdAt - a.createdAt);
  },
  async put(t: Template): Promise<void> {
    await (await db()).put('templates', t);
    bumpVersion();
  },
  async remove(id: string): Promise<void> {
    await (await db()).delete('templates', id);
    bumpVersion();
  },
};
