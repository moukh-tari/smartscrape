import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Jobs, Logs, Projects, Records } from '../src/shared/db';
import { defaultConfig } from '../src/shared/defaults';
import { hashRecord, recordKey } from '../src/shared/validate';
import type { Job, RecordRow } from '../src/shared/types';

async function row(projectId: string, data: Record<string, string>): Promise<RecordRow> {
  return { projectId, jobId: 'j1', hash: await hashRecord(data, []), data, sourceUrl: 'https://a.test', createdAt: Date.now() };
}

describe('IndexedDB storage', () => {
  it('deduplicates records per project, across batches and within a batch', async () => {
    const a = await row('p1', { Name: 'Lamp' });
    const b = await row('p1', { Name: 'Kettle' });
    expect(await Records.insertMany([a, b, { ...a }])).toEqual({ added: 2, duplicates: 1 });
    expect(await Records.insertMany([await row('p1', { Name: ' lamp ' })])).toEqual({ added: 0, duplicates: 1 });
    expect(await Records.insertMany([await row('p2', { Name: 'Lamp' })])).toEqual({ added: 1, duplicates: 0 });
    expect(await Records.count('p1')).toBe(2);
    expect(await Records.count()).toBe(3);
  });

  it('applies the record limit to new records, not to duplicates', async () => {
    const dup = await row('lim', { Name: 'Old' });
    await Records.insertMany([dup]);
    const batch = [dup, await row('lim', { Name: 'A' }), await row('lim', { Name: 'B' }), await row('lim', { Name: 'C' })];
    expect(await Records.insertMany(batch, 2)).toEqual({ added: 2, duplicates: 1 });
    expect(await Records.count('lim')).toBe(3);
  });

  it('edits, deletes and clears records', async () => {
    const rows = await Records.forProject('p1');
    await Records.update({ ...rows[0], data: { Name: 'Edited' } });
    expect((await Records.forProject('p1')).map((r) => r.data.Name)).toContain('Edited');
    await Records.removeMany([rows[1].id!]);
    expect(await Records.count('p1')).toBe(1);
    await Records.clearProject('p1');
    expect(await Records.count('p1')).toBe(0);
    expect(await Records.count('p2')).toBe(1);
  });

  it('removes a project with its jobs and records', async () => {
    const now = Date.now();
    await Projects.put({ id: 'p2', name: 'P2', createdAt: now, updatedAt: now, config: defaultConfig('https://a.test') });
    const job = { id: 'j2', projectId: 'p2', projectName: 'P2', status: 'completed', createdAt: now } as Job;
    await Jobs.put(job);
    expect(await Jobs.byStatus('completed')).toHaveLength(1);
    await Projects.remove('p2');
    expect(await Projects.get('p2')).toBeUndefined();
    expect(await Jobs.forProject('p2')).toHaveLength(0);
    expect(await Records.count('p2')).toBe(0);
  });

  it('stores and reads logs', async () => {
    await Logs.add('error', 'Boom', { projectId: 'p9', url: 'https://a.test' });
    const recent = await Logs.recent(10);
    expect(recent[0].message).toBe('Boom');
    expect(recent[0].level).toBe('error');
  });
});

