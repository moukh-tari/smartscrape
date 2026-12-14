import type { ContentRequest, ContentResponseMap, Envelope } from '../shared/messages';

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function keepAliveSleep(ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await sleep(Math.min(15000, end - Date.now()));
    await chrome.runtime.getPlatformInfo().catch(() => undefined);
  }
}

export async function tabExists(tabId?: number): Promise<boolean> {
  if (tabId === undefined) return false;
  try {
    await chrome.tabs.get(tabId);
    return true;
  } catch {
    return false;
  }
}

export async function createWorkerTab(mode: 'tab' | 'window', active = false, windowId?: number): Promise<{ tabId: number; windowId?: number }> {
  if (mode === 'window') {
    const w = await chrome.windows.create({ url: 'about:blank', focused: false, type: 'normal', width: 1280, height: 900 });
    const tabId = w?.tabs?.[0]?.id;
    if (tabId === undefined) throw new Error('Could not open worker window');
    return { tabId, windowId: w?.id };
  }
  const t = await chrome.tabs.create({ url: 'about:blank', active, ...(windowId !== undefined ? { windowId } : {}) });
  if (t.id === undefined) throw new Error('Could not open worker tab');
  return { tabId: t.id };
}

export async function closeWorker(tabId?: number, windowId?: number): Promise<void> {
  try {
    if (windowId !== undefined) await chrome.windows.remove(windowId);
    else if (tabId !== undefined) await chrome.tabs.remove(tabId);
  } catch {
    /* already closed */
  }
}

export function waitForTabComplete(tabId: number, timeoutMs: number, requireLoading = false): Promise<chrome.tabs.Tab> {
  return new Promise((resolve, reject) => {
    let sawLoading = !requireLoading;
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Page load timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    const listener = (id: number, info: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => {
      if (id !== tabId) return;
      if (info.status === 'loading') sawLoading = true;
      if (info.status === 'complete' && sawLoading && tab.url !== 'about:blank') {
        cleanup();
        resolve(tab);
      }
    };
    const removed = (id: number) => {
      if (id === tabId) {
        cleanup();
        reject(new Error('Worker tab was closed'));
      }
    };
    function cleanup() {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      chrome.tabs.onRemoved.removeListener(removed);
    }
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.onRemoved.addListener(removed);
  });
}

export async function navigate(tabId: number, url: string, timeoutMs: number): Promise<chrome.tabs.Tab> {
  const done = waitForTabComplete(tabId, timeoutMs, true);
  await chrome.tabs.update(tabId, { url });
  return done;
}

export function waitForNavigationStart(tabId: number, windowMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(false);
    }, windowMs);
    const listener = (id: number, info: chrome.tabs.OnUpdatedInfo) => {
      if (id === tabId && info.status === 'loading') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve(true);
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

export async function inject(tabId: number): Promise<void> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/Cannot access|permission|host/i.test(msg)) {
      throw new Error(`No access to this page. Grant SmartScrape access to the site from the dashboard (Start/Analyze asks for it). Details: ${msg}`);
    }
    throw new Error(`Could not inject the page script: ${msg}`);
  }
}

export async function sendToTab<K extends ContentRequest['type']>(
  tabId: number,
  msg: Extract<ContentRequest, { type: K }>,
  timeoutMs = 60000,
): Promise<ContentResponseMap[K]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Page did not respond to "${msg.type}" within ${Math.round(timeoutMs / 1000)}s`)), timeoutMs);
  });
  let res: Envelope<ContentResponseMap[K]>;
  try {
    res = await Promise.race([chrome.tabs.sendMessage(tabId, { ...msg, target: 'content' }) as Promise<Envelope<ContentResponseMap[K]>>, timeout]);
  } finally {
    clearTimeout(timer);
  }
  if (!res) throw new Error(`No response from page for "${msg.type}" (page may have navigated)`);
  if (!res.ok) throw new Error(res.error ?? `Page script failed on "${msg.type}"`);
  return res.data as ContentResponseMap[K];
}

export async function ensureInjected(tabId: number): Promise<void> {
  try {
    await sendToTab(tabId, { type: 'ping' }, 1500);
  } catch {
    await inject(tabId);
    await sendToTab(tabId, { type: 'ping' }, 5000);
  }
}
