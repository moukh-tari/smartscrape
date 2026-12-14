import type { DetailAnalysis, DetailFetch, FieldDef, FieldType } from '../shared/types';
import { newField } from '../shared/defaults';
import { processRecord } from '../shared/validate';
import { JSONLD_SELECTOR, parseLd, readJsonLd, safeQuery, safeQueryAll, textOf, typesOf } from './dom';
import { extractItems } from './extractor';
import { inferType } from './analyzer';
import { detectChallenge } from './waiter';

const LD_FIELDS: [string, string, FieldType][] = [
  ['name', 'Name', 'text'],
  ['brand.name', 'Brand', 'text'],
  ['sku', 'SKU', 'text'],
  ['mpn', 'MPN', 'text'],
  ['gtin13', 'GTIN', 'text'],
  ['gtin', 'GTIN', 'text'],
  ['offers.price', 'Price', 'price'],
  ['offers.lowPrice', 'Lowest price', 'price'],
  ['offers.highPrice', 'Highest price', 'price'],
  ['offers.priceCurrency', 'Currency', 'text'],
  ['offers.availability', 'Availability', 'text'],
  ['aggregateRating.ratingValue', 'Rating', 'number'],
  ['aggregateRating.reviewCount', 'Reviews', 'number'],
  ['category', 'Category', 'text'],
  ['color', 'Color', 'text'],
  ['description', 'Description', 'text'],
  ['image', 'Image', 'image'],
  ['datePublished', 'Published', 'date'],
  ['author.name', 'Author', 'text'],
  ['address.streetAddress', 'Street', 'address'],
  ['address.addressLocality', 'City', 'address'],
  ['telephone', 'Phone', 'phone'],
  ['email', 'Email', 'email'],
  ['startDate', 'Start date', 'date'],
  ['hiringOrganization.name', 'Company', 'text'],
  ['baseSalary.value.value', 'Salary', 'number'],
];

const MAIN_TYPES = ['Product', 'Book', 'Vehicle', 'Car', 'SoftwareApplication', 'Offer', 'Event', 'JobPosting', 'Recipe', 'Course', 'LocalBusiness', 'Organization', 'Place', 'Hotel', 'Restaurant', 'RealEstateListing', 'NewsArticle', 'BlogPosting', 'Article'];

function mainLdType(doc: Document): string {
  const types = safeQueryAll(doc, JSONLD_SELECTOR).flatMap(parseLd).flatMap(typesOf);
  return MAIN_TYPES.find((t) => types.includes(t)) ?? '';
}

export function specPairs(doc: Document, max = 30): { label: string; value: string }[] {
  const out = new Map<string, string>();
  const add = (label: string, value: string) => {
    const l = label.replace(/[:：]\s*$/, '').trim();
    if (!l || l.length > 40 || !value || value.length > 300 || out.has(l)) return;
    if (/^\d+$/.test(l)) return;
    out.set(l, value);
  };
  for (const tr of safeQueryAll(doc, 'tr')) {
    const cells = Array.from(tr.children).filter((c) => c.tagName === 'TH' || c.tagName === 'TD');
    if (cells.length === 2) add(textOf(cells[0]), textOf(cells[1]));
    if (out.size >= max) break;
  }
  for (const dt of safeQueryAll(doc, 'dt')) {
    if (dt.nextElementSibling?.tagName === 'DD') add(textOf(dt), textOf(dt.nextElementSibling));
    if (out.size >= max) break;
  }
  if (out.size < 3) {
    for (const li of safeQueryAll(doc, 'main li, article li, [class*="spec" i] li, [class*="feature" i] li, [class*="detail" i] li')) {
      if (li.closest('nav, header, footer')) continue;
      const t = textOf(li);
      const i = t.search(/[:：]/);
      if (i > 1 && i <= 40) add(t.slice(0, i), t.slice(i + 1).trim());
      if (out.size >= max) break;
    }
  }
  return Array.from(out, ([label, value]) => ({ label, value })).slice(0, max);
}