describe('updating known records on re-run', () => {
  const keyed = async (projectId: string, data: Record<string, string>, jobId = 'j1'): Promise<RecordRow> => ({ projectId, jobId, hash: await recordKey(data, ['Link'], ''), data, sourceUrl: 'https://shop.test/list', createdAt: Date.now() });

  it('updates a changed record, records the change and counts unchanged ones', async () => {
    const first = [await keyed('u1', { Link: 'https://shop.test/p/1', Price: '100' }), await keyed('u1', { Link: 'https://shop.test/p/2', Price: '50' })];
    expect(await Records.upsertMany(first, { mode: 'update', now: 1000 })).toMatchObject({ added: 2, updated: 0, duplicates: 0 });
    const second = [await keyed('u1', { Link: 'https://shop.test/p/1?utm_source=x', Price: '90' }, 'j2'), await keyed('u1', { Link: 'https://www.shop.test/p/2#top', Price: '50' }, 'j2')];
    const r = await Records.upsertMany(second, { mode: 'update', jobId: 'j2', now: 2000 });
    expect(r).toMatchObject({ added: 0, updated: 1, duplicates: 1 });
    expect(r.changes[0].changes).toEqual([{ at: 2000, field: 'Price', from: '100', to: '90' }]);
    const rows = await Records.forProject('u1');
    expect(rows).toHaveLength(2);
    const p1 = rows.find((x) => x.data.Link.includes('/p/1'))!;
    expect(p1.data.Price).toBe('90');
    expect(p1.changedJobId).toBe('j2');
    expect(p1.lastSeenAt).toBe(2000);
    expect(rows.find((x) => x.data.Link.includes('/p/2'))!.lastSeenAt).toBe(2000);
  });

  it('skip mode never modifies existing rows', async () => {
    await Records.upsertMany([await keyed('u2', { Link: 'https://shop.test/p/1', Price: '100' })], { mode: 'skip' });
    expect(await Records.upsertMany([await keyed('u2', { Link: 'https://shop.test/p/1', Price: '80' })], { mode: 'skip' })).toMatchObject({ added: 0, updated: 0, duplicates: 1 });
    expect((await Records.forProject('u2'))[0].data.Price).toBe('100');
  });

  it('rehashes old rows to a new key and merges rows that now match, keeping the newest', async () => {
    const old = [await row('u3', { Link: 'https://shop.test/p/1', Price: '100' }), await row('u3', { Link: 'https://shop.test/p/1', Price: '90' })];
    old[1].createdAt = old[0].createdAt + 10;
    await Records.insertMany(old);
    expect(await Records.count('u3')).toBe(2);
    const { merged } = await Records.rehash('u3', (r) => recordKey(r.data, ['Link'], r.sourceUrl));
    expect(merged).toBe(1);
    const rows = await Records.forProject('u3');
    expect(rows).toHaveLength(1);
    expect(rows[0].data.Price).toBe('90');
    expect(rows[0].createdAt).toBe(old[0].createdAt);
  });
});

describe('item page fields', () => {
  it('keeps values a later run did not collect and tracks changes for the ones it did', async () => {
    const row = (data: Record<string, string>, jobId: string) => ({ projectId: 'pm', jobId, hash: 'h1', data, sourceUrl: 'https://x.test/', createdAt: 1 });
    await Records.upsertMany([row({ Title: 'Desk', Price: '10', Weight: '2 kg' }, 'j1')], { mode: 'update', jobId: 'j1', now: 100 });
    const r = await Records.upsertMany([row({ Title: 'Desk', Price: '9' }, 'j2')], { mode: 'update', jobId: 'j2', now: 200 });
    expect(r.updated).toBe(1);
    const [stored] = await Records.forProject('pm');
    expect(stored.data).toEqual({ Title: 'Desk', Price: '9', Weight: '2 kg' });
    expect(stored.changes?.map((c) => c.field)).toEqual(['Price']);
    expect(stored.changedJobId).toBe('j2');
    expect((await Records.getByHash('pm', 'h1'))?.id).toBe(stored.id);
  });
});

describe('indexed reads', () => {
  it('pages records in the same order as the full list', async () => {
    const rows = Array.from({ length: 23 }, (_, i) => ({ projectId: 'pg', jobId: 'j', hash: `p${i}`, data: { N: String(i) }, sourceUrl: '', createdAt: i }));
    await Records.insertMany([{ projectId: 'other', jobId: 'j', hash: 'x', data: { N: 'x' }, sourceUrl: '', createdAt: 0 }, ...rows]);
    const all = await Records.forProject('pg');
    const pages = [await Records.page('pg', 0, 10), await Records.page('pg', 10, 10), await Records.page('pg', 20, 10), await Records.page('pg', 30, 10)];
    expect(pages.map((p) => p.length)).toEqual([10, 10, 3, 0]);
    expect(pages.flat().map((r) => r.id)).toEqual(all.map((r) => r.id));
  });

  it('reads a job or project log through its index, newest first', async () => {
    await Logs.clear();
    for (let i = 0; i < 30; i++) await Logs.add('info', `m${i}`, { jobId: i % 3 === 0 ? 'ja' : 'jb', projectId: i % 2 ? 'pa' : 'pb' });
    const ja = await Logs.recent(4, { jobId: 'ja' });
    expect(ja.map((l) => l.message)).toEqual(['m27', 'm24', 'm21', 'm18']);
    expect((await Logs.recent(100, { projectId: 'pa' })).every((l) => l.projectId === 'pa')).toBe(true);
    expect((await Logs.recent(5)).map((l) => l.message)[0]).toBe('m29');
  });
});
