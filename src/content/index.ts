import type { ContentRequest } from '../shared/messages';
import { toEnvelope } from '../shared/messages';
import { analyzePage } from './analyzer';
import { analyzeDetail, fetchDetails } from './detail';
import { extractItems } from './extractor';
import { findNext, locate } from './pagination';
import { VisualPicker } from './picker';
import { clickElement, scrollStep, waitForGrowth, waitReady } from './waiter';
import { safeQueryAll } from './dom';

declare global {
  interface Window {
    __smartscrapeLoaded?: boolean;
  }
}

let picker: VisualPicker | null = null;

async function handle(msg: ContentRequest): Promise<unknown> {
  switch (msg.type) {
    case 'ping':
      return { ok: true };
    case 'waitReady':
      return waitReady(msg.itemSelector, msg.timeoutMs);
    case 'analyze':
      return analyzePage(document);
    case 'analyzeDetail':
      return analyzeDetail(document);
    case 'fetchDetails':
      return fetchDetails(msg.urls, msg.fields, msg.concurrency, msg.gapMs, msg.timeoutMs);
    case 'extract':
      return extractItems(document, msg.itemSelector, msg.fields);
    case 'findNext':
      return findNext(document, msg.selector, msg.mode);
    case 'click': {
      const el = locate(document, msg.selector, msg.mode);
      if (!el) return { clicked: false };
      const sel = msg.itemSelector?.trim();
      const before = sel ? safeQueryAll(document, sel).length : 0;
      await clickElement(el);
      if (msg.mode === 'loadMore' && sel) return { clicked: true, grew: await waitForGrowth(sel, before, msg.timeoutMs ?? 10000) };
      return { clicked: true };
    }
    case 'scroll':
      return scrollStep(msg.itemSelector, msg.timeoutMs);
    case 'picker:start':
      picker?.destroy();
      picker = new VisualPicker(msg, () => {
        picker = null;
      });
      return { started: true };
    default:
      throw new Error(`Unknown message ${(msg as { type: string }).type}`);
  }
}

if (!window.__smartscrapeLoaded) {
  window.__smartscrapeLoaded = true;
  chrome.runtime.onMessage.addListener((msg: ContentRequest & { target?: string }, _sender, sendResponse) => {
    if (msg?.target !== 'content') return false;
    return toEnvelope(handle(msg), sendResponse);
  });
}
