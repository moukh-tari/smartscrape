import type { AnalysisResult, Candidate, FieldDef, FieldSource, FieldType } from '../shared/types';
import { EMAIL_RE, PHONE_RE, PRICE_RE, processRecord } from '../shared/validate';
import { newField } from '../shared/defaults';
import { cssEscape, imageSrc, linkHref, loosenSelector, ownText, relativeSelector, safeQuery, safeQueryAll, stableClasses, textOf, uniqueSelector } from './dom';
import { extractItems } from './extractor';
import { detectPagination } from './pagination';

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'PATH', 'BR', 'HR', 'META', 'LINK', 'HEAD', 'IFRAME', 'OPTION', 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'G', 'USE']);

const NAME_HINTS: [RegExp, string][] = [
  [/title|headline|heading/i, 'Title'],
  [/\bname\b|-name|name-|_name|name_|fullname/i, 'Name'],
  [/price|amount|cost|tarif|prix/i, 'Price'],
  [/desc|summary|excerpt|snippet|intro|teaser|abstract/i, 'Description'],
  [/date|time|posted|published/i, 'Date'],
  [/author|byline|writer/i, 'Author'],
  [/rating|stars|score/i, 'Rating'],
  [/review/i, 'Reviews'],
  [/brand|maker|vendor/i, 'Brand'],
  [/categ|tag|genre/i, 'Category'],
  [/address|location|city|street|addr/i, 'Address'],
  [/phone|tel\b|mobile/i, 'Phone'],
  [/email|mail/i, 'Email'],
  [/company|org|employer|business/i, 'Company'],
  [/stock|avail/i, 'Availability'],
  [/sku|ref|code/i, 'SKU'],
  [/role|position|job/i, 'Role'],
];

function sameKey(a: Element, b: Element): boolean {
  if (a.tagName !== b.tagName) return false;
  const ca = stableClasses(a, 1)[0] ?? '';
  const cb = stableClasses(b, 1)[0] ?? '';
  return ca === cb;
}

function commonClasses(items: Element[]): string[] {
  let common = stableClasses(items[0], 6);
  for (const it of items.slice(1, 30)) {
    const cls = new Set(stableClasses(it, 6));
    common = common.filter((c) => cls.has(c));
  }
  return common.slice(0, 2);
}

export function buildItemSelector(doc: Document, parent: Element, items: Element[]): string {
  const tag = items[0].tagName.toLowerCase();
  const cls = commonClasses(items);
  const simple = tag + cls.map((c) => `.${cssEscape(c)}`).join('');
  if (cls.length) {
    const global = safeQueryAll(doc, simple);
    if (global.length === items.length && items.every((i) => global.includes(i))) return simple;
  }
  const parentSel = uniqueSelector(parent);
  return `${parentSel} > ${simple}`;
}

