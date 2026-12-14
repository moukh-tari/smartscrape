import { useEffect, useState } from 'react';
import { ExternalLink, MousePointerClick, Pause, Play, ScanSearch, Square, Table2, List, FileText } from 'lucide-react';
import { Jobs, Projects, Records } from '../shared/db';
import { defaultConfig, uid } from '../shared/defaults';
import type { AnalysisResult, Candidate, Job, Project } from '../shared/types';
import { bg } from '../ui/api';
import { Button, ProgressBar, StatusBadge, errorText } from '../ui/components';
import { useLive } from '../ui/hooks';

interface ActiveTab {
  id: number;
  url: string;
  title: string;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function projectFrom(tab: ActiveTab, analysis?: AnalysisResult, c?: Candidate): Project {
  const cfg = defaultConfig(tab.url);
  if (c) {
    cfg.extractionMode = 'auto';
    cfg.itemSelector = c.itemSelector;
    cfg.fields = c.fields;
    const pg = analysis?.pagination;
    if (pg && pg.mode !== 'none' && c.kind !== 'page') cfg.pagination = { ...cfg.pagination, mode: pg.mode, nextSelector: pg.nextSelector };
    if (c.kind === 'page') cfg.limits.maxPages = 1;
  } else {
    cfg.extractionMode = 'visual';
  }
  const now = Date.now();
  const label = c ? c.label : 'Visual selection';
  return { id: uid('p_'), name: `${hostOf(tab.url)} – ${label}`.slice(0, 80), createdAt: now, updatedAt: now, config: cfg };
}

const KIND_ICON = { list: List, table: Table2, page: FileText } as const;

export function Popup() {
  const [tab, setTab] = useState<ActiveTab>();
  const [analysis, setAnalysis] = useState<AnalysisResult>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const { data } = useLive(async () => {
    const [jobs, projects, total] = await Promise.all([Jobs.byStatus('running', 'queued', 'paused'), Projects.list(), Records.count()]);
    return { jobs: jobs.sort((a, b) => b.createdAt - a.createdAt), projects: projects.length, total };
  });

  useEffect(() => {
    chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => {
      if (t?.id !== undefined) setTab({ id: t.id, url: t.url ?? '', title: t.title ?? '' });
    });
  }, []);

