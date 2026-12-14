import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, Eye, MousePointerClick, Play, Save, ScanSearch, Wand2 } from 'lucide-react';
import { Projects, Templates } from '../../shared/db';
import { allFields, defaultConfig, normalizeConfig, uid } from '../../shared/defaults';
import { PICKER_KEY_PREFIX, configUrls, type PreviewResult } from '../../shared/messages';
import type { AnalysisResult, Candidate, DetailAnalysis, PaginationMode, PickerResult, Project, ProjectConfig } from '../../shared/types';
import { Button, DataPreview, Modal, PageHeader, Panel, Toggle, errorText, useToast } from '../../ui/components';
import { bg, requestSiteAccess } from '../../ui/api';
import { go } from '../../ui/hooks';
import { saveAsTemplate, startProject } from '../../ui/actions';
import { FieldsEditor } from './FieldsEditor';
import { SOURCE_KEY, keyFieldsFor } from '../../shared/validate';
import { formatInterval } from './Projects';

const INTERVALS = [15, 30, 60, 180, 360, 720, 1440, 10080];

function Step({ n, title, sub, children }: { n: number; title: string; sub?: string; children: ReactNode }) {
  return (
    <Panel
      className="mb-5"
      title={
        <span className="flex items-center gap-3">
          <span className="tnum flex h-6 w-6 items-center justify-center rounded-md bg-ink text-xs font-semibold text-white">{n}</span>
          <span>
            {title}
            {sub && <span className="ml-2 text-[13px] font-normal text-ink-3">{sub}</span>}
          </span>
        </span>
      }
    >
      {children}
    </Panel>
  );
}

function NumberInput({ label, value, onChange, min = 0, hint, step = 1 }: { label: string; value: number; onChange: (n: number) => void; min?: number; hint?: string; step?: number }) {
  const id = `n-${label.replace(/\W+/g, '-')}`;
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} type="number" className="input tnum" min={min} step={step} value={value} onChange={(e) => onChange(Math.max(min, Number(e.target.value) || 0))} />
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

