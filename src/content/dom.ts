import type { FieldDef } from '../shared/types';

export function cssEscape(s: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(s);
  return s.replace(/^(\d)/, '\\3$1 ').replace(/([^\w-])/g, '\\$1');
}

const STATE_CLASSES = /^(active|selected|current|hover|focus|odd|even|first|last|is-|has-|js-|ng-|show|hidden|visible|open|closed|lazy|loaded)/i;

export function stableClasses(el: Element, max = 2): string[] {
  const out: string[] = [];
  for (const c of Array.from(el.classList)) {
    if (c.length > 40 || c.length < 2) continue;
    if (STATE_CLASSES.test(c)) continue;
    if (/\d{3,}/.test(c)) continue;
    if (/^[a-z]+-[a-zA-Z0-9]{5,}$/.test(c) && /[A-Z0-9]/.test(c.split('-').pop() ?? '') && /\d/.test(c)) continue;
    if (/^_|__[a-zA-Z0-9]{5}$/.test(c)) continue;
    if (/[^\w-]/.test(c)) continue;
    out.push(c);
    if (out.length >= max) break;
  }
  return out;
}

export function signature(el: Element): string {
  return [el.tagName.toLowerCase(), ...stableClasses(el, 3).sort()].join('.');
}

export function simpleSelector(el: Element, maxClasses = 2): string {
  const tag = el.tagName.toLowerCase();
  const cls = stableClasses(el, maxClasses);
  return tag + cls.map((c) => `.${cssEscape(c)}`).join('');
}

function segmentFor(el: Element): string {
  let seg = simpleSelector(el);
  const parent = el.parentElement;
  if (parent) {
    const sameSel = Array.from(parent.children).filter((c) => c.matches(seg));
    if (sameSel.length > 1) {
      const sameTag = Array.from(parent.children).filter((c) => c.tagName === el.tagName);
      seg = `${seg}:nth-of-type(${sameTag.indexOf(el) + 1})`;
    }
  }
  return seg;
}

export function relativeSelector(item: Element, el: Element): string {
  if (item === el) return '';
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur !== item) {
    parts.unshift(segmentFor(cur));
    cur = cur.parentElement;
  }
  if (cur !== item) return uniqueSelector(el);
  return `:scope > ${parts.join(' > ')}`;
}

interface Segment {
  tag: string;
  cls: string[];
  nth?: string;
}

function parseRelative(path: string): Segment[] | null {
  if (!path.startsWith(':scope > ')) return null;
  const segs: Segment[] = [];
  for (const s of path.slice(9).split(' > ')) {
    const m = s.match(/^([a-z][\w-]*)((?:\.[\w-]+)*)(?::nth-of-type\((\d+)\))?$/i);
    if (!m) return null;
    segs.push({ tag: m[1], cls: m[2] ? m[2].slice(1).split('.') : [], nth: m[3] });
  }
  return segs;
}

function joinRelative(segs: Segment[]): string {
  return `:scope > ${segs.map((s) => s.tag + s.cls.map((c) => `.${c}`).join('') + (s.nth ? `:nth-of-type(${s.nth})` : '')).join(' > ')}`;
}

export function loosenSelector(items: Element[], path: string, ref: Element): string {
  const parsed = parseRelative(path);
  if (!parsed || items.length < 2) return path;
  let segs: Segment[] = parsed;
  const own = parsed[parsed.length - 1].cls;
  const fits = (el: Element) => el.tagName === ref.tagName && own.every((c) => el.classList.contains(c));
  let current = path;
  let base = items.map((it) => safeQuery(it, current));
  let score = base.filter(Boolean).length;
  if (score === items.length) return path;
  for (let round = 0; round < 12; round++) {
    let improved = false;
    for (let i = 0; i < segs.length && !improved; i++) {
      const seg = segs[i];
      const options: Segment[] = [...(i === segs.length - 1 ? [] : seg.cls).map((_, k) => ({ ...seg, cls: seg.cls.filter((__, j) => j !== k) })), ...(seg.nth ? [{ ...seg, nth: undefined }] : [])];
      for (const opt of options) {
        const cand: Segment[] = segs.map((s, j) => (j === i ? opt : s));
        const sel = joinRelative(cand);
        const hits = items.map((it) => safeQuery(it, sel));
        if (hits.some((h, k) => (base[k] ? h !== base[k] : h !== null && !fits(h)))) continue;
        const n = hits.filter(Boolean).length;
        if (n > score) {
          segs = cand;
          current = sel;
          base = hits;
          score = n;
          improved = true;
          break;
        }
      }
    }
    if (!improved || score === items.length) break;
  }
  return current;
}

