import { Plus, Play, Rows3 } from 'lucide-react';
import { Jobs, Logs, Records } from '../../shared/db';
import { Button, Empty, PageHeader, Panel, ProgressBar, StatusBadge, errorText, useToast } from '../../ui/components';
import { go, useLive } from '../../ui/hooks';
import { relTime } from '../../ui/api';
import { projectStats, startProject } from '../../ui/actions';

export function OverviewPage() {
  const toast = useToast();
  const { data } = useLive(async () => {
    const [{ projects, counts }, jobs, total, logs] = await Promise.all([projectStats(), Jobs.list(500), Records.count(), Logs.recent(12)]);
    return { projects, counts, jobs, total, logs };
  });
  if (!data) return null;
  const { projects, counts, jobs, total, logs } = data;
  const active = jobs.filter((j) => j.status === 'running' || j.status === 'queued' || j.status === 'paused');
  const completed = jobs.filter((j) => j.status === 'completed').length;
  const failed = jobs.filter((j) => j.status === 'failed').length;

  const stats = [
    { label: 'Records extracted', value: total.toLocaleString() },
    { label: 'Projects', value: projects.length },
    { label: 'Active tasks', value: active.length, accent: active.length > 0 },
    { label: 'Completed tasks', value: completed },
    { label: 'Failed tasks', value: failed, danger: failed > 0 },
  ];

  return (
    <>
      <PageHeader
        title="Dashboard"
        sub="Everything SmartScrape has collected on this device."
        actions={
          <Button variant="primary" onClick={() => go('projects/new')}>
            <Plus size={16} /> New project
          </Button>
        }
      />
      <div className="mb-6 grid grid-cols-2 overflow-hidden rounded-xl border border-line bg-paper md:grid-cols-5">
        {stats.map((s, i) => (
          <div key={s.label} className={`px-5 py-4 ${i ? 'border-l border-line' : ''}`}>
            <div className={`tnum text-[28px] font-semibold leading-none ${s.accent ? 'text-amber' : s.danger ? 'text-danger' : ''}`}>{s.value}</div>
            <div className="mt-2 text-[13px] text-ink-2">{s.label}</div>
          </div>
        ))}
      </div>

      {active.length > 0 && (
        <Panel title="Running now" className="mb-6" actions={<Button size="sm" onClick={() => go('live')}>Open live view</Button>}>
          <div className="flex flex-col gap-4">
            {active.slice(0, 4).map((j) => (
              <div key={j.id} className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-2">
                <div className="flex items-center gap-3">
                  <span className="font-medium">{j.projectName}</span>
                  <StatusBadge status={j.status} />
                </div>
                <span className="tnum text-sm text-ink-2">{j.recordsAdded.toLocaleString()} records · page {j.pagesVisited}</span>
                <div className="col-span-2">
                  <ProgressBar value={j.progress} live={j.status === 'running'} />
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <Panel title="Projects" pad={false} actions={<Button size="sm" variant="ghost" onClick={() => go('projects')}>See all</Button>}>
          {projects.length === 0 ? (
            <Empty icon={<Rows3 size={28} />} title="No projects yet" action={<Button variant="primary" onClick={() => go('projects/new')}>Create your first project</Button>}>
              A project remembers which site to visit, what to extract and how to move through pages.
            </Empty>
          ) : (
            <ul className="divide-y divide-line">
              {projects.slice(0, 6).map((p) => (
                <li key={p.id} className="flex items-center gap-4 px-5 py-3">
                  <button className="min-w-0 flex-1 text-left" onClick={() => go(`projects/${p.id}`)}>
                    <div className="truncate font-medium hover:text-teal-dark">{p.name}</div>
                    <div className="truncate text-xs text-ink-3">{p.config.startUrl || `${p.config.urls.length} URLs`} · last run {relTime(p.lastRunAt)}</div>
                  </button>
                  <button className="tnum text-sm text-ink-2 hover:text-teal-dark" onClick={() => go(`results/${p.id}`)}>
                    {(counts[p.id] ?? 0).toLocaleString()} rows
                  </button>
                  <Button
                    size="sm"
                    onClick={async () => {
                      try {
                        await startProject(p);
                        toast('ok', `Started "${p.name}"`);
                        go('live');
                      } catch (e) {
                        toast('error', errorText(e));
                      }
                    }}
                  >
                    <Play size={13} /> Run
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Recent activity" pad={false}>
          {logs.length === 0 ? (
            <p className="px-5 py-6 text-sm text-ink-3">Activity appears here once a task runs.</p>
          ) : (
            <ul className="divide-y divide-line">
              {logs.map((l) => (
                <li key={l.id} className="flex gap-3 px-5 py-2.5 text-[13px]">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${l.level === 'error' ? 'bg-danger' : l.level === 'warn' ? 'bg-amber' : 'bg-teal'}`} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2">{l.message}</span>
                    <span className="text-xs text-ink-3">{relTime(l.ts)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