export function ProjectEditor({ id, templateId }: { id?: string; templateId?: string }) {
  const toast = useToast();
  const [project, setProject] = useState<Project | null>(null);
  const [isNew, setIsNew] = useState(!id);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [busy, setBusy] = useState<string>('');
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    (async () => {
      if (id) {
        const p = await Projects.get(id);
        if (!p) {
          toast('error', 'Project not found');
          go('projects');
          return;
        }
        setProject({ ...p, config: normalizeConfig(p.config) });
        await chrome.storage.local.remove(PICKER_KEY_PREFIX + id);
      } else {
        let config = defaultConfig();
        let name = 'Untitled project';
        if (templateId) {
          const t = (await Templates.list()).find((x) => x.id === templateId);
          if (t) {
            config = normalizeConfig(structuredClone(t.config));
            name = `${t.name} project`;
          }
        }
        setProject({ id: uid('p_'), name, createdAt: Date.now(), updatedAt: Date.now(), config });
      }
    })();
  }, [id, templateId, toast]);

  useEffect(() => {
    if (!project) return;
    const key = PICKER_KEY_PREFIX + project.id;
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local' || !changes[key]?.newValue) return;
      const r = changes[key].newValue as PickerResult;
      setProject((p) =>
        p
          ? {
              ...p,
              config: normalizeConfig({
                ...p.config,
                extractionMode: 'visual',
                itemSelector: r.itemSelector,
                fields: r.fields,
                pagination: r.nextSelector ? { ...p.config.pagination, mode: 'next', nextSelector: r.nextSelector } : p.config.pagination,
              }),
            }
          : p,
      );
      toast('ok', `Visual selection received: ${r.fields.length} field(s)`);
      chrome.storage.local.remove(key);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, [project?.id, toast]);

  if (!project) return null;
  const cfg = project.config;
  const setCfg = (patch: Partial<ProjectConfig>) => {
    setDirty(true);
    setProject({ ...project, config: { ...cfg, ...patch } });
  };

  const validate = (): string | null => {
    if (!project.name.trim()) return 'Give the project a name';
    if (cfg.sourceMode === 'single' && !/^https?:\/\//i.test(cfg.startUrl) && cfg.pagination.mode !== 'urlPattern') return 'Enter a start URL beginning with http:// or https://';
    if (cfg.sourceMode === 'list' && !cfg.urls.some((u) => /^https?:\/\//i.test(u))) return 'Add at least one URL to the list';
    if (cfg.sourceMode === 'sitemap' && !/^https?:\/\//i.test(cfg.sitemapUrl)) return 'Enter the sitemap URL';
    if (cfg.pagination.mode === 'urlPattern' && !cfg.pagination.urlPattern?.includes('{page}')) return 'The URL pattern must contain {page}';
    const names = cfg.fields.filter((f) => f.enabled).map((f) => f.name.trim().toLowerCase());
    if (names.some((n) => !n)) return 'Every field needs a column name';
    if (new Set(names).size !== names.length) return 'Column names must be unique';
    for (const f of cfg.fields) {
      if (f.regex) {
        try {
          new RegExp(f.regex);
        } catch {
          return `Invalid regex in field "${f.name}"`;
        }
      }
    }
    if (cfg.limits.delayMaxMs < cfg.limits.delayMinMs) return 'Maximum delay must be at least the minimum delay';
    if (cfg.detail?.enabled) {
      if (!cfg.detail.linkField) return 'Choose which link opens each item page';
      const all = [...names, ...cfg.detail.fields.filter((f) => f.enabled).map((f) => f.name.trim().toLowerCase())];
      if (all.some((n) => !n)) return 'Every item-page field needs a column name';
      if (new Set(all).size !== all.length) return 'Item-page column names must differ from each other and from the list columns';
    }
    return null;
  };

  const save = async (quiet = false): Promise<Project | null> => {
    const err = validate();
    if (err) {
      toast('error', err);
      return null;
    }
    const p: Project = { ...project, name: project.name.trim(), updatedAt: Date.now(), config: { ...cfg, fields: cfg.fields.map((f) => ({ ...f, name: f.name.trim() })) } };
    await Projects.put(p);
    await bg({ type: 'schedule:sync' }).catch(() => undefined);
    setProject(p);
    setDirty(false);
    if (!quiet) toast('ok', 'Project saved');
    if (isNew) {
      setIsNew(false);
      history.replaceState(null, '', `#/projects/${p.id}`);
    }
    return p;
  };

  const firstUrl = configUrls(cfg).find((u) => /^https?:/.test(u)) ?? '';
  const pageUrl = cfg.sourceMode === 'list' ? cfg.urls.find((u) => /^https?:/.test(u)) ?? '' : cfg.sourceMode === 'sitemap' ? cfg.startUrl : cfg.startUrl || (cfg.pagination.urlPattern ?? '').replace('{page}', String(cfg.pagination.startPage ?? 1));

  const analyze = async () => {
    const access = requestSiteAccess([pageUrl, firstUrl]);
    if (!/^https?:/.test(pageUrl)) {
      toast('error', cfg.sourceMode === 'sitemap' ? 'Enter a sample page URL to analyze' : 'Enter a page URL first');
      return;
    }
    if (!(await access)) return toast('error', 'Site access was not granted.');
    setBusy('analyze');
    try {
      const r = await bg<AnalysisResult>({ type: 'analyze:url', url: pageUrl });
      setAnalysis(r);
      if (!r.candidates.length) toast('error', 'No structured data detected on this page');
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy('');
    }
  };

  const applyCandidate = (c: Candidate) => {
    const pg = analysis?.pagination;
    setCfg({
      extractionMode: 'auto',
      itemSelector: c.itemSelector,
      fields: c.fields,
      pagination: pg && pg.mode !== 'none' && c.kind !== 'page' ? { ...cfg.pagination, mode: pg.mode, nextSelector: pg.nextSelector } : cfg.pagination,
    });
    toast('ok', `Using "${c.label}" with ${c.fields.length} fields`);
  };

  const visual = async () => {
    const access = requestSiteAccess([pageUrl, firstUrl]);
    if (!/^https?:/.test(pageUrl)) {
      toast('error', 'Enter a page URL first');
      return;
    }
    if (!(await access)) return toast('error', 'Site access was not granted.');
    const p = await save(true);
    if (!p) return;
    setBusy('visual');
    try {
      await bg({ type: 'picker:start', projectId: p.id, url: pageUrl });
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy('');
    }
  };

  const runPreview = async () => {
    const access = requestSiteAccess(configUrls(cfg));
    const err = validate();
    if (err) return toast('error', err);
    if (!cfg.fields.some((f) => f.enabled)) return toast('error', 'Add at least one enabled field');
    if (!(await access)) return toast('error', 'Site access was not granted.');
    setBusy('preview');
    try {
      setPreview(await bg<PreviewResult>({ type: 'preview', config: cfg }));
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy('');
    }
  };

  const saveAndRun = async () => {
    const access = requestSiteAccess(configUrls(cfg));
    const p = await save(true);
    if (!p) return;
    if (!(await access)) return toast('error', 'Site access was not granted.');
    try {
      await startProject(p);
      toast('ok', `Started "${p.name}"`);
      go('live');
    } catch (e) {
      toast('error', errorText(e));
    }
  };

  const pg = cfg.pagination;
  const setPg = (patch: Partial<typeof pg>) => setCfg({ pagination: { ...pg, ...patch } });
  const lim = cfg.limits;
  const setLim = (patch: Partial<typeof lim>) => setCfg({ limits: { ...lim, ...patch } });
  const enabledNames = cfg.fields.filter((f) => f.enabled).map((f) => f.name);

  return (
    <>
      <PageHeader
        title={isNew ? 'New project' : project.name}
        sub={isNew ? 'Tell SmartScrape where to go and what to collect.' : dirty ? 'You have unsaved changes.' : 'All changes saved.'}
        actions={
          <Button variant="ghost" onClick={() => go('projects')}>
            <ArrowLeft size={15} /> Projects
          </Button>
        }
      />

      <Step n={1} title="Source" sub="Which pages to visit">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <label className="label" htmlFor="pname">Project name</label>
            <input id="pname" className="input" value={project.name} onChange={(e) => (setDirty(true), setProject({ ...project, name: e.target.value }))} />
          </div>
          <div className="md:col-span-2">
            <span className="label">Pages to visit</span>
            <div className="inline-flex rounded-lg border border-line p-0.5" role="radiogroup">
              {([
                ['single', 'One start page'],
                ['list', 'List of URLs'],
                ['sitemap', 'Sitemap'],
              ] as const).map(([v, l]) => (
                <button key={v} role="radio" aria-checked={cfg.sourceMode === v} onClick={() => setCfg({ sourceMode: v })} className={`rounded-md px-3 py-1.5 text-sm ${cfg.sourceMode === v ? 'bg-ink text-white' : 'text-ink-2 hover:text-ink'}`}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          {cfg.sourceMode === 'single' && (
            <div className="md:col-span-2">
              <label className="label" htmlFor="surl">Start URL</label>
              <input id="surl" className="input" placeholder="https://example.com/products" value={cfg.startUrl} onChange={(e) => setCfg({ startUrl: e.target.value.trim() })} />
            </div>
          )}
          {cfg.sourceMode === 'list' && (
            <div className="md:col-span-2">
              <label className="label" htmlFor="ulist">URLs, one per line</label>
              <textarea id="ulist" className="input font-mono text-[12px]" rows={6} value={cfg.urls.join('\n')} onChange={(e) => setCfg({ urls: e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) })} />
              <p className="hint">{cfg.urls.length} URL(s). Each page becomes one or more records. Set the page limit below to at least this number.</p>
            </div>
          )}
          {cfg.sourceMode === 'sitemap' && (
            <>
              <div>
                <label className="label" htmlFor="smurl">Sitemap URL</label>
                <input id="smurl" className="input" placeholder="https://example.com/sitemap.xml" value={cfg.sitemapUrl} onChange={(e) => setCfg({ sitemapUrl: e.target.value.trim() })} />
              </div>
              <div>
                <label className="label" htmlFor="smf">Only URLs containing</label>
                <input id="smf" className="input" placeholder="/product/  or  /\/p\/\d+/" value={cfg.sitemapFilter} onChange={(e) => setCfg({ sitemapFilter: e.target.value })} />
                <p className="hint">Plain text match, or a /regex/ in slashes.</p>
              </div>
              <div className="md:col-span-2">
                <label className="label" htmlFor="smsample">Sample page (used for analysis and the visual selector)</label>
                <input id="smsample" className="input" placeholder="https://example.com/product/123" value={cfg.startUrl} onChange={(e) => setCfg({ startUrl: e.target.value.trim() })} />
                <SitemapCheck url={cfg.sitemapUrl} filter={cfg.sitemapFilter} limit={lim.maxPages} />
              </div>
            </>
          )}
        </div>
      </Step>

      <Step n={2} title="Extraction" sub="Detect data automatically or point at it">
        <div className="grid gap-3 md:grid-cols-3">
          <ModeCard active={cfg.extractionMode === 'auto'} icon={<Wand2 size={18} />} title="Automatic" text="Scan the page for lists, tables, cards and contact details." onClick={() => setCfg({ extractionMode: 'auto' })} />
          <ModeCard active={cfg.extractionMode === 'visual'} icon={<MousePointerClick size={18} />} title="Visual" text="Open the page and click the values you want. Similar items are found for you." onClick={() => setCfg({ extractionMode: 'visual' })} />
          <ModeCard active={cfg.extractionMode === 'manual'} icon={<ScanSearch size={18} />} title="Manual" text="Write your own CSS selectors and extraction rules." onClick={() => setCfg({ extractionMode: 'manual' })} />
        </div>
        {cfg.extractionMode === 'auto' && (
          <div className="mt-5">
            <Button variant="primary" busy={busy === 'analyze'} onClick={analyze}>
              <Wand2 size={15} /> Analyze page
            </Button>
            <span className="ml-3 text-sm text-ink-3">{pageUrl || 'Enter a URL above first.'}</span>
            {analysis && (
              <div className="mt-5 flex flex-col gap-4">
                <p className="text-sm text-ink-2">
                  Pagination: <span className="font-medium text-ink">{analysis.pagination.label}</span>
                </p>
                {analysis.candidates.map((c) => {
                  const selected = cfg.itemSelector === c.itemSelector && cfg.extractionMode === 'auto' && cfg.fields.length > 0;
                  return (
                    <div key={c.id} className={`rounded-lg border p-4 ${selected ? 'border-teal bg-teal-soft/40' : 'border-line'}`}>
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <div>
                          <div className="font-semibold">{c.label}</div>
                          <div className="font-mono text-xs text-ink-3">{c.itemSelector || 'whole page'} · {c.fields.length} fields</div>
                        </div>
                        <Button size="sm" variant={selected ? 'secondary' : 'primary'} onClick={() => applyCandidate(c)}>
                          {selected ? 'Selected' : 'Use this data'}
                        </Button>
                      </div>
                      <DataPreview rows={c.sample} max={3} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
        {cfg.extractionMode === 'visual' && (
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button variant="primary" busy={busy === 'visual'} onClick={visual}>
              <MousePointerClick size={15} /> Open page and select fields
            </Button>
            <span className="text-sm text-ink-3">The page opens in a new tab. Click values, then press "Save" in the SmartScrape panel; you come back here automatically.</span>
          </div>
        )}
      </Step>

      <Step n={3} title="Fields" sub="Columns in your results">
        <div className="mb-4 grid gap-4 md:grid-cols-[1fr_auto]">
          <div>
            <label className="label" htmlFor="isel">Repeated item selector</label>
            <input id="isel" className="input font-mono text-[12px]" placeholder="Leave empty to extract one record per page" value={cfg.itemSelector} onChange={(e) => setCfg({ itemSelector: e.target.value })} />
            <p className="hint">Each element matching this CSS selector becomes one row. Field selectors are evaluated inside it.</p>
          </div>
          <div className="flex items-start pt-6">
            <Button busy={busy === 'preview'} onClick={runPreview}>
              <Eye size={15} /> Preview extraction
            </Button>
          </div>
        </div>
        <FieldsEditor fields={cfg.fields} onChange={(fields) => setCfg({ fields })} />
      </Step>

      <Step n={4} title="Item pages" sub="Optional: open each item's own page for more fields">
        <DetailPanel cfg={cfg} setCfg={setCfg} pageUrl={pageUrl} />
      </Step>

      <Step n={5} title="Navigation and limits" sub="How to move through pages">
        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <label className="label" htmlFor="pmode">Pagination</label>
            <select id="pmode" className="input" value={cfg.sourceMode === 'single' ? pg.mode : 'none'} disabled={cfg.sourceMode !== 'single'} onChange={(e) => setPg({ mode: e.target.value as PaginationMode })}>
              <option value="none">Single page only</option>
              <option value="next">Follow "Next" button or link</option>
              <option value="loadMore">Click "Load more" button</option>
              <option value="scroll">Infinite scroll</option>
              <option value="urlPattern">URL pattern (?page=N)</option>
            </select>
            {cfg.sourceMode !== 'single' && <p className="hint">Each listed URL is visited once.</p>}
          </div>
          {cfg.sourceMode === 'single' && (pg.mode === 'next' || pg.mode === 'loadMore') && (
            <div className="md:col-span-2">
              <label className="label" htmlFor="nsel">Button selector (optional)</label>
              <input id="nsel" className="input font-mono text-[12px]" placeholder="Auto-detect" value={pg.nextSelector ?? ''} onChange={(e) => setPg({ nextSelector: e.target.value })} />
              <p className="hint">Leave empty to detect it on every page. Links are followed directly; buttons are clicked.</p>
            </div>
          )}
          {cfg.sourceMode === 'single' && pg.mode === 'scroll' && <NumberInput label="Maximum scrolls" value={pg.maxScrolls ?? 20} min={1} onChange={(n) => setPg({ maxScrolls: n })} />}
          {cfg.sourceMode === 'single' && pg.mode === 'urlPattern' && (
            <>
              <div>
                <label className="label" htmlFor="upat">URL pattern</label>
                <input id="upat" className="input font-mono text-[12px]" placeholder="https://example.com/list?page={page}" value={pg.urlPattern ?? ''} onChange={(e) => setPg({ urlPattern: e.target.value.trim() })} />
              </div>
              <NumberInput label="First page number" value={pg.startPage ?? 1} onChange={(n) => setPg({ startPage: n })} />
            </>
          )}
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-3">
          <NumberInput label="Maximum pages" value={lim.maxPages} min={1} onChange={(n) => setLim({ maxPages: n })} hint="Total pages (or load-more clicks) per run" />
          <NumberInput label="Maximum records" value={lim.maxRecords} onChange={(n) => setLim({ maxRecords: n })} hint="0 means no limit" />
          <NumberInput label="Retries per page" value={lim.retries} hint="Up to 5" onChange={(n) => setLim({ retries: Math.min(5, n) })} />
          <NumberInput label="Minimum delay (seconds)" step={0.5} value={lim.delayMinMs / 1000} onChange={(n) => setLim({ delayMinMs: Math.round(n * 1000) })} hint="Wait between pages to stay polite" />
          <NumberInput label="Maximum delay (seconds)" step={0.5} value={lim.delayMaxMs / 1000} onChange={(n) => setLim({ delayMaxMs: Math.round(n * 1000) })} />
          <NumberInput label="Page timeout (seconds)" min={5} value={lim.pageTimeoutMs / 1000} onChange={(n) => setLim({ pageTimeoutMs: Math.max(5, n) * 1000 })} />
        </div>
      </Step>

      <Step n={6} title="Quality and automation">
        <div className="grid gap-6 md:grid-cols-2">
          <div className="flex flex-col gap-3">
            <Toggle checked={cfg.dedupe.enabled} onChange={(v) => setCfg({ dedupe: { ...cfg.dedupe, enabled: v } })} label="Recognize records already collected" />
            {cfg.dedupe.enabled && (
              <div className="pl-12">
                <div className="mb-3 inline-flex rounded-lg border border-line p-0.5" role="radiogroup" aria-label="When a record is seen again">
                  {([
                    ['update', 'Update it and track changes'],
                    ['skip', 'Skip it'],
                  ] as const).map(([v, l]) => (
                    <button key={v} role="radio" aria-checked={(cfg.dedupe.mode ?? 'update') === v} onClick={() => setCfg({ dedupe: { ...cfg.dedupe, mode: v } })} className={`rounded-md px-3 py-1 text-[13px] ${(cfg.dedupe.mode ?? 'update') === v ? 'bg-ink text-white' : 'text-ink-2 hover:text-ink'}`}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {cfg.dedupe.enabled && enabledNames.length > 0 && (
              <div className="pl-12">
                <p className="mb-2 text-[13px] text-ink-2">
                  The same record is recognized when these columns match.{' '}
                  {cfg.dedupe.keyFields.some((k) => enabledNames.includes(k)) ? '' : <>None checked: using <b>{autoKeyLabel(cfg)}</b>.</>}
                </p>
                <div className="flex flex-wrap gap-2">
                  {enabledNames.map((n) => {
                    const on = cfg.dedupe.keyFields.includes(n);
                    return (
                      <button key={n} onClick={() => setCfg({ dedupe: { ...cfg.dedupe, keyFields: on ? cfg.dedupe.keyFields.filter((k) => k !== n) : [...cfg.dedupe.keyFields, n] } })} className={`rounded-full border px-2.5 py-0.5 text-xs ${on ? 'border-teal bg-teal-soft text-teal-dark' : 'border-line text-ink-2'}`} aria-pressed={on}>
                        {n}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <Toggle checked={cfg.respectRobots} onChange={(v) => setCfg({ respectRobots: v })} label="Respect robots.txt rules and crawl delay" />
          </div>
          <div className="flex flex-col gap-3">
            <Toggle checked={cfg.schedule.enabled} onChange={(v) => setCfg({ schedule: { ...cfg.schedule, enabled: v } })} label="Run automatically on a schedule" />
            {cfg.schedule.enabled && (
              <div className="pl-12">
                <label className="label" htmlFor="sint">Repeat every</label>
                <select id="sint" className="input w-48" value={cfg.schedule.intervalMinutes} onChange={(e) => setCfg({ schedule: { ...cfg.schedule, intervalMinutes: Number(e.target.value) } })}>
                  {INTERVALS.map((m) => (
                    <option key={m} value={m}>{formatInterval(m)}</option>
                  ))}
                </select>
                <p className="hint">Runs while Chrome is open. New rows are added; known rows are {(cfg.dedupe.mode ?? 'update') === 'update' && cfg.dedupe.enabled ? 'updated and their changes recorded' : 'skipped'}.</p>
              </div>
            )}
            <AlertsBlock cfg={cfg} setCfg={setCfg} />
          </div>
        </div>
      </Step>

      <div className="sticky bottom-0 -mx-8 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-paper/95 px-8 py-3 backdrop-blur">
        {!isNew && (
          <Button
            variant="ghost"
            onClick={async () => {
              const p = await save(true);
              if (p) {
                await saveAsTemplate(p.name, `Saved from project "${p.name}"`, p);
                toast('ok', 'Saved as template');
              }
            }}
          >
            Save as template
          </Button>
        )}
        {!isNew && (
          <Button variant="ghost" onClick={() => go(`results/${project.id}`)}>
            View results
          </Button>
        )}
        <Button onClick={() => save()}>
          <Save size={15} /> Save
        </Button>
        <Button variant="primary" onClick={saveAndRun}>
          <Play size={15} /> Save and start
        </Button>
      </div>

      <Modal open={!!preview} title="Extraction preview" wide onClose={() => setPreview(null)} footer={<Button onClick={() => setPreview(null)}>Close</Button>}>
        {preview && (
          <>
            <p className="mb-3 text-sm text-ink-2">
              {preview.itemCount} item(s) matched on <span className="break-all font-medium text-ink">{preview.url}</span>. Showing {preview.records.length} cleaned record(s)
              {preview.invalid ? `, ${preview.invalid} with validation issues` : ''}
              {preview.dropped ? `, ${preview.dropped} empty or incomplete skipped` : ''}.
            </p>
            {preview.coverage?.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-1.5" aria-label="Field coverage">
                {preview.coverage.map((c) => {
                  const full = c.total > 0 && c.filled === c.total;
                  const none = c.filled === 0;
                  return (
                    <span key={c.field} title={full ? 'Found on every item' : `Empty on ${c.total - c.filled} of ${c.total} items`} className={`tnum rounded-full border px-2.5 py-0.5 text-xs ${full ? 'border-line text-ink-2' : none ? 'border-danger/40 bg-danger-soft text-danger' : 'border-amber/50 bg-amber/10 text-[#8a5410]'}`}>
                      {c.field} {c.filled}/{c.total}
                    </span>
                  );
                })}
              </div>
            )}
            <DataPreview rows={preview.records} max={25} />
          </>
        )}
      </Modal>
    </>
  );
}

function AlertsBlock({ cfg, setCfg }: { cfg: ProjectConfig; setCfg: (patch: Partial<ProjectConfig>) => void }) {
  const a = cfg.alerts ?? { enabled: false, onNew: true, onChange: true, field: '', direction: 'any' as const };
  const setA = (patch: Partial<typeof a>) => setCfg({ alerts: { ...a, ...patch } });
  const names = allFields(cfg).filter((f) => f.enabled).map((f) => f.name);
  const numeric = new Set(allFields(cfg).filter((f) => f.type === 'price' || f.type === 'number').map((f) => f.name));
  const updates = cfg.dedupe.enabled && (cfg.dedupe.mode ?? 'update') === 'update';
  return (
    <>
      <Toggle checked={a.enabled} onChange={(v) => setA({ enabled: v })} label="Show a Chrome notification after a run" />
      {a.enabled && (
        <div className="flex flex-col gap-2 pl-12 text-[13px] text-ink-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-teal" checked={a.onNew} onChange={(e) => setA({ onNew: e.target.checked })} /> When new records appear
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-teal" checked={a.onChange} disabled={!updates} onChange={(e) => setA({ onChange: e.target.checked })} /> When a known record changes
          </label>
          {!updates && <p className="hint">Change alerts need "Recognize records already collected" set to "Update it and track changes".</p>}
          {a.onChange && updates && (
            <div className="flex flex-wrap items-center gap-2">
              <select className="input input-sm w-48" value={a.field} onChange={(e) => setA({ field: e.target.value, direction: numeric.has(e.target.value) ? a.direction : 'any' })} aria-label="Field to watch">
                <option value="">Any column</option>
                {names.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
              {numeric.has(a.field) && (
                <select className="input input-sm w-36" value={a.direction} onChange={(e) => setA({ direction: e.target.value as typeof a.direction })} aria-label="Direction">
                  <option value="any">changes</option>
                  <option value="down">goes down</option>
                  <option value="up">goes up</option>
                </select>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}

function DetailPanel({ cfg, setCfg, pageUrl }: { cfg: ProjectConfig; setCfg: (patch: Partial<ProjectConfig>) => void; pageUrl: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ link: string; sample: Record<string, string> } | null>(null);
  const d = cfg.detail ?? { enabled: false, mode: 'fast' as const, concurrency: 4, linkField: '', fields: [], onlyNew: true, maxPerRun: 500 };
  const setD = (patch: Partial<typeof d>) => setCfg({ detail: { ...d, ...patch } });
  const links = cfg.fields.filter((f) => f.enabled && (f.type === 'url' || f.source === 'href'));
  const analyzeItem = async () => {
    const access = requestSiteAccess([pageUrl, ...configUrls(cfg)]);
    if (!d.linkField) return toast('error', 'Choose which link to follow first');
    if (!(await access)) return toast('error', 'Site access was not granted.');
    setBusy(true);
    try {
      const r = await bg<DetailAnalysis & { link: string }>({ type: 'detail:analyze', config: { ...cfg, detail: d } });
      setD({ fields: r.fields, enabled: true });
      setFound({ link: r.link, sample: r.sample });
      toast(r.fields.length ? 'ok' : 'error', r.fields.length ? `Found ${r.fields.length} field(s) on the item page` : 'No structured data found on the item page; add fields manually');
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <Toggle checked={d.enabled} onChange={(v) => setD({ enabled: v, linkField: d.linkField || links[0]?.name || '' })} label="Open each item's link and collect more fields from its page" />
      {d.enabled && (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <div>
              <label className="label" htmlFor="dlink">Link to follow</label>
              <select id="dlink" className="input" value={d.linkField} onChange={(e) => setD({ linkField: e.target.value })}>
                <option value="">Choose a link column…</option>
                {links.map((f) => (
                  <option key={f.id} value={f.name}>{f.name}</option>
                ))}
              </select>
              {!links.length && <p className="hint">Add a list field with Value "Link URL" first.</p>}
            </div>
            <NumberInput label="Maximum item pages per run" value={d.maxPerRun} min={1} onChange={(n) => setD({ maxPerRun: n })} />
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 text-[13px] text-ink-2">
                <input type="checkbox" className="accent-teal" checked={d.onlyNew} onChange={(e) => setD({ onlyNew: e.target.checked })} />
                Only open pages of items not collected yet
              </label>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <label className="label" htmlFor="dmode">How to open item pages</label>
              <select id="dmode" className="input" value={d.mode ?? 'fast'} onChange={(e) => setD({ mode: e.target.value as 'fast' | 'browser' })}>
                <option value="fast">Fast: download each page's HTML, several at a time</option>
                <option value="browser">Browser tab: load each page fully (slow, for pages built by JavaScript)</option>
              </select>
              <p className="hint">Fast mode switches to browser tabs by itself if the downloaded pages lack the fields.</p>
            </div>
            {(d.mode ?? 'fast') === 'fast' && <NumberInput label="Pages at a time" value={d.concurrency ?? 4} min={1} onChange={(n) => setD({ concurrency: Math.min(8, n) })} hint="1 to 8" />}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" busy={busy} onClick={analyzeItem}>
              <Wand2 size={15} /> Analyze an item page
            </Button>
            <span className="text-sm text-ink-3">Reads structured data (JSON-LD), meta tags and spec tables from the first item's page.</span>
          </div>
          {found && (
            <div className="rounded-lg border border-line p-3">
              <p className="mb-2 break-all text-[13px] text-ink-2">Sample from <span className="font-mono text-[12px] text-ink">{found.link}</span></p>
              <DataPreview rows={[found.sample]} max={1} />
            </div>
          )}
          <FieldsEditor fields={d.fields} onChange={(fields) => setD({ fields })} selectorLabel="CSS selector (on the item page)" reserved={cfg.fields.filter((f) => f.enabled).map((f) => f.name)} />
          <p className="hint">Browser tabs wait the same delay as list pages; fast mode only follows the site's robots.txt Crawl-delay. Preview fetches the first 3 item pages.</p>
        </>
      )}
    </div>
  );
}

function autoKeyLabel(cfg: ProjectConfig): string {
  const keys = keyFieldsFor({ ...cfg, dedupe: { ...cfg.dedupe, keyFields: [] } });
  if (!keys.length) return 'all columns';
  return keys.map((k) => (k === SOURCE_KEY ? 'the page URL' : `"${k}"`)).join(' + ');
}

function ModeCard({ active, icon, title, text, onClick }: { active: boolean; icon: ReactNode; title: string; text: string; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={active} className={`rounded-lg border p-4 text-left transition-colors ${active ? 'border-teal bg-teal-soft/50' : 'border-line hover:border-ink-3'}`}>
      <div className={`mb-2 flex items-center gap-2 font-semibold ${active ? 'text-teal-dark' : ''}`}>
        {icon} {title}
      </div>
      <p className="text-[13px] leading-relaxed text-ink-2">{text}</p>
    </button>
  );
}

function SitemapCheck({ url, filter, limit }: { url: string; filter: string; limit: number }) {
  const toast = useToast();
  const [result, setResult] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="mt-3">
      <Button
        size="sm"
        busy={busy}
        onClick={async () => {
          const access = requestSiteAccess([url]);
          if (!(await access)) return toast('error', 'Site access was not granted.');
          setBusy(true);
          try {
            setResult(await bg<string[]>({ type: 'sitemap:resolve', url, filter, limit }));
          } catch (e) {
            toast('error', errorText(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        Check sitemap
      </Button>
      {result && (
        <div className="mt-2 rounded-lg border border-line bg-surface p-3 text-[12px]">
          <p className="mb-1 font-medium">{result.length} matching URL(s) (up to the page limit of {limit})</p>
          <ul className="max-h-32 overflow-auto font-mono text-ink-2">
            {result.slice(0, 50).map((u) => (
              <li key={u} className="truncate">{u}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
