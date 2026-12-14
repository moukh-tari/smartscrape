import type { FieldDef, RawExtraction } from '../shared/types';
import { loosenSelector, readField, readJsonLd, safeQuery, safeQueryAll } from './dom';

export function extractField(root: ParentNode, field: FieldDef): string {
  const isDoc = root.nodeType === 9;
  const base: Element | null = isDoc ? (root as Document).documentElement : (root as Element);
  if (!base) return '';
  if (field.source === 'jsonld') return readJsonLd(root, field.attr ?? '');
  let selector = field.selector.trim();
  if (isDoc && selector.startsWith(':scope')) selector = selector.replace(/^:scope\s*>?\s*/, '');
  const targets: Element[] = !selector
    ? [base]
    : field.multiple
      ? safeQueryAll(root, selector)
      : ([safeQuery(root, selector)].filter(Boolean) as Element[]);
  const values: string[] = [];
  for (const t of targets) {
    const v = readField(t, field);
    if (v && !values.includes(v)) values.push(v);
  }
  return values.join('; ');
}

export function healField(items: Element[], field: FieldDef): FieldDef {
  if (items.length < 2 || !field.selector.trim().startsWith(':scope')) return field;
  const hits = items.map((it) => safeQuery(it, field.selector));
  const first = hits.find((h): h is Element => !!h);
  if (!first || hits.every(Boolean)) return field;
  const selector = loosenSelector(items, field.selector.trim(), first);
  return selector === field.selector ? field : { ...field, selector };
}

export function extractItems(doc: Document, itemSelector: string, fields: FieldDef[]): RawExtraction {
  const elements = itemSelector.trim() ? safeQueryAll(doc, itemSelector) : [];
  const items: ParentNode[] = itemSelector.trim() ? elements : [doc];
  const active = fields.filter((f) => f.enabled).map((f) => healField(elements, f));
  const records: Record<string, string>[] = [];
  for (const item of items) {
    const rec: Record<string, string> = {};
    for (const f of active) rec[f.name] = extractField(item, f);
    records.push(rec);
  }
  return { url: doc.location?.href ?? '', itemCount: items.length, records };
}