export function analyzeDetail(doc: Document): DetailAnalysis {
  const fields: FieldDef[] = [];
  const seenValues = new Set<string>();
  const names = new Set<string>();
  const push = (f: FieldDef, value: string) => {
    const v = value.trim();
    if (!v || seenValues.has(v) || names.has(f.name.toLowerCase())) return;
    seenValues.add(v);
    names.add(f.name.toLowerCase());
    fields.push(f);
  };
  const type = mainLdType(doc);
  for (const [path, name, t] of LD_FIELDS) {
    const attr = type ? `${type}:${path}` : path;
    const v = readJsonLd(doc, attr);
    if (v) push(newField({ name, selector: JSONLD_SELECTOR, source: 'jsonld', attr, type: t }), v);
  }
  const h1 = safeQuery(doc, 'h1');
  if (h1) push(newField({ name: names.has('name') ? 'Heading' : 'Title', selector: 'h1', source: 'text' }), textOf(h1));
  const metas: [string, string, FieldType][] = [
    ['meta[property="product:price:amount"], meta[property="og:price:amount"]', 'Price', 'price'],
    ['[itemprop="price"]', 'Price', 'price'],
    ['[itemprop="sku"]', 'SKU', 'text'],
    ['[itemprop="brand"]', 'Brand', 'text'],
    ['[itemprop="availability"]', 'Availability', 'text'],
    ['meta[property="og:image"]', 'Image', 'image'],
    ['meta[name="description"], meta[property="og:description"]', 'Description', 'text'],
  ];
  for (const [sel, name, t] of metas) {
    const el = safeQuery(doc, sel);
    if (!el) continue;
    const isMeta = el.tagName === 'META' || el.tagName === 'LINK';
    const attr = el.hasAttribute('content') ? 'content' : el.tagName === 'LINK' ? 'href' : '';
    const f = attr ? newField({ name, selector: sel, source: 'attr', attr, type: t }) : newField({ name, selector: sel, source: 'text', type: t });
    push(f, isMeta || attr ? el.getAttribute(attr) ?? '' : textOf(el));
  }
  for (const { label, value } of specPairs(doc)) {
    push(newField({ name: label, selector: '', source: 'spec', attr: label, type: inferType('text', [value]) }), value);
  }
  const base = doc.location?.href ?? '';
  const raw = extractItems(doc, '', fields).records[0] ?? {};
  const sample = processRecord(raw, fields, base).data;
  return { url: base, title: doc.title, fields, sample };
}

export function parseHtml(html: string, url: string): Document {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const base = doc.createElement('base');
  base.href = url;
  doc.head.prepend(base);
  return doc;
}

async function fetchOne(url: string, fields: FieldDef[], timeoutMs: number): Promise<DetailFetch> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { credentials: 'include', signal: ctrl.signal, headers: { accept: 'text/html,application/xhtml+xml' } });
    if (!res.ok) return { url, ok: false, status: res.status, error: `HTTP ${res.status}` };
    if (!/html|xml/i.test(res.headers.get('content-type') ?? 'text/html')) return { url, ok: false, error: 'Not an HTML page' };
    const finalUrl = res.url || url;
    const doc = parseHtml(await res.text(), finalUrl);
    const blocked = detectChallenge(doc);
    if (blocked) return { url, ok: false, blocked, error: `Bot protection: ${blocked}` };
    return { url, finalUrl, ok: true, raw: extractItems(doc, '', fields).records[0] ?? {} };
  } catch (e) {
    return { url, ok: false, error: ctrl.signal.aborted ? 'Timed out' : e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchDetails(urls: string[], fields: FieldDef[], concurrency: number, gapMs: number, timeoutMs: number): Promise<DetailFetch[]> {
  const out: DetailFetch[] = new Array(urls.length);
  let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const i = next++;
      out[i] = await fetchOne(urls[i], fields, timeoutMs);
      if (out[i].blocked) next = urls.length;
      if (gapMs > 0 && next < urls.length) await new Promise((r) => setTimeout(r, gapMs));
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, urls.length)) }, worker));
  return urls.map((url, i) => out[i] ?? { url, ok: false, error: 'Skipped after bot protection' });
}