export function uniqueSelector(el: Element): string {
  const doc = el.ownerDocument;
  if (el.id && /^[A-Za-z][\w-]{0,40}$/.test(el.id) && !/\d{4,}/.test(el.id)) {
    const s = `#${cssEscape(el.id)}`;
    if (doc.querySelectorAll(s).length === 1) return s;
  }
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur.tagName.toLowerCase() !== 'html') {
    if (cur.id && /^[A-Za-z][\w-]{0,40}$/.test(cur.id) && !/\d{4,}/.test(cur.id)) {
      parts.unshift(`#${cssEscape(cur.id)}`);
      break;
    }
    parts.unshift(segmentFor(cur));
    const candidate = parts.join(' > ');
    try {
      if (doc.querySelectorAll(candidate).length === 1 && parts.length > 1) return candidate;
    } catch {
      /* keep walking */
    }
    cur = cur.parentElement;
  }
  return parts.join(' > ');
}

export function safeQueryAll(root: ParentNode, selector: string): Element[] {
  try {
    return Array.from(root.querySelectorAll(selector));
  } catch {
    return [];
  }
}

export function safeQuery(root: ParentNode, selector: string): Element | null {
  try {
    return root.querySelector(selector);
  } catch {
    return null;
  }
}

const BLOCKS = 'p,div,li,br,td,th,tr,h1,h2,h3,h4,h5,h6,address,section,article,header,footer,dt,dd,blockquote,pre,figcaption,label';

export function textOf(el: Element): string {
  const h = el as HTMLElement;
  let t: string | undefined;
  if (typeof h.innerText === 'string' && h.isConnected && el.ownerDocument.defaultView?.getComputedStyle) {
    t = h.innerText;
  }
  if (!t) {
    if (el.tagName === 'META') return el.getAttribute('content') ?? '';
    const clone = el.cloneNode(true) as Element;
    clone.querySelectorAll('script,style,noscript,template').forEach((n) => n.remove());
    clone.querySelectorAll(BLOCKS).forEach((n) => n.after(' '));
    t = clone.textContent ?? '';
  }
  return t.replace(/\s+/g, ' ').trim();
}

export function imageSrc(el: Element): string {
  const img = el.tagName === 'IMG' ? (el as HTMLImageElement) : el.querySelector('img');
  if (img) {
    const lazy = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original');
    const src = img.currentSrc || img.getAttribute('src') || '';
    if (lazy && (!src || src.startsWith('data:'))) return lazy;
    if (src) return src;
    const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset');
    if (srcset) return srcset.split(',')[0].trim().split(/\s+/)[0];
  }
  const source = el.querySelector('source[srcset]');
  if (source) return (source.getAttribute('srcset') ?? '').split(',')[0].trim().split(/\s+/)[0];
  const bg = (el as HTMLElement).style?.backgroundImage;
  const m = bg?.match(/url\(["']?([^"')]+)["']?\)/);
  return m ? m[1] : '';
}

export function linkHref(el: Element): string {
  const a = el.closest('a[href]') ?? el.querySelector('a[href]');
  if (!a) return '';
  const raw = a.getAttribute('href') ?? '';
  if (!raw || raw.startsWith('#') || /^javascript:/i.test(raw)) return '';
  try {
    return new URL(raw, el.ownerDocument.baseURI).href;
  } catch {
    return raw;
  }
}

