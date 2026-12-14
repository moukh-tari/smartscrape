import { safeQueryAll } from './dom';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function waitStable(quietMs = 600, maxMs = 4000): Promise<void> {
  return new Promise((resolve) => {
    const root = document.body ?? document.documentElement;
    let timer = setTimeout(done, quietMs);
    const hard = setTimeout(done, maxMs);
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(done, quietMs);
    };
    const obs = new MutationObserver(bump);
    obs.observe(root, { childList: true, subtree: true, characterData: true });
    let resources = resourceCount();
    const net = setInterval(() => {
      const n = resourceCount();
      if (n !== resources) {
        resources = n;
        bump();
      }
    }, 200);
    function done() {
      obs.disconnect();
      clearTimeout(timer);
      clearTimeout(hard);
      clearInterval(net);
      resolve();
    }
  });
}

function resourceCount(): number {
  try {
    return performance.getEntriesByType('resource').length;
  } catch {
    return 0;
  }
}

const LOADING_TEXT = /^(loading|chargement|cargando|carregando|caricamento|wird geladen|laden|please wait|veuillez patienter|un instant)\b[\s.…]*$/i;
const LOADING_HOOK = '[aria-busy="true"], [class*="spinner" i], [class*="skeleton" i], [class*="is-loading" i], [id*="loading" i], [role="progressbar"]';

function shown(el: Element): boolean {
  if (!(el as HTMLElement).getClientRects?.().length) return false;
  const st = getComputedStyle(el);
  return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity || '1') > 0.05;
}

export function pendingContent(doc: Document = document): boolean {
  for (const el of safeQueryAll(doc, LOADING_HOOK).slice(0, 60)) if (shown(el)) return true;
  for (const el of safeQueryAll(doc, 'p, span, div, li, td, h1, h2, h3, strong').slice(0, 4000)) {
    if (el.childElementCount) continue;
    const t = el.textContent?.trim() ?? '';
    if (t.length < 40 && LOADING_TEXT.test(t) && shown(el)) return true;
  }
  return false;
}

export function detectChallenge(doc: Document = document): string {
  const title = (doc.title || '').trim();
  const html = doc.documentElement?.innerHTML.slice(0, 20000) ?? '';
  if (/^(just a moment|attention required|un instant|access denied|verifying you are human|checking your browser)/i.test(title) || doc.querySelector('#challenge-form, #cf-challenge-running, .cf-turnstile, iframe[src*="challenges.cloudflare.com"], iframe[src*="captcha"], .g-recaptcha, .h-captcha') || /_cf_chl_opt|px-captcha|distil_r_captcha/.test(html)) return title || 'bot protection';
  return '';
}

export async function waitReady(itemSelector: string, timeoutMs: number): Promise<{ matched: number; blocked?: string }> {
  const start = Date.now();
  const count = () => (itemSelector.trim() ? safeQueryAll(document, itemSelector).length : document.body ? 1 : 0);
  while (Date.now() - start < timeoutMs && (document.readyState === 'loading' || count() === 0 || (detectChallenge() && itemSelector.trim()))) await sleep(250);
  if (!itemSelector.trim()) {
    const until = start + Math.min(timeoutMs, 10000);
    while (Date.now() < until && pendingContent()) await sleep(250);
  }
  await waitStable(600, Math.max(800, Math.min(4000, timeoutMs - (Date.now() - start))));
  const matched = count();
  const blocked = matched === 0 || !itemSelector.trim() ? detectChallenge() : '';
  return blocked ? { matched, blocked } : { matched };
}

export async function scrollStep(itemSelector: string, timeoutMs: number): Promise<{ grew: boolean; itemCount: number }> {
  const se = document.scrollingElement ?? document.documentElement;
  const count = () => (itemSelector.trim() ? safeQueryAll(document, itemSelector).length : 0);
  const beforeH = se.scrollHeight;
  const beforeN = count();
  const items = itemSelector.trim() ? safeQueryAll(document, itemSelector) : [];
  items[items.length - 1]?.scrollIntoView({ block: 'end' });
  window.scrollTo(0, se.scrollHeight);
  window.dispatchEvent(new Event('scroll'));
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await sleep(300);
    if (se.scrollHeight > beforeH + 10 || count() > beforeN) {
      await waitStable(500, 3000);
      return { grew: true, itemCount: count() };
    }
    window.scrollTo(0, se.scrollHeight);
  }
  return { grew: false, itemCount: count() };
}

export async function clickElement(el: Element): Promise<void> {
  (el as HTMLElement).scrollIntoView?.({ block: 'center' });
  await sleep(150);
  (el as HTMLElement).click();
}

export async function waitForGrowth(itemSelector: string, before: number, timeoutMs: number): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await sleep(250);
    if (safeQueryAll(document, itemSelector).length > before) {
      await waitStable(500, 3000);
      return true;
    }
  }
  return false;
}
