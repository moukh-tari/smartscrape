import { useState } from 'react';
import { Activity, AlertTriangle, Pause, Play, Square, Table2 } from 'lucide-react';
import { Jobs, Logs } from '../../shared/db';
import type { Job } from '../../shared/types';
import { Button, Empty, PageHeader, Panel, ProgressBar, StatusBadge, errorText, useToast } from '../../ui/components';
import { bg, formatTime, relTime } from '../../ui/api';
import { go, useLive } from '../../ui/hooks';
import { coverageNotes } from '../../shared/quality';

function Metric({ label, value, tone }: { label: string; value: number | string; tone?: 'danger' | 'muted' }) {
  return (
    <div>
      <div className={`tnum text-xl font-semibold ${tone === 'danger' ? 'text-danger' : tone === 'muted' ? 'text-ink-2' : ''}`}>{value}</div>
      <div className="text-xs text-ink-3">{label}</div>
    </div>
  );
}

function JobCard({ job }: { job: Job }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const { data: logs } = useLive(() => Logs.recent(6, { jobId: job.id }), [job.id]);
  const act = async (type: 'job:pause' | 'job:resume' | 'job:stop') => {
    setBusy(type);
    try {
      await bg({ type, jobId: job.id });
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy('');
    }
  };
  const live = job.status === 'running';
  return (
    <Panel className={live ? 'border-amber/50' : ''}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <h3 className="text-[17px] font-semibold">{job.projectName}</h3>
            <StatusBadge status={job.status} />
            {job.trigger === 'schedule' && <span className="text-xs text-ink-3">scheduled run</span>}
          </div>
          <p className="mt-1 truncate text-[13px] text-ink-2" title={job.currentUrl}>
            {job.status === 'queued' ? 'Waiting for a free slot' : <>Current page: <span className="font-mono text-[12px]">{job.currentUrl || '—'}</span></>}
          </p>
        </div>
        <div className="flex gap-2">
          {(job.status === 'running' || job.status === 'queued') && (
            <Button size="sm" busy={busy === 'job:pause'} onClick={() => act('job:pause')}>
              <Pause size={13} /> Pause
            </Button>
          )}
          {job.status === 'paused' && (
            <Button size="sm" variant="primary" busy={busy === 'job:resume'} onClick={() => act('job:resume')}>
              <Play size={13} /> Resume
            </Button>
          )}
          <Button size="sm" variant="danger" busy={busy === 'job:stop'} onClick={() => act('job:stop')}>
            <Square size={12} /> Stop
          </Button>
          <Button size="sm" variant="ghost" onClick={() => go(`results/${job.projectId}`)}>
            <Table2 size={13} /> Results
          </Button>
        </div>
      </div>
      <div className="my-4">
        <ProgressBar value={job.progress} live={live} />
        <div className="mt-1 text-right text-xs text-ink-3 tnum">{Math.round(job.progress * 100)}%</div>
      </div>
      <div className="grid grid-cols-3 gap-4 md:grid-cols-7">
        <Metric label="New records" value={job.recordsAdded.toLocaleString()} />
        <Metric label="Changed" value={(job.recordsUpdated ?? 0).toLocaleString()} tone={job.recordsUpdated ? undefined : 'muted'} />
        <Metric label="Pages" value={job.pagesVisited} />
        <Metric label="In queue" value={job.queue.length} tone="muted" />
        <Metric label="Already known" value={job.duplicates} tone="muted" />
        <Metric label="Validation issues" value={job.invalid} tone="muted" />
        <Metric label="Errors" value={job.errors} tone={job.errors ? 'danger' : 'muted'} />
      </div>
      {job.lastError && (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span className="break-words">{job.lastError}</span>
        </div>
      )}
      <FieldNotes job={job} />
      {logs && logs.length > 0 && (
        <ul className="mt-4 border-t border-line pt-3 text-[12px] text-ink-2">
          {logs.map((l) => (
            <li key={l.id} className="flex gap-3 py-0.5">
              <span className="tnum w-16 shrink-0 text-ink-3">{new Date(l.ts).toLocaleTimeString()}</span>
              <span className={l.level === 'error' ? 'text-danger' : l.level === 'warn' ? 'text-[#8a5410]' : ''}>{l.message}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function LivePage() {
  const { data } = useLive(() => Jobs.list(30));
  if (!data) return null;
  const active = data.filter((j) => ['running', 'queued', 'paused'].includes(j.status));
  const recent = data.filter((j) => !active.includes(j)).slice(0, 8);
  return (
    <>
      <PageHeader title="Live tasks" sub="Progress updates as each page is processed. Closing this tab does not stop a task." />
      {active.length === 0 ? (
        <Panel>
          <Empty icon={<Activity size={28} />} title="Nothing is running" action={<Button variant="primary" onClick={() => go('projects')}>Go to projects</Button>}>
            Start a project and its progress appears here in real time.
          </Empty>
        </Panel>
      ) : (
        <div className="flex flex-col gap-5">
          {active.map((j) => (
            <JobCard key={j.id} job={j} />
          ))}
        </div>
      )}
      {recent.length > 0 && (
        <Panel title="Recently finished" className="mt-6" pad={false}>
          <ul className="divide-y divide-line">
            {recent.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center gap-4 px-5 py-3 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{j.projectName}</span>
                <StatusBadge status={j.status} />
                <span className="tnum text-ink-2">{j.recordsAdded} new / {j.pagesVisited} pages</span>
                <span className="text-ink-3" title={formatTime(j.finishedAt)}>{relTime(j.finishedAt)}</span>
                {(j.status === 'failed' || j.status === 'stopped') && <ResumeButton job={j} />}
                {j.status === 'failed' && j.lastError && <p className="w-full break-words text-[13px] text-danger">{j.lastError}</p>}
                <div className="w-full">
                  <FieldNotes job={j} compact />
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}

function FieldNotes({ job, compact }: { job: Job; compact?: boolean }) {
  const notes = coverageNotes(job.fieldStats).filter((n) => !compact || n.level === 'warn');
  if (!notes.length) return null;
  return (
    <ul className={`${compact ? 'mt-1' : 'mt-4'} flex flex-col gap-1 text-[13px]`}>
      {notes.map((n) => (
        <li key={n.field} className={`flex items-start gap-2 rounded-lg px-3 py-1.5 ${n.level === 'warn' ? 'border border-amber/40 bg-amber/10 text-[#8a5410]' : 'text-ink-2'}`}>
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{n.message}</span>
        </li>
      ))}
    </ul>
  );
}

function ResumeButton({ job }: { job: Job }) {
  const toast = useToast();
  return (
    <Button
      size="sm"
      onClick={() =>
        bg({ type: 'job:resume', jobId: job.id })
          .then(() => toast('ok', 'Task resumed from where it stopped'))
          .catch((e) => toast('error', errorText(e)))
      }
    >
      <Play size={13} /> Resume
    </Button>
  );
}
