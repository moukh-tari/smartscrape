export type FieldStats = Record<string, { filled: number; total: number }>;

export interface CoverageNote {
  field: string;
  filled: number;
  total: number;
  level: 'warn' | 'info';
  message: string;
}

export function addFieldStats(stats: FieldStats, rows: Record<string, string>[], names: string[]): FieldStats {
  const out: FieldStats = { ...stats };
  for (const n of names) {
    const s = { ...(out[n] ?? { filled: 0, total: 0 }) };
    for (const r of rows) {
      s.total++;
      if ((r[n] ?? '').trim()) s.filled++;
    }
    out[n] = s;
  }
  return out;
}

export function coverageNotes(stats: FieldStats | undefined, minTotal = 3): CoverageNote[] {
  const out: CoverageNote[] = [];
  for (const [field, { filled, total }] of Object.entries(stats ?? {})) {
    if (total < minTotal || filled === total) continue;
    if (filled === 0) {
      out.push({ field, filled, total, level: 'warn', message: `"${field}" was not found on any of the ${total} rows. Its selector probably does not match this site; re-run Analyze or fix it in Fields.` });
      continue;
    }
    const ratio = filled / total;
    out.push({
      field,
      filled,
      total,
      level: ratio >= 0.5 ? 'warn' : 'info',
      message: `"${field}" is empty on ${total - filled} of ${total} rows${ratio >= 0.5 ? '. Some items may use a different layout; check those rows in Results' : ' (probably optional on this site)'}.`,
    });
  }
  return out.sort((a, b) => (a.level === b.level ? a.filled / a.total - b.filled / b.total : a.level === 'warn' ? -1 : 1));
}