export function inferType(source: FieldSource, samples: string[]): FieldType {
  const vals = samples.filter(Boolean);
  if (source === 'src') return 'image';
  if (!vals.length) return source === 'href' ? 'url' : 'text';
  const ratio = (re: RegExp) => vals.filter((v) => re.test(v)).length / vals.length;
  if (source === 'href') {
    if (ratio(/^mailto:/i) > 0.5) return 'email';
    if (ratio(/^tel:/i) > 0.5) return 'phone';
    return 'url';
  }
  if (ratio(new RegExp(`^${EMAIL_RE.source}$`)) > 0.6) return 'email';
  if (ratio(new RegExp(`^.{0,12}(${PRICE_RE.source}).{0,12}$`, 'i')) > 0.6) return 'price';
  const phoneLike = (v: string) => {
    if (!/^[+(]?\d[\d\s().\-]{6,}\d$/.test(v) && !/^\+?\(\d/.test(v)) return false;
    const digits = v.replace(/\D/g, '').length;
    return digits >= 7 && digits <= 15 && (/[\s.\-()]/.test(v) || v.startsWith('+'));
  };
  if (vals.filter(phoneLike).length / vals.length > 0.6) return 'phone';
  if (ratio(/^(\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}[/.]\d{4}|[A-Z][a-z]{2,8}\.? \d{1,2},? \d{4}|\d{1,2} [A-Z][a-z]{2,8}\.? \d{4})/) > 0.6) return 'date';
  if (ratio(/^-?[\d.,\s]+$/) > 0.8) return 'number';
  return 'text';
}

export function nameFor(el: Element, source: FieldSource, type: FieldType, samples: string[]): string {
  const tag = el.tagName;
  if (source === 'src') return 'Image';
  const hintText = [el.getAttribute('itemprop') ?? '', el.className && typeof el.className === 'string' ? el.className : '', el.getAttribute('data-testid') ?? '', el.id].join(' ');
  if (type === 'email') return 'Email';
  if (type === 'phone') return 'Phone';
  if (type === 'price') {
    if (/discount|reduc|saving|promo-?flag|remise|badge/i.test(hintText) || samples.some(Boolean) && samples.filter(Boolean).every((v) => /^\s*[-−]/.test(v) || /%/.test(v))) return 'Discount';
    if (/regular|old-?price|was-?price|compare|strike|before|original|barr/i.test(hintText)) return 'Original price';
    return 'Price';
  }
  if (source === 'href') return 'Link';
  for (const [re, name] of NAME_HINTS) if (re.test(hintText)) return name;
  if (/^H[1-6]$/.test(tag)) return 'Title';
  if (tag === 'TIME' || type === 'date') return 'Date';
  if (tag === 'ADDRESS') return 'Address';
  if (tag === 'A') return 'Title';
  const avg = samples.reduce((s, v) => s + v.length, 0) / Math.max(1, samples.length);
  if (avg > 80) return 'Description';
  if (type === 'number') return 'Number';
  return 'Text';
}

function uniqueNames(fields: FieldDef[]): FieldDef[] {
  const used = new Map<string, number>();
  return fields.map((f) => {
    const n = (used.get(f.name) ?? 0) + 1;
    used.set(f.name, n);
    return n > 1 ? { ...f, name: `${f.name} ${n}` } : f;
  });
}

interface Slot {
  path: string;
  source: FieldSource;
  count: number;
  samples: string[];
  el: Element;
  order: number;
}

export function discoverFields(items: Element[]): FieldDef[] {
  const sampleItems = items.slice(0, 25);
  const slots = new Map<string, Slot>();
  sampleItems.forEach((item) => {
    const seen = new Set<string>();
    const els = [item, ...Array.from(item.querySelectorAll('*')).slice(0, 400)];
    let order = 0;
    const add = (el: Element, source: FieldSource, value: string) => {
      order++;
      if (!value) return;
      const path = relativeSelector(item, el);
      const key = `${path}|${source}`;
      if (seen.has(key)) return;
      seen.add(key);
      const s = slots.get(key) ?? { path, source, count: 0, samples: [], el, order };
      s.count++;
      s.order = Math.min(s.order, order);
      s.samples.push(value);
      slots.set(key, s);
    };
    for (const el of els) {
      if (SKIP_TAGS.has(el.tagName.toUpperCase()) || el.closest('svg')) continue;
      if (el.tagName === 'IMG') {
        add(el, 'src', imageSrc(el));
        continue;
      }
      if (el.tagName === 'A' && el.getAttribute('href')) add(el, 'href', linkHref(el));
      const hasElementChildren = Array.from(el.children).some((c) => !SKIP_TAGS.has(c.tagName.toUpperCase()));
      if (ownText(el) || (!hasElementChildren && el.textContent?.trim())) add(el, 'text', textOf(el));
    }
  });
  const minCount = Math.max(1, Math.ceil(sampleItems.length * 0.4));
  const merged = new Map<string, Slot>();
  const allItems = items.slice(0, 300);
  for (const s of Array.from(slots.values()).filter((x) => x.count >= minCount)) {
    const path = loosenSelector(allItems, s.path, s.el);
    if (path !== s.path) {
      const samples = sampleItems.map((it) => {
        const t = safeQuery(it, path);
        return t ? (s.source === 'href' ? linkHref(t) : s.source === 'src' ? imageSrc(t) : textOf(t)) : '';
      }).filter(Boolean);
      Object.assign(s, { path, samples, count: samples.length });
    }
    const key = `${s.path}|${s.source}`;
    const prev = merged.get(key);
    if (!prev || s.count > prev.count) merged.set(key, prev ? { ...s, order: Math.min(s.order, prev.order) } : s);
  }
  let list = Array.from(merged.values());
  list = list.filter((s) => {
    const distinct = new Set(s.samples).size;
    if (sampleItems.length >= 3 && distinct === 1) return false;
    if (s.source === 'text' && s.samples.every((v) => v.length > 2000)) return false;
    return true;
  });
  if (list.length > 1) list = list.filter((s) => !(s.path === '' && s.source === 'text'));
  const deduped: Slot[] = [];
  for (const s of list.sort((a, b) => a.path.length - b.path.length)) {
    const dup = deduped.find((d) => d.samples.length === s.samples.length && d.samples.every((v, i) => v === s.samples[i]));
    if (!dup) deduped.push(s);
  }
  deduped.sort((a, b) => a.order - b.order);
  const fields = deduped.slice(0, 14).map((s) => {
    const type = inferType(s.source, s.samples);
    return newField({ name: nameFor(s.el, s.source, type, s.samples), selector: s.path, source: s.source, type });
  });
  const titleIdx = fields.findIndex((f) => f.name === 'Title');
  return uniqueNames(fields.map((f) => (f.name === 'Link' && titleIdx >= 0 ? { ...f, name: 'Title URL' } : f)));
}

function sampleOf(doc: Document, itemSelector: string, fields: FieldDef[]): Record<string, string>[] {
  const base = doc.location?.href ?? '';
  return extractItems(doc, itemSelector, fields)
    .records.map((r) => processRecord(r, fields, base))
    .filter((r) => !r.dropReason)
    .slice(0, 5)
    .map((r) => r.data);
}

function detectLists(doc: Document): Candidate[] {
  const out: Candidate[] = [];
  const all = Array.from(doc.body?.querySelectorAll('*') ?? []).slice(0, 12000);
  for (const parent of all) {
    if (parent.children.length < 3 || SKIP_TAGS.has(parent.tagName.toUpperCase())) continue;
    if (['TABLE', 'TBODY', 'THEAD', 'TR', 'SELECT', 'UL'].includes(parent.tagName) && parent.closest('table')) continue;
    const groups: Element[][] = [];
    for (const child of Array.from(parent.children)) {
      if (SKIP_TAGS.has(child.tagName.toUpperCase()) || child.tagName === 'TR') continue;
      const g = groups.find((gr) => sameKey(gr[0], child));
      if (g) g.push(child);
      else groups.push([child]);
    }
    for (const items of groups) {
      if (items.length < 3) continue;
      const texts = items.slice(0, 25).map((i) => textOf(i));
      const avgText = texts.reduce((s, t) => s + t.length, 0) / texts.length;
      if (avgText < 12 && !items[0].querySelector('img')) continue;
      const fields = discoverFields(items);
      if (!fields.length) continue;
      const chrome = parent.closest('nav, header, footer, [role="navigation"], [role="menu"], aside');
      const linkOnly = fields.length === 1 && fields[0].source === 'href';
      let score = Math.sqrt(items.length) * Math.min(fields.length, 8) * Math.log(avgText + 10);
      if (chrome) score *= 0.15;
      if (linkOnly) score *= 0.4;
      if (fields.length === 1) score *= 0.5;
      const itemSelector = buildItemSelector(doc, parent, items);
      out.push({
        id: `list-${out.length}`,
        kind: 'list',
        label: '',
        itemSelector,
        count: items.length,
        fields,
        sample: sampleOf(doc, itemSelector, fields),
        score,
      });
    }
  }
  out.sort((a, b) => b.score - a.score);
  const kept: Candidate[] = [];
  const itemSets: Element[][] = [];
  for (const c of out) {
    const els = safeQueryAll(doc, c.itemSelector);
    const nested = itemSets.some((set) => els.length > 0 && els.every((e) => set.some((p) => p !== e && p.contains(e))));
    const contains = itemSets.some((set) => set.length > 0 && set.every((e) => els.some((p) => p !== e && p.contains(e))));
    if (nested || contains) continue;
    itemSets.push(els);
    kept.push(c);
    if (kept.length >= 5) break;
  }
  return kept.map((c, i) => ({ ...c, id: `list-${i}`, label: `${describeList(c)} (${c.count} items)` }));
}

function describeList(c: Candidate): string {
  const names = new Set(c.fields.map((f) => f.name.replace(/ \d+$/, '')));
  if (names.has('Price')) return 'Product listing';
  if (names.has('Email') || names.has('Phone')) return 'Contact list';
  if (names.has('Author') || (names.has('Date') && names.has('Description'))) return 'Article list';
  if (names.has('Image') && names.has('Title')) return 'Card grid';
  return 'Repeated items';
}

function detectTables(doc: Document): Candidate[] {
  const out: Candidate[] = [];
  doc.querySelectorAll('table').forEach((table) => {
    if (table.querySelector('table')) return;
    const rows = Array.from(table.rows).filter((r) => r.querySelector('td'));
    if (rows.length < 2) return;
    const headerRow = table.tHead?.rows[0] ?? (table.rows[0] && !table.rows[0].querySelector('td') ? table.rows[0] : null);
    const headers = headerRow ? Array.from(headerRow.cells).map((c) => textOf(c)) : [];
    const sampleRow = rows.reduce((best, r) => (r.cells.length > best.cells.length ? r : best), rows[0]);
    const fields: FieldDef[] = [];
    let tdIndex = 0;
    let thIndex = 0;
    Array.from(sampleRow.cells).slice(0, 30).forEach((cell, i) => {
      const isTh = cell.tagName === 'TH';
      const sel = isTh ? `:scope > th:nth-of-type(${++thIndex})` : `:scope > td:nth-of-type(${++tdIndex})`;
      const name = headers[i] || `Column ${i + 1}`;
      const colCells = rows.map((r) => r.querySelector(sel.replace(':scope > ', ''))).filter(Boolean) as Element[];
      const values = colCells.map((c) => textOf(c));
      fields.push(newField({ name, selector: sel, source: 'text', type: inferType('text', values.slice(0, 25)) }));
      if (colCells.filter((c) => c.querySelector('a[href]')).length >= colCells.length / 2) {
        fields.push(newField({ name: `${name} link`, selector: `${sel} a[href]`, source: 'href', type: 'url' }));
      }
      if (colCells.filter((c) => c.querySelector('img')).length >= colCells.length / 2) {
        fields.push(newField({ name: `${name} image`, selector: `${sel} img`, source: 'src', type: 'image' }));
      }
    });
    const itemSelector = `${uniqueSelector(table)} tr`;
    const named = uniqueNames(fields);
    const caption = table.caption ? textOf(table.caption) : '';
    out.push({
      id: `table-${out.length}`,
      kind: 'table',
      label: `${caption ? `Table "${caption.slice(0, 40)}"` : 'Data table'} (${rows.length} rows)`,
      itemSelector,
      count: rows.length,
      fields: named,
      sample: sampleOf(doc, itemSelector, named),
      score: Math.sqrt(rows.length) * Math.min(named.length, 8) * 4,
    });
  });
  return out;
}

function pageCandidate(doc: Document): Candidate {
  const fields: FieldDef[] = [];
  const has = (sel: string) => safeQueryAll(doc, sel).length > 0;
  const bodyText = doc.body ? textOf(doc.body) : '';
  if (has('h1')) fields.push(newField({ name: 'Heading', selector: 'h1', source: 'text' }));
  if (has('title')) fields.push(newField({ name: 'Page title', selector: 'title', source: 'text' }));
  if (has('meta[name="description"]')) fields.push(newField({ name: 'Description', selector: 'meta[name="description"]', source: 'attr', attr: 'content' }));
  else if (has('meta[property="og:description"]')) fields.push(newField({ name: 'Description', selector: 'meta[property="og:description"]', source: 'attr', attr: 'content' }));
  if (has('meta[property="og:image"]')) fields.push(newField({ name: 'Image', selector: 'meta[property="og:image"]', source: 'attr', attr: 'content', type: 'image' }));
  if (has('[itemprop="price"]')) fields.push(newField({ name: 'Price', selector: '[itemprop="price"]', source: 'text', type: 'price' }));
  if (EMAIL_RE.test(bodyText)) fields.push(newField({ name: 'Emails', selector: 'body', source: 'text', regex: EMAIL_RE.source, multiple: true, type: 'email' }));
  else if (has('a[href^="mailto:"]')) fields.push(newField({ name: 'Emails', selector: 'a[href^="mailto:"]', source: 'attr', attr: 'href', multiple: true, type: 'email' }));
  if (has('a[href^="tel:"]')) fields.push(newField({ name: 'Phones', selector: 'a[href^="tel:"]', source: 'attr', attr: 'href', multiple: true, type: 'phone' }));
  else if (new RegExp(`(?:tel|phone|call|t[ée]l[ée]phone)[^\\d+]{0,12}${PHONE_RE.source}`, 'i').test(bodyText)) {
    fields.push(newField({ name: 'Phones', selector: 'body', source: 'text', regex: `(?:tel|phone|call|t[ée]l[ée]phone)[^\\d+]{0,12}(${PHONE_RE.source})`, multiple: true, type: 'phone' }));
  }
  if (has('address, [itemprop="address"]')) fields.push(newField({ name: 'Address', selector: 'address, [itemprop="address"]', source: 'text', type: 'address' }));
  fields.push(newField({ name: 'Page URL', selector: 'link[rel="canonical"]', source: 'attr', attr: 'href', type: 'url' }));
  return {
    id: 'page',
    kind: 'page',
    label: 'Whole page as one record (detail / contact pages)',
    itemSelector: '',
    count: 1,
    fields,
    sample: sampleOf(doc, '', fields),
    score: 0,
  };
}

export function analyzePage(doc: Document): AnalysisResult {
  const ranked = [...detectTables(doc), ...detectLists(doc)].sort((a, b) => b.score - a.score).slice(0, 6);
  return {
    url: doc.location?.href ?? '',
    title: doc.title,
    candidates: [...ranked, pageCandidate(doc)],
    pagination: detectPagination(doc),
  };
}
