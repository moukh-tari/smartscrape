import type { AlertConfig, FieldChange, RunSummary } from './types';
import { parseNumber } from './validate';

export function changeMatches(alerts: AlertConfig, changes: FieldChange[]): boolean {
  return changes.some((c) => {
    if (alerts.field && c.field !== alerts.field) return false;
    if (alerts.direction === 'any') return true;
    const from = parseNumber(c.from);
    const to = parseNumber(c.to);
    if (from === null || to === null) return false;
    return alerts.direction === 'down' ? to < from : to > from;
  });
}

export function addToSummary(summary: RunSummary | undefined, alerts: AlertConfig | undefined, added: number, changed: { data: Record<string, string>; changes: FieldChange[] }[], label: (d: Record<string, string>) => string): RunSummary {
  const s: RunSummary = { ...(summary ?? { added: 0, changed: 0, matched: 0, examples: [] }) };
  s.examples = [...s.examples];
  s.added += added;
  s.changed += changed.length;
  for (const c of changed) {
    if (!alerts || !changeMatches(alerts, c.changes)) continue;
    s.matched++;
    if (s.examples.length < 3) {
      const shown = c.changes.filter((x) => !alerts.field || x.field === alerts.field).slice(0, 2);
      s.examples.push(`${label(c.data).slice(0, 60)}: ${shown.map((x) => `${x.field} ${x.from || '—'} → ${x.to || '—'}`).join(', ')}`);
    }
  }
  return s;
}

export function alertText(projectName: string, alerts: AlertConfig, s: RunSummary): { title: string; message: string } | null {
  const parts: string[] = [];
  if (alerts.onChange && s.matched > 0) {
    const what = alerts.field ? `${alerts.field} ${alerts.direction === 'down' ? 'dropped' : alerts.direction === 'up' ? 'went up' : 'changed'}` : 'changed';
    parts.push(`${s.matched} ${what}`);
  }
  if (alerts.onNew && s.added > 0) parts.push(`${s.added} new`);
  if (!parts.length) return null;
  return { title: `${projectName}: ${parts.join(', ')}`, message: s.examples.join('\n') || 'Open the results to see them.' };
}