  const scrapable = !!tab && /^https?:/.test(tab.url);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  };

  const analyze = () =>
    run('analyze', async () => {
      const r = await bg<AnalysisResult>({ type: 'analyze:tab', tabId: tab!.id });
      setAnalysis(r);
      if (!r.candidates.length) setError('No structured data detected on this page. Try visual selection.');
    });

  const create = (c: Candidate) =>
    run(c.id, async () => {
      const p = projectFrom(tab!, analysis, c);
      await Projects.put(p);
      await bg({ type: 'open:dashboard', hash: `/projects/${p.id}` });
      window.close();
    });

  const visual = () =>
    run('visual', async () => {
      const p = projectFrom(tab!);
      await Projects.put(p);
      await bg({ type: 'picker:start', projectId: p.id, tabId: tab!.id });
      window.close();
    });

  const control = (job: Job, action: 'job:pause' | 'job:resume' | 'job:stop') =>
    run(job.id + action, async () => {
      await bg({ type: action, jobId: job.id });
    });

  const openDashboard = (hash?: string) =>
    run('dash', async () => {
      await bg({ type: 'open:dashboard', hash });
      window.close();
    });

  return (
    <div className="w-[380px] bg-surface text-ink">
      <header className="flex items-center justify-between border-b border-line bg-paper px-4 py-3">
        <div className="flex items-center gap-2">
          <img src="icons/icon32.png" alt="" className="h-6 w-6" />
          <span className="text-[15px] font-semibold tracking-tight">SmartScrape</span>
        </div>
        <Button size="sm" variant="ghost" onClick={() => openDashboard()}>
          Dashboard <ExternalLink size={13} />
        </Button>
      </header>

      <div className="space-y-3 p-4">
        <section className="rounded-xl border border-line bg-paper p-4">
          <p className="label mb-1">Current page</p>
          <p className="truncate text-sm font-medium" title={tab?.title}>{tab?.title || '—'}</p>
          <p className="truncate text-xs text-ink-3" title={tab?.url}>{tab?.url || ''}</p>
          {scrapable ? (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button variant="primary" busy={busy === 'analyze'} disabled={!!busy} onClick={analyze}>
                <ScanSearch size={15} /> Analyze page
              </Button>
              <Button busy={busy === 'visual'} disabled={!!busy} onClick={visual}>
                <MousePointerClick size={15} /> Visual select
              </Button>
            </div>
          ) : (
            <p className="mt-3 rounded-md bg-surface px-3 py-2 text-xs text-ink-2">Open a regular web page (http or https) to analyze it.</p>
          )}
          {error && <p className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">{error}</p>}
        </section>

        {analysis && analysis.candidates.length > 0 && (
          <section className="rounded-xl border border-line bg-paper">
            <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
              <span className="text-sm font-semibold">Detected data</span>
              <span className="text-xs text-ink-3">Pagination: {analysis.pagination.label}</span>
            </header>
            <ul className="max-h-[260px] divide-y divide-line overflow-auto">
              {analysis.candidates.slice(0, 6).map((c) => {
                const Icon = KIND_ICON[c.kind];
                return (
                  <li key={c.id} className="flex items-center gap-3 px-4 py-2.5">
                    <Icon size={16} className="shrink-0 text-teal" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{c.label}</p>
                      <p className="truncate text-xs text-ink-3">
                        {c.count} item{c.count === 1 ? '' : 's'} · {c.fields.map((f) => f.name).slice(0, 4).join(', ')}
                      </p>
                    </div>
                    <Button size="sm" busy={busy === c.id} disabled={!!busy} onClick={() => create(c)}>
                      Use
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {data && data.jobs.length > 0 && (
          <section className="rounded-xl border border-line bg-paper">
            <header className="border-b border-line px-4 py-2.5 text-sm font-semibold">Active tasks</header>
            <ul className="divide-y divide-line">
              {data.jobs.slice(0, 3).map((j) => (
                <li key={j.id} className="space-y-2 px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <button className="truncate text-left text-sm font-medium hover:text-teal-dark" onClick={() => openDashboard('/live')}>
                      {j.projectName}
                    </button>
                    <StatusBadge status={j.status} />
                  </div>
                  <ProgressBar value={j.progress} live={j.status === 'running'} />
                  <div className="flex items-center justify-between text-xs text-ink-2">
                    <span className="tnum">
                      {j.recordsAdded} records · {j.pagesVisited} pages
                    </span>
                    <div className="flex gap-1">
                      {j.status === 'paused' ? (
                        <Button size="sm" variant="ghost" aria-label="Resume" disabled={!!busy} onClick={() => control(j, 'job:resume')}>
                          <Play size={13} />
                        </Button>
                      ) : (
                        <Button size="sm" variant="ghost" aria-label="Pause" disabled={!!busy} onClick={() => control(j, 'job:pause')}>
                          <Pause size={13} />
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" aria-label="Stop" disabled={!!busy} onClick={() => control(j, 'job:stop')}>
                        <Square size={13} />
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button className="rounded-xl border border-line bg-paper px-4 py-3 text-left hover:border-teal" onClick={() => openDashboard('/projects')}>
            <p className="tnum text-xl font-semibold">{data?.projects ?? '—'}</p>
            <p className="text-xs text-ink-2">Projects</p>
          </button>
          <button className="rounded-xl border border-line bg-paper px-4 py-3 text-left hover:border-teal" onClick={() => openDashboard('/')}>
            <p className="tnum text-xl font-semibold">{data?.total.toLocaleString() ?? '—'}</p>
            <p className="text-xs text-ink-2">Records stored</p>
          </button>
        </div>
      </div>
    </div>
  );
}
