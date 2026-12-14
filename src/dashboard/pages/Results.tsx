import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ClipboardCopy, Columns3, Copy, Download, GripVertical, Table2, Trash2 } from 'lucide-react';
import { Jobs, Projects, RECORDS_VERSION_KEY, Records, getSettings } from '../../shared/db';
import { allFields, normalizeConfig } from '../../shared/defaults';
import { collectColumns, safeFileName, toDelimited, toJson, toTsv, mergeCurrencyColumns, toXlsx, type ExportOptions } from '../../shared/export';
import type { Project, RecordRow } from '../../shared/types';
import { Button, Empty, Modal, PageHeader, Panel, errorText, useToast } from '../../ui/components';
import { downloadBlob, formatTime, requestSiteAccess } from '../../ui/api';
import { fetchThumbnails } from '../../ui/images';
import { go, useLive } from '../../ui/hooks';
import { cellFormats, lastChange, moveColumn, orderColumns } from '../../ui/columns';

const SOURCE_COL = 'Source URL';
const TIME_COL = 'Extracted at';
const SEEN_COL = 'Last seen';
const CHANGE_COL = 'Last change';
const META = new Set([SOURCE_COL, TIME_COL, SEEN_COL, CHANGE_COL]);
const PAGE_SIZE = 50;
const LARGE = 5000;

type Row = RecordRow & { view: Record<string, string> };

const toRow = (r: RecordRow): Row => ({ ...r, view: { ...r.data, [SOURCE_COL]: r.sourceUrl, [TIME_COL]: new Date(r.createdAt).toISOString(), [SEEN_COL]: new Date(r.lastSeenAt ?? r.createdAt).toISOString(), [CHANGE_COL]: lastChange(r) } });

export function inRun(r: RecordRow, jobId: string): boolean {
  return r.jobId === jobId || r.changedJobId === jobId;
}

export function ResultsPage({ projectId, view }: { projectId?: string; view?: string }) {
  const toast = useToast();
  const { data: projects } = useLive(() => Projects.list());
  const project = projects?.find((p) => p.id === projectId);

  useEffect(() => {
    if (!projectId && projects?.length) go(`results/${projects[0].id}`);
  }, [projectId, projects]);

  if (!projects) return null;
  if (!projects.length)
    return (
      <>
        <PageHeader title="Results" />
        <Panel>
          <Empty icon={<Table2 size={28} />} title="No results yet" action={<Button variant="primary" onClick={() => go('projects/new')}>New project</Button>}>
            Extracted records appear here, ready to search, clean and export.
          </Empty>
        </Panel>
      </>
    );
  return (
    <>
      <PageHeader
        title="Results"
        actions={
          <select className="input w-72" value={projectId ?? ''} onChange={(e) => go(`results/${e.target.value}`)} aria-label="Project">
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        }
      />
      {project ? <ResultsTable key={`${project.id}/${view ?? ''}`} project={project} toast={toast} initialRun={view === 'changed' ? 'last' : 'all'} /> : <p className="text-sm text-ink-3">Select a project.</p>}
    </>
  );
}

