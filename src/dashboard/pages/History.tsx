import { useState } from 'react';
import { Download, History as HistoryIcon, Trash2 } from 'lucide-react';
import { Jobs, Logs } from '../../shared/db';
import { toDelimited } from '../../shared/export';
import type { LogLevel } from '../../shared/types';
import { Button, Empty, PageHeader, Panel, StatusBadge, useToast } from '../../ui/components';
import { downloadBlob, formatTime } from '../../ui/api';
import { go, useLive } from '../../ui/hooks';

function duration(a?: number, b?: number): string {
  if (!a) return '—';
  const s = Math.round(((b ?? Date.now()) - a) / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

export function HistoryPage() {
  const toast = useToast();
  const [level, setLevel] = useState<'' | LogLevel>('');
  const [jobFilter, setJobFilter] = useState('');
  const { data: jobs } = useLive(() => Jobs.list(200));
  const { data: logs } = useLive(() => Logs.recent(1000, jobFilter ? { jobId: jobFilter } : {}), [jobFilter]);
  if (!jobs || !logs) return null;
  const shown = logs.filter((l) => !level || l.level === level);
  const projectName = (id?: string) => jobs.find((j) => j.projectId === id)?.projectName ?? '';

  const exportLogs = () => {
    const rows = shown.map((l) => ({ Time: new Date(l.ts).toISOString(), Level: l.level, Project: projectName(l.projectId), Message: l.message, URL: l.url ?? '' }));
    downloadBlob(toDelimited(rows, { columns: ['Time', 'Level', 'Project', 'Message', 'URL'], formulaProtection: true, bom: true }), `smartscrape-${level === 'error' ? 'error-report' : 'logs'}-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8');
  };

  return (
    <>
      <PageHeader title="History & logs" sub="Every task run and what happened on each page." />
      <Panel title="Task history" pad={false} className="mb-6">
        {jobs.length === 0 ? (
          <Empty icon={<HistoryIcon size={28} />} title="No tasks have run yet" />
        ) : (
          <div className="max-h-[380px] overflow-auto">
            <table className="data w-full text-[13px]">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Status</th>
                  <th>Trigger</th>
                  <th>Started</th>
                  <th>Duration</th>
                  <th className="text-right">Pages</th>
                  <th className="text-right">New</th>
                  <th className="text-right">Duplicates</th>
                  <th className="text-right">Errors</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id} className={jobFilter === j.id ? 'bg-teal-soft/40' : ''}>
                    <td className="font-medium">
                      <button className="hover:text-teal-dark" onClick={() => go(`results/${j.projectId}`)}>{j.projectName}</button>
                    </td>
                    <td><StatusBadge status={j.status} /></td>
                    <td className="capitalize">{j.trigger}</td>
                    <td>{formatTime(j.startedAt ?? j.createdAt)}</td>
                    <td className="tnum">{duration(j.startedAt, j.finishedAt)}</td>
                    <td className="tnum text-right">{j.pagesVisited}</td>
                    <td className="tnum text-right">{j.recordsAdded}</td>
                    <td className="tnum text-right">{j.duplicates}</td>
                    <td className={`tnum text-right ${j.errors ? 'text-danger' : ''}`}>{j.errors}</td>
                    <td>
                      <Button size="sm" variant="ghost" onClick={() => setJobFilter(jobFilter === j.id ? '' : j.id)}>
                        {jobFilter === j.id ? 'All logs' : 'Logs'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        title={jobFilter ? 'Logs for selected task' : 'Logs'}
        pad={false}
        actions={
          <>
            <select className="input input-sm w-32" value={level} onChange={(e) => setLevel(e.target.value as '' | LogLevel)} aria-label="Level">
              <option value="">All levels</option>
              <option value="info">Info</option>
              <option value="warn">Warnings</option>
              <option value="error">Errors</option>
            </select>
            <Button size="sm" disabled={!shown.length} onClick={exportLogs}>
              <Download size={13} /> {level === 'error' ? 'Error report' : 'Export'} CSV
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                await Logs.clear();
                toast('ok', 'Logs cleared');
              }}
            >
              <Trash2 size={13} /> Clear
            </Button>
          </>
        }
      >
        {shown.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-3">No log entries.</p>
        ) : (
          <ul className="max-h-[520px] divide-y divide-line overflow-auto font-[450]">
            {shown.map((l) => (
              <li key={l.id} className="grid grid-cols-[150px_70px_1fr] gap-3 px-5 py-2 text-[13px]">
                <span className="tnum text-ink-3">{formatTime(l.ts)}</span>
                <span className={`font-medium capitalize ${l.level === 'error' ? 'text-danger' : l.level === 'warn' ? 'text-[#8a5410]' : 'text-teal-dark'}`}>{l.level}</span>
                <span className="min-w-0">
                  <span className="text-ink">{l.message}</span>
                  {(l.url || l.projectId) && (
                    <span className="block truncate text-xs text-ink-3">
                      {projectName(l.projectId)} {l.url && <span className="font-mono">{l.url}</span>}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