export function readField(el: Element, field: Pick<FieldDef, 'source' | 'attr'>): string {
  switch (field.source) {
    case 'href':
      return linkHref(el);
    case 'src':
      return imageSrc(el);
    case 'attr': {
      const name = field.attr?.trim();
      if (!name) return '';
      const v = el.getAttribute(name) ?? '';
      if (/^(href|src|data-src|content)$/i.test(name) && /^[/.]|^https?:/i.test(v)) {
        try {
          return new URL(v, el.ownerDocument.baseURI).href;
        } catch {
          return v;
        }
      }
      return v;
    }
    case 'jsonld':
      return readJsonLd(el, field.attr ?? '');
    case 'spec':
      return readSpec(el, field.attr ?? '');
    default:
      return textOf(el);
  }
}

export function ownText(el: Element): string {
  let s = '';
  for (const n of Array.from(el.childNodes)) if (n.nodeType === 3) s += n.textContent ?? '';
  return s.replace(/\s+/g, ' ').trim();
}

export function isVisible(el: Element): boolean {
  const h = el as HTMLElement;
  if (!h.getBoundingClientRect) return true;
  const style = el.ownerDocument.defaultView?.getComputedStyle(h);
  if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
  return true;
}

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
export type JsonObj = { [k: string]: Json };

export const JSONLD_SELECTOR = 'script[type="application/ld+json"]';

export function parseLd(el: Element): JsonObj[] {
  let data: Json;
  try {
    data = JSON.parse(el.textContent ?? '');
  } catch {
    return [];
  }
  const out: JsonObj[] = [];
  const walk = (v: Json) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      out.push(v);
      if (Array.isArray(v['@graph'])) v['@graph'].forEach(walk);
    }
  };
  walk(data);
  return out;
}

export function typesOf(o: JsonObj): string[] {
  const t = o['@type'];
  return (Array.isArray(t) ? t : [t]).filter((x): x is string => typeof x === 'string');
}

function scalar(v: Json | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.replace(/^https?:\/\/schema\.org\//i, '').trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) {
    for (const x of v) {
      const s = scalar(x);
      if (s) return s;
    }
    return '';
  }
  const o = v as JsonObj;
  return scalar(o.url ?? o.contentUrl ?? o.name ?? o['@id'] ?? null);
}

function getPath(o: Json, path: string[]): Json | undefined {
  let cur: Json | undefined = o;
  for (const key of path) {
    if (Array.isArray(cur)) cur = cur.find((x) => x && typeof x === 'object' && !Array.isArray(x) && key in x) ?? cur[0];
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
    cur = (cur as JsonObj)[key];
  }
  return cur;
}

export function readJsonLd(root: ParentNode, spec: string): string {
  const [type, path] = spec.includes(':') ? [spec.slice(0, spec.indexOf(':')), spec.slice(spec.indexOf(':') + 1)] : ['', spec];
  const keys = path.split('.').filter(Boolean);
  const scripts = (root as Element).matches?.(JSONLD_SELECTOR) ? [root as Element] : safeQueryAll(root, JSONLD_SELECTOR);
  const objs = scripts.flatMap(parseLd);
  const ordered = type ? [...objs.filter((o) => typesOf(o).includes(type)), ...objs.filter((o) => !typesOf(o).includes(type))] : objs;
  for (const o of ordered) {
    const v = scalar(getPath(o, keys));
    if (v) return v;
  }
  return '';
}

const norm = (s: string) => s.replace(/\s+/g, ' ').replace(/[:：]\s*$/, '').trim().toLowerCase();

export function readSpec(root: ParentNode, label: string): string {
  const want = norm(label);
  if (!want) return '';
  for (const tr of safeQueryAll(root, 'tr')) {
    const cells = Array.from(tr.children).filter((c) => c.tagName === 'TH' || c.tagName === 'TD');
    if (cells.length >= 2 && norm(textOf(cells[0])) === want) return textOf(cells[1]);
  }
  for (const dt of safeQueryAll(root, 'dt')) {
    if (norm(textOf(dt)) === want && dt.nextElementSibling?.tagName === 'DD') return textOf(dt.nextElementSibling);
  }
  for (const el of safeQueryAll(root, 'li, p, div')) {
    if (el.children.length > 4) continue;
    const t = textOf(el);
    const i = t.search(/[:：]/);
    if (i > 0 && i <= 40 && norm(t.slice(0, i)) === want) return t.slice(i + 1).trim();
  }
  return '';
}

