import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { clickElement, waitForGrowth } from '../src/content/waiter';
import { detectPagination, findNext } from '../src/content/pagination';

const ITEM = 'article.product-card';

function mountFeed(opts: { total: number; step: number; delayMs: number; dead?: boolean }) {
  document.body.innerHTML = `<div id="feed"></div><button class="more" id="more">Load more</button>`;
  const feed = document.getElementById('feed')!;
  const btn = document.getElementById('more') as HTMLButtonElement;
  let shown = 0;
  const add = () => {
    const n = Math.min(opts.step, opts.total - shown);
    for (let i = 0; i < n; i++) {
      const a = document.createElement('article');
      a.className = 'product-card';
      a.innerHTML = `<h3>Item ${shown + i + 1}</h3><span class="price">$${shown + i + 1}.00</span>`;
      feed.appendChild(a);
    }
    shown += n;
  };
  add();
  btn.addEventListener('click', () => {
    if (opts.dead) return;
    btn.disabled = true;
    setTimeout(() => {
      add();
      btn.disabled = false;
      if (shown >= opts.total) btn.remove();
    }, opts.delayMs);
  });
  return { count: () => document.querySelectorAll(ITEM).length };
}

type Handler = (msg: unknown, sender: unknown, send: (r: unknown) => void) => boolean | void;
let handler: Handler;

beforeAll(async () => {
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      onMessage: {
        addListener: (fn: Handler) => {
          handler = fn;
        },
      },
    },
  };
  await import('../src/content/index');
});

const send = <T>(msg: Record<string, unknown>) =>
  new Promise<{ ok: boolean; data?: T; error?: string }>((resolve) => {
    handler({ ...msg, target: 'content' }, {}, resolve as (r: unknown) => void);
  });

afterEach(() => {
  document.body.innerHTML = '';
});

describe('"Load more" click and wait', () => {
  it('detects the button and reports it as available', () => {
    mountFeed({ total: 30, step: 10, delayMs: 50 });
    const det = detectPagination(document);
    expect(det.mode).toBe('loadMore');
    expect(findNext(document, det.nextSelector, 'loadMore').found).toBe(true);
  });

  it('waitForGrowth resolves true only after new items are rendered', async () => {
    const feed = mountFeed({ total: 20, step: 10, delayMs: 300 });
    const before = feed.count();
    const t0 = Date.now();
    await clickElement(document.getElementById('more')!);
    expect(feed.count()).toBe(before);
    const grew = await waitForGrowth(ITEM, before, 3000);
    expect(grew).toBe(true);
    expect(feed.count()).toBe(20);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(280);
  });

  it('waitForGrowth returns false when nothing new appears before the timeout', async () => {
    const feed = mountFeed({ total: 20, step: 10, delayMs: 50, dead: true });
    await clickElement(document.getElementById('more')!);
    const t0 = Date.now();
    expect(await waitForGrowth(ITEM, feed.count(), 600)).toBe(false);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(580);
  });

  it('the click message waits for growth and reports it', async () => {
    const feed = mountFeed({ total: 20, step: 10, delayMs: 300 });
    const r = await send<{ clicked: boolean; grew?: boolean }>({ type: 'click', selector: 'button.more', mode: 'loadMore', itemSelector: ITEM, timeoutMs: 3000 });
    expect(r.ok).toBe(true);
    expect(r.data).toEqual({ clicked: true, grew: true });
    expect(feed.count()).toBe(20);
  });

  it('the click message reports grew:false when the button does nothing', async () => {
    const feed = mountFeed({ total: 20, step: 10, delayMs: 50, dead: true });
    const r = await send<{ clicked: boolean; grew?: boolean }>({ type: 'click', selector: 'button.more', mode: 'loadMore', itemSelector: ITEM, timeoutMs: 600 });
    expect(r.data).toEqual({ clicked: true, grew: false });
    expect(feed.count()).toBe(10);
  });

  it('the click message reports clicked:false when the button is gone', async () => {
    mountFeed({ total: 10, step: 10, delayMs: 50 });
    document.getElementById('more')!.remove();
    const r = await send<{ clicked: boolean }>({ type: 'click', selector: 'button.more', mode: 'loadMore', itemSelector: ITEM, timeoutMs: 600 });
    expect(r.data).toEqual({ clicked: false });
  });

  it('repeated click-and-wait loads every batch, then the button disappears', async () => {
    const feed = mountFeed({ total: 30, step: 10, delayMs: 100 });
    const counts = [feed.count()];
    for (let i = 0; i < 5; i++) {
      const info = await send<{ found: boolean; disabled?: boolean }>({ type: 'findNext', selector: 'button.more', mode: 'loadMore' });
      if (!info.data?.found || info.data.disabled) break;
      const r = await send<{ grew?: boolean }>({ type: 'click', selector: 'button.more', mode: 'loadMore', itemSelector: ITEM, timeoutMs: 3000 });
      expect(r.data?.grew).toBe(true);
      counts.push(feed.count());
    }
    expect(counts).toEqual([10, 20, 30]);
    expect(document.getElementById('more')).toBeNull();
  });
});

describe('only new items are processed after Load more or scroll', () => {
  it('skips items already read on the same page', async () => {
    const { unseenRecords } = await import('../src/background/engine');
    const recs = (n: number) => Array.from({ length: n }, (_, i) => ({ Title: `Item ${i + 1}` }));
    const first = unseenRecords(recs(5), undefined);
    expect(first.fresh).toHaveLength(5);
    const second = unseenRecords(recs(10), first.cursor);
    expect(second.fresh.map((r) => r.Title)).toEqual(['Item 6', 'Item 7', 'Item 8', 'Item 9', 'Item 10']);
    expect(unseenRecords(recs(10), second.cursor).fresh).toEqual([]);
  });

  it('falls back to every item when the list was replaced or shrank', async () => {
    const { unseenRecords } = await import('../src/background/engine');
    const { cursor } = unseenRecords([{ T: 'a' }, { T: 'b' }], undefined);
    expect(unseenRecords([{ T: 'x' }, { T: 'y' }, { T: 'z' }], cursor).fresh).toHaveLength(3);
    expect(unseenRecords([{ T: 'a' }], cursor).fresh).toHaveLength(1);
  });
});
