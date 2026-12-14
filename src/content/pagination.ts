import type { NextInfo } from '../shared/messages';
import type { PaginationDetection } from '../shared/types';
import { cssEscape, isVisible, safeQuery, safeQueryAll, textOf, uniqueSelector } from './dom';

const NEXT_TEXT = /^(next|next page|next ?[›»>→]|[›»>→≫]|suivant|suivante|page suivante|siguiente|weiter|nächste|avanti|próxima|próximo|volgende|التالي|次へ|下一页|older posts|older)$/i;
const MORE_TEXT = /^(load more|show more|view more|see more|more results|load more results|show more results|charger plus|voir plus|afficher plus|mehr laden|mehr anzeigen|cargar más|ver más|mostrar más)\b/i;
const CLICKABLE = 'a, button, [role="button"], input[type="button"], input[type="submit"]';

export function isDisabled(el: Element): boolean {
  if ((el as HTMLButtonElement).disabled) return true;
  if (el.getAttribute('aria-disabled') === 'true') return true;
  const cls = `${typeof el.className === 'string' ? el.className : ''} ${el.parentElement && typeof el.parentElement.className === 'string' ? el.parentElement.className : ''}`;
  if (/\bdisabled\b/i.test(cls)) return true;
  if (el.tagName === 'A' && !el.getAttribute('href') && !el.getAttribute('onclick') && !el.getAttribute('role')) return true;
  return false;
}

function labelOf(el: Element): string {
  return (textOf(el) || el.getAttribute('aria-label') || el.getAttribute('title') || (el as HTMLInputElement).value || '').trim();
}

export function findNextElement(doc: Document): Element | null {
  const visible = (els: Element[]) => els.filter((e) => isVisible(e));
  const relNext = visible(safeQueryAll(doc, 'a[rel~="next"], button[rel~="next"]'));
  if (relNext.length) return relNext[0];
  const aria = visible(safeQueryAll(doc, CLICKABLE)).filter((e) => /^(next|next page|go to next page|suivant|siguiente|weiter)\b/i.test(e.getAttribute('aria-label') ?? e.getAttribute('title') ?? ''));
  if (aria.length) return aria[0];
  const containers = safeQueryAll(doc, '.pagination, .pager, .paging, nav[aria-label*="agin" i], [class*="pagination" i], [class*="pager" i], [role="navigation"]');
  for (const c of containers) {
    const els = visible(safeQueryAll(c, CLICKABLE));
    const byText = els.find((e) => NEXT_TEXT.test(labelOf(e)));
    if (byText) return byText;
    const byClass = els.find((e) => /next/i.test(`${typeof e.className === 'string' ? e.className : ''} ${e.parentElement && typeof e.parentElement.className === 'string' ? e.parentElement.className : ''}`));
    if (byClass) return byClass;
  }
  const textual = visible(safeQueryAll(doc, CLICKABLE)).find((e) => NEXT_TEXT.test(labelOf(e)) && !e.closest('header, footer'));
  if (textual) return textual;
  const cls = visible(safeQueryAll(doc, 'a[class*="next" i], button[class*="next" i], [class*="next" i] > a')).find((e) => !e.closest('header'));
  return cls ?? null;
}

export function findLoadMoreElement(doc: Document): Element | null {
  return safeQueryAll(doc, CLICKABLE).filter((e) => isVisible(e)).find((e) => MORE_TEXT.test(labelOf(e))) ?? null;
}

export function selectorForClickable(el: Element): string {
  if (el.matches('a[rel~="next"]')) return 'a[rel~="next"]';
  const aria = el.getAttribute('aria-label');
  if (aria && aria.length < 60) {
    const s = `${el.tagName.toLowerCase()}[aria-label="${aria.replace(/"/g, '\\"')}"]`;
    if (el.ownerDocument.querySelectorAll(s).length === 1) return s;
  }
  const cls = Array.from(el.classList).find((c) => /next|more/i.test(c));
  if (cls) {
    const s = `${el.tagName.toLowerCase()}.${cssEscape(cls)}`;
    if (el.ownerDocument.querySelectorAll(s).length === 1) return s;
  }
  return uniqueSelector(el);
}

export function detectPagination(doc: Document): PaginationDetection {
  const next = findNextElement(doc);
  if (next) return { mode: 'next', nextSelector: selectorForClickable(next), label: `Next-page control found: "${labelOf(next).slice(0, 40) || 'next'}"` };
  const headNext = doc.querySelector('link[rel="next"][href]');
  if (headNext) return { mode: 'next', nextSelector: 'link[rel="next"]', label: 'Next page declared in page metadata (rel="next")' };
  const more = findLoadMoreElement(doc);
  if (more) return { mode: 'loadMore', nextSelector: selectorForClickable(more), label: `"Load more" button found: "${labelOf(more).slice(0, 40)}"` };
  return { mode: 'none', label: 'No pagination control detected. Use infinite scroll if the page loads more items while scrolling.' };
}

function hrefOf(el: Element): string | undefined {
  const raw = el.getAttribute('href');
  if (!raw || raw === '#' || raw.startsWith('#') || /^javascript:/i.test(raw)) return undefined;
  try {
    return new URL(raw, el.ownerDocument.baseURI).href;
  } catch {
    return undefined;
  }
}

export function locate(doc: Document, selector: string | undefined, mode: 'next' | 'loadMore'): Element | null {
  if (selector) {
    const els = safeQueryAll(doc, selector).filter((e) => e.tagName === 'LINK' || isVisible(e));
    if (els.length) return els[0];
  }
  return mode === 'next' ? findNextElement(doc) ?? safeQuery(doc, 'link[rel="next"][href]') : findLoadMoreElement(doc);
}

export function findNext(doc: Document, selector: string | undefined, mode: 'next' | 'loadMore'): NextInfo {
  const el = locate(doc, selector, mode);
  if (!el) return { found: false, disabled: false };
  return {
    found: true,
    disabled: el.tagName === 'LINK' ? false : isDisabled(el),
    href: mode === 'next' && (el.tagName === 'A' || el.tagName === 'LINK') ? hrefOf(el) : undefined,
    selector: selector || selectorForClickable(el),
    label: labelOf(el).slice(0, 60),
  };
}