function ResultsTable({ project, toast, initialRun }: { project: Project; toast: ReturnType<typeof useToast>; initialRun: 'all' | 'last' }) {
  const { data: total } = useLive(() => Records.count(project.id), [project.id], RECORDS_VERSION_KEY);
  const [wantAll, setWantAll] = useState(false);
  const { data: lastJob } = useLive(async () => (await Jobs.forProject(project.id)).filter((j) => j.status !== 'running' && j.status !== 'queued' && j.status !== 'paused').sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt))[0] ?? null, [project.id]);
  const [runFilter, setRunFilter] = useState<'all' | 'last'>(initialRun);
  const [search, setSearch] = useState('');
  const [filterCol, setFilterCol] = useState('');
  const [filterVal, setFilterVal] = useState('');
  const [sort, setSort] = useState<{ col: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<{ id: number; col: string; value: string } | null>(null);
  const [showCols, setShowCols] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busyImages, setBusyImages] = useState('');
  const colsKey = `ss:cols:${project.id}`;
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(colsKey) ?? `["${SOURCE_COL}","${TIME_COL}","${SEEN_COL}"]`)));

  const orderKey = `ss:colorder:${project.id}`;
  const [order, setOrder] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(orderKey) ?? '[]');
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [dragCol, setDragCol] = useState<string | null>(null);
  const [dropCol, setDropCol] = useState<string | null>(null);

  useEffect(() => localStorage.setItem(colsKey, JSON.stringify(Array.from(hidden))), [hidden, colsKey]);
  useEffect(() => {
    if (order.length) localStorage.setItem(orderKey, JSON.stringify(order));
    else localStorage.removeItem(orderKey);
  }, [order, orderKey]);

  const narrowing = !!search.trim() || (!!filterCol && !!filterVal.trim()) || !!sort || runFilter === 'last';
  const full = total !== undefined && (total <= LARGE || narrowing || wantAll);
  const { data: allRecords } = useLive(() => (full ? Records.forProject(project.id) : Promise.resolve(null)), [project.id, full], RECORDS_VERSION_KEY);
  const { data: pageRecords } = useLive(() => (full || total === undefined ? Promise.resolve(null) : Records.page(project.id, page * PAGE_SIZE, PAGE_SIZE)), [project.id, full, total === undefined, page], RECORDS_VERSION_KEY);
  const lastRecords = useRef<RecordRow[] | null>(null);
  const fresh = full ? allRecords : pageRecords;
  if (fresh) lastRecords.current = fresh;
  const records = fresh ?? lastRecords.current;
  const paged = !full && !!pageRecords;
  const loadingAll = full && !allRecords && !!lastRecords.current;
  const rows: Row[] = useMemo(() => (records ?? []).map(toRow), [records]);
  const defaultCols = useMemo(() => {
    const preferred = allFields(normalizeConfig(project.config)).filter((f) => f.enabled).flatMap((f) => (f.type === 'price' ? [f.name, `${f.name} currency`] : [f.name]));
    const cols = collectColumns(rows.map((r) => r.data), preferred).filter((c) => rows.length === 0 || rows.some((r) => c in r.data));
    return [...cols, ...(rows.some((r) => r.changes?.length) ? [CHANGE_COL] : []), SOURCE_COL, TIME_COL, SEEN_COL];
  }, [rows, project]);
  const allCols = useMemo(() => orderColumns(defaultCols, order), [defaultCols, order]);
  const cols = allCols.filter((c) => !hidden.has(c));
  const move = (from: number, to: number) => setOrder(moveColumn(allCols, from, to));
  const customOrder = allCols.some((c, i) => c !== defaultCols[i]);
  const numeric = useMemo(() => new Set(allFields(normalizeConfig(project.config)).filter((f) => f.type === 'number' || f.type === 'price').map((f) => f.name)), [project]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fv = filterVal.trim().toLowerCase();
    const runId = runFilter === 'last' ? lastJob?.id : undefined;
    let out = rows.filter((r) => (!runId || inRun(r, runId)) && (!q || cols.some((c) => (r.view[c] ?? '').toLowerCase().includes(q))) && (!filterCol || !fv || (r.view[filterCol] ?? '').toLowerCase().includes(fv)));
    if (sort) {
      const isNum = numeric.has(sort.col);
      out = [...out].sort((a, b) => {
        const x = a.view[sort.col] ?? '';
        const y = b.view[sort.col] ?? '';
        return (isNum ? (Number(x) || 0) - (Number(y) || 0) : x.localeCompare(y, undefined, { numeric: true })) * sort.dir;
      });
    }
    return out;
  }, [rows, search, filterCol, filterVal, sort, cols, numeric, runFilter, lastJob]);

  const pages = Math.max(1, Math.ceil((paged ? (total ?? 0) : filtered.length) / PAGE_SIZE));
  const current = paged ? filtered : filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  useEffect(() => setPage((p) => Math.min(p, pages - 1)), [pages]);

  const everyRow = async (): Promise<Row[]> => (paged ? (await Records.forProject(project.id)).map(toRow) : rows);
  const pickRows = async () => {
    if (selected.size) return (paged ? rows : filtered).filter((r) => selected.has(r.id!)).map((r) => r.view);
    return (paged ? await everyRow() : filtered).map((r) => r.view);
  };
  const exportRows = async () => mergeCurrencyColumns(await pickRows(), cols);
  const opts = async (): Promise<ExportOptions> => {
    const s = await getSettings();
    return { columns: cols, formulaProtection: s.csvFormulaProtection, bom: s.csvBom, numericColumns: numeric, formats: { ...cellFormats(allFields(normalizeConfig(project.config))), [SOURCE_COL]: 'link' as const, [TIME_COL]: 'date' as const, [SEEN_COL]: 'date' as const } };
  };
  const base = `${safeFileName(project.name)}-${new Date().toISOString().slice(0, 10)}`;

  const doExport = async (kind: 'csv' | 'xlsx' | 'json') => {
    const { rows: data, columns } = await exportRows();
    if (!data.length) return toast('error', 'There are no rows to export');
    const o = { ...(await opts()), columns };
    if (kind === 'csv') downloadBlob(toDelimited(data, o), `${base}.csv`, 'text/csv;charset=utf-8');
    if (kind === 'json') downloadBlob(toJson(data, o), `${base}.json`, 'application/json');
    if (kind === 'xlsx') downloadBlob(toXlsx(data, o, project.name) as BlobPart, `${base}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    toast('ok', `Exported ${data.length} row(s) as ${kind.toUpperCase()}`);
  };

  const imageCols = useMemo(() => {
    const names = new Set(allFields(normalizeConfig(project.config)).filter((f) => f.enabled && f.type === 'image').map((f) => f.name));
    return cols.filter((c) => names.has(c));
  }, [project, cols]);

  const exportWithPictures = async () => {
    const { rows: data, columns } = await exportRows();
    if (!data.length) return toast('error', 'There are no rows to export');
    const imageSet = new Set(imageCols);
    const urls = data.flatMap((r) => imageCols.map((c) => r[c] ?? '')).filter(Boolean);
    const hosts = urls.filter((u) => /^https?:/i.test(u));
    if (hosts.length && !(await requestSiteAccess(hosts.slice(0, 500)))) toast('error', 'Image host access was not granted; pictures from those hosts may be missing.');
    setBusyImages('Fetching pictures…');
    try {
      const { images, failed, skipped } = await fetchThumbnails(urls, (d, t) => setBusyImages(`Fetching pictures ${d}/${t}…`));
      const o = { ...(await opts()), columns };
      downloadBlob(toXlsx(data, { ...o, imageColumns: imageSet, images }, project.name) as BlobPart, `${base}-pictures.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      const notes = [failed ? `${failed} could not be downloaded` : '', skipped ? `${skipped} over the limit were left as links` : ''].filter(Boolean).join(', ');
      toast(failed || skipped ? 'error' : 'ok', `Exported ${data.length} row(s) with ${images.size} picture(s)${notes ? `; ${notes}. Those cells keep the link.` : ''}`);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusyImages('');
    }
  };

  const copySheets = async () => {
    const { rows: data, columns } = await exportRows();
    if (!data.length) return toast('error', 'There are no rows to copy');
    try {
      await navigator.clipboard.writeText(toTsv(data, { ...(await opts()), columns }));
      toast('ok', `Copied ${data.length} row(s). Paste into cell A1 of a Google Sheet.`);
    } catch (e) {
      toast('error', `Clipboard write failed: ${errorText(e)}`);
    }
  };

  const removeDuplicates = async () => {
    const dataCols = cols.filter((c) => !META.has(c));
    const seen = new Set<string>();
    const dupIds: number[] = [];
    for (const r of (await everyRow()).sort((a, b) => a.createdAt - b.createdAt)) {
      const key = dataCols.map((c) => (r.data[c] ?? '').trim().toLowerCase()).join('\u0001');
      if (seen.has(key)) dupIds.push(r.id!);
      else seen.add(key);
    }
    if (!dupIds.length) return toast('ok', 'No duplicates found in the visible columns');
    await Records.removeMany(dupIds);
    toast('ok', `Removed ${dupIds.length} duplicate row(s)`);
  };

  const saveEdit = async () => {
    if (!editing) return;
    const r = rows.find((x) => x.id === editing.id);
    if (r && !META.has(editing.col)) {
      const { view: _v, ...rec } = r;
      void _v;
      await Records.update({ ...rec, data: { ...rec.data, [editing.col]: editing.value } });
    }
    setEditing(null);
  };

  if (!records) return null;
  const allOnPage = current.length > 0 && current.every((r) => selected.has(r.id!));

  return (
    <Panel pad={false}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <select className="input w-52" value={runFilter} onChange={(e) => (setRunFilter(e.target.value as 'all' | 'last'), setPage(0))} aria-label="Which records" disabled={!lastJob && runFilter === 'all'}>
          <option value="all">All records</option>
          <option value="last">New or changed in last run</option>
        </select>
        <input className="input w-56" placeholder="Search all columns" value={search} onChange={(e) => (setSearch(e.target.value), setPage(0))} aria-label="Search" />
        <select className="input w-40" value={filterCol} onChange={(e) => setFilterCol(e.target.value)} aria-label="Filter column">
          <option value="">Filter column…</option>
          {cols.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        {filterCol && <input className="input w-40" placeholder="contains…" value={filterVal} onChange={(e) => (setFilterVal(e.target.value), setPage(0))} aria-label="Filter value" />}
        <div className="relative">
          <Button size="sm" onClick={() => setShowCols((s) => !s)} aria-expanded={showCols}>
            <Columns3 size={14} /> Columns ({cols.length}/{allCols.length})
          </Button>
          {showCols && (
            <div className="absolute left-0 top-9 z-20 w-72 rounded-lg border border-line bg-paper p-2 shadow-xl">
              <p className="px-2 pb-1.5 text-[12px] text-ink-3">Tick to show. Drag or use the arrows to reorder; exports follow this order.</p>
              <div className="max-h-72 overflow-auto">
                {allCols.map((c, i) => (
                  <div
                    key={c}
                    draggable
                    onDragStart={(e) => {
                      setDragCol(c);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', c);
                    }}
                    onDragOver={(e) => {
                      if (!dragCol) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dropCol !== c) setDropCol(c);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragCol) move(allCols.indexOf(dragCol), i);
                      setDragCol(null);
                      setDropCol(null);
                    }}
                    onDragEnd={() => {
                      setDragCol(null);
                      setDropCol(null);
                    }}
                    className={`group flex items-center gap-1 rounded px-1 py-0.5 text-[13px] hover:bg-surface ${dragCol === c ? 'opacity-40' : ''} ${dropCol === c && dragCol !== c ? 'ring-1 ring-teal' : ''}`}
                  >
                    <GripVertical size={13} className="shrink-0 cursor-grab text-ink-3" aria-hidden />
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-1 py-0.5">
                    <input
                      type="checkbox"
                      className="accent-teal"
                      checked={!hidden.has(c)}
                      onChange={() =>
                        setHidden((h) => {
                          const n = new Set(h);
                          if (n.has(c)) n.delete(c);
                          else n.add(c);
                          return n;
                        })
                      }
                    />
                    <span className="truncate">{c}</span>
                    </label>
                    <button className="rounded p-0.5 text-ink-3 hover:bg-line hover:text-ink disabled:opacity-30" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={`Move ${c} up`} title="Move up">
                      <ArrowUp size={13} />
                    </button>
                    <button className="rounded p-0.5 text-ink-3 hover:bg-line hover:text-ink disabled:opacity-30" disabled={i === allCols.length - 1} onClick={() => move(i, i + 1)} aria-label={`Move ${c} down`} title="Move down">
                      <ArrowDown size={13} />
                    </button>
                  </div>
                ))}
              </div>
              <div className="mt-1 flex items-center justify-between border-t border-line pt-2">
                <Button size="sm" variant="ghost" disabled={!customOrder} onClick={() => setOrder([])}>Reset order</Button>
                <Button size="sm" variant="ghost" onClick={() => setShowCols(false)}>Done</Button>
              </div>
            </div>
          )}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => doExport('csv')}><Download size={14} /> CSV</Button>
          <Button size="sm" onClick={() => doExport('xlsx')}><Download size={14} /> Excel</Button>
          {imageCols.length > 0 && (
            <Button size="sm" disabled={!!busyImages} onClick={exportWithPictures} title="Excel file with the pictures embedded in the cells">
              <Download size={14} /> {busyImages || 'Excel + pictures'}
            </Button>
          )}
          <Button size="sm" onClick={() => doExport('json')}><Download size={14} /> JSON</Button>
          <Button size="sm" onClick={copySheets} title="Copy as tab-separated values for Google Sheets"><ClipboardCopy size={14} /> Copy for Sheets</Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface/60 px-4 py-2 text-[13px] text-ink-2">
        <span className="tnum">
          {paged ? `${(total ?? 0).toLocaleString()} rows, loaded a page at a time` : `${filtered.length.toLocaleString()} of ${rows.length.toLocaleString()} rows`}{paged && <button type="button" className="ml-2 text-teal underline" onClick={() => setWantAll(true)}>Load all</button>}{loadingAll && <span className="ml-2 text-ink-3">Loading all rows…</span>}{selected.size ? `, ${selected.size} selected (exports use the selection)` : ''}
        </span>
        <span className="ml-auto flex gap-2">
          {selected.size > 0 && (
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                await Records.removeMany(Array.from(selected));
                toast('ok', `Deleted ${selected.size} row(s)`);
                setSelected(new Set());
              }}
            >
              <Trash2 size={13} /> Delete selected
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={removeDuplicates}><Copy size={13} /> Remove duplicates</Button>
          <Button size="sm" variant="ghost" disabled={!total} onClick={() => setConfirmClear(true)}><Trash2 size={13} /> Clear all</Button>
        </span>
      </div>
      {!total ? (
        <Empty icon={<Table2 size={28} />} title="No records for this project yet" action={<Button variant="primary" onClick={() => go(`projects/${project.id}`)}>Open project</Button>}>
          Run the project and extracted rows appear here as each page is processed.
        </Empty>
      ) : (
        <>
          <div className="max-h-[calc(100vh-300px)] overflow-auto">
            <table className="data w-full text-[13px]">
              <thead>
                <tr>
                  <th className="w-10">
                    <input
                      type="checkbox"
                      className="accent-teal"
                      checked={allOnPage}
                      aria-label="Select page"
                      onChange={() =>
                        setSelected((s) => {
                          const n = new Set(s);
                          current.forEach((r) => (allOnPage ? n.delete(r.id!) : n.add(r.id!)));
                          return n;
                        })
                      }
                    />
                  </th>
                  {cols.map((c) => (
                    <th key={c}>
                      <button className="flex items-center gap-1 hover:text-ink" onClick={() => setSort((s) => (s?.col === c ? (s.dir === 1 ? { col: c, dir: -1 } : null) : { col: c, dir: 1 }))}>
                        {c}
                        {sort?.col === c && (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {current.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <input
                        type="checkbox"
                        className="accent-teal"
                        checked={selected.has(r.id!)}
                        aria-label="Select row"
                        onChange={() =>
                          setSelected((s) => {
                            const n = new Set(s);
                            if (n.has(r.id!)) n.delete(r.id!);
                            else n.add(r.id!);
                            return n;
                          })
                        }
                      />
                    </td>
                    {cols.map((c) =>
                      editing && editing.id === r.id && editing.col === c ? (
                        <td key={c} className="!max-w-none !p-1">
                          <input
                            autoFocus
                            className="input input-sm min-w-[200px]"
                            value={editing.value}
                            onChange={(e) => {
                              const value = e.target.value;
                              setEditing((cur) => (cur ? { ...cur, value } : cur));
                            }}
                            onBlur={saveEdit}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') saveEdit();
                              if (e.key === 'Escape') setEditing(null);
                            }}
                          />
                        </td>
                      ) : (
                        <td
                          key={c}
                          title={META.has(c) ? r.view[c] : `${r.view[c] ?? ''}\n(double-click to edit)`}
                          onDoubleClick={() => !META.has(c) && setEditing({ id: r.id!, col: c, value: r.data[c] ?? '' })}
                          className={numeric.has(c) ? 'tnum text-right' : ''}
                        >
                          <Cell value={c === TIME_COL ? formatTime(r.createdAt) : c === SEEN_COL ? formatTime(r.lastSeenAt ?? r.createdAt) : r.view[c] ?? ''} />
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between px-4 py-2.5 text-[13px] text-ink-2">
            <span>Double-click a cell to edit it.</span>
            <span className="flex items-center gap-2">
              <Button size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
              <span className="tnum">Page {page + 1} of {pages}</span>
              <Button size="sm" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next</Button>
            </span>
          </div>
        </>
      )}
      <Modal
        open={confirmClear}
        title="Clear all records"
        onClose={() => setConfirmClear(false)}
        footer={
          <>
            <Button onClick={() => setConfirmClear(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={async () => {
                await Records.clearProject(project.id);
                setConfirmClear(false);
                setSelected(new Set());
                toast('ok', 'All records cleared');
              }}
            >
              Delete {(total ?? 0).toLocaleString()} record(s)
            </Button>
          </>
        }
      >
        <p className="text-sm">All extracted records of "{project.name}" will be deleted. The project setup is kept.</p>
      </Modal>
    </Panel>
  );
}

function Cell({ value }: { value: string }) {
  if (!value) return <span className="text-ink-3">—</span>;
  if (/^https?:\/\/\S+\.(png|jpe?g|gif|webp|avif|svg)(\?\S*)?$/i.test(value))
    return (
      <a href={value} target="_blank" rel="noreferrer noopener" className="flex items-center gap-2 text-teal-dark hover:underline">
        <img src={value} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-7 w-7 shrink-0 rounded object-cover" />
        <span className="truncate">{value}</span>
      </a>
    );
  if (/^https?:\/\//i.test(value))
    return (
      <a href={value} target="_blank" rel="noreferrer noopener" className="text-teal-dark hover:underline">
        {value}
      </a>
    );
  return <>{value}</>;
}
