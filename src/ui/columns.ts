import type { FieldDef } from '../shared/types';
import type { CellFormat } from '../shared/export';

export function orderColumns(all: string[], order: string[]): string[] {
  const available = new Set(all);
  const known = order.filter((c, i) => available.has(c) && order.indexOf(c) === i);
  const placed = new Set(known);
  return [...known, ...all.filter((c) => !placed.has(c))];
}

export function moveColumn(list: string[], from: number, to: number): string[] {
  if (from === to || from < 0 || from >= list.length || to < 0 || to >= list.length) return list;
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

export function lastChange(r: { changes?: { at: number; field: string; from: string; to: string }[] }): string {
  const list = r.changes ?? [];
  if (!list.length) return '';
  const at = list[list.length - 1].at;
  return list
    .filter((c) => c.at === at)
    .map((c) => `${c.field}: ${c.from || '(empty)'} → ${c.to || '(empty)'}`)
    .join('; ');
}

export function cellFormats(fields: FieldDef[]): Record<string, CellFormat> {
  const out: Record<string, CellFormat> = {};
  for (const f of fields) {
    if (!f.enabled) continue;
    if (f.type === 'price') out[f.name] = 'money';
    else if (f.type === 'number') out[f.name] = 'decimal';
    else if (f.type === 'date') out[f.name] = 'date';
    else if (f.type === 'url' || f.type === 'image' || f.source === 'href' || f.source === 'src') out[f.name] = 'link';
    else if (f.type === 'email') out[f.name] = 'email';
  }
  return out;
}
