import { useState } from 'react';
import { CalendarClock, Copy, FolderKanban, LayoutTemplate, Pencil, Play, Plus, Table2, Trash2 } from 'lucide-react';
import type { Project } from '../../shared/types';
import { Button, Empty, Modal, PageHeader, Panel, errorText, useToast } from '../../ui/components';
import { go, useLive } from '../../ui/hooks';
import { relTime } from '../../ui/api';
import { deleteProject, duplicateProject, projectStats, saveAsTemplate, startProject } from '../../ui/actions';

export function ProjectsPage() {
  const toast = useToast();
  const { data } = useLive(projectStats);
  const [query, setQuery] = useState('');
  const [toDelete, setToDelete] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [tpl, setTpl] = useState<{ p: Project; name: string; desc: string } | null>(null);
  if (!data) return null;
  const list = data.projects.filter((p) => !query || `${p.name} ${p.config.startUrl}`.toLowerCase().includes(query.toLowerCase()));

  const run = async (p: Project) => {
    try {
      await startProject(p);
      toast('ok', `Started "${p.name}"`);
      go('live');
    } catch (e) {
      toast('error', errorText(e));
    }
  };

  return (
    <>
      <PageHeader
        title="Projects"
        sub="Saved extraction setups. Run them again any time, or on a schedule."
        actions={
          <>
            <input className="input w-60" placeholder="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search projects" />
            <Button variant="primary" onClick={() => go('projects/new')}>
              <Plus size={16} /> New project
            </Button>
          </>
        }
      />
      <Panel pad={false}>
        {list.length === 0 ? (
          <Empty icon={<FolderKanban size={28} />} title={data.projects.length ? 'No project matches your search' : 'No projects yet'} action={!data.projects.length && <Button variant="primary" onClick={() => go('projects/new')}>New project</Button>}>
            {!data.projects.length && 'Start with a page URL. SmartScrape detects lists, tables and fields for you.'}
          </Empty>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-ink-2">
                <th className="px-5 py-2.5 font-semibold">Project</th>
                <th className="px-3 py-2.5 font-semibold">Mode</th>
                <th className="px-3 py-2.5 text-right font-semibold">Records</th>
                <th className="px-3 py-2.5 font-semibold">Last run</th>
                <th className="px-5 py-2.5 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.map((p) => (
                <tr key={p.id} className="hover:bg-surface/60">
                  <td className="max-w-[360px] px-5 py-3">
                    <button className="block max-w-full text-left" onClick={() => go(`projects/${p.id}`)}>
                      <div className="truncate font-medium hover:text-teal-dark">{p.name}</div>
                      <div className="truncate text-xs text-ink-3">
                        {p.config.sourceMode === 'single' ? p.config.startUrl : p.config.sourceMode === 'list' ? `${p.config.urls.length} URLs` : p.config.sitemapUrl}
                      </div>
                    </button>
                  </td>
                  <td className="px-3 py-3 text-ink-2">
                    <div className="capitalize">{p.config.extractionMode} · {p.config.fields.filter((f) => f.enabled).length} fields</div>
                    {p.config.schedule.enabled && (
                      <div className="mt-0.5 flex items-center gap-1 text-xs text-teal-dark">
                        <CalendarClock size={12} /> every {formatInterval(p.config.schedule.intervalMinutes)}
                      </div>
                    )}
                  </td>
                  <td className="tnum px-3 py-3 text-right">{(data.counts[p.id] ?? 0).toLocaleString()}</td>
                  <td className="px-3 py-3 text-ink-2">{relTime(p.lastRunAt)}</td>
                  <td className="px-5 py-3">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="primary" onClick={() => run(p)} title="Run now">
                        <Play size={13} /> Run
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => go(`projects/${p.id}`)} title="Edit">
                        <Pencil size={14} />
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => go(`results/${p.id}`)} title="Results">
                        <Table2 size={14} />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Duplicate"
                        onClick={async () => {
                          const c = await duplicateProject(p);
                          toast('ok', `Created "${c.name}"`);
                        }}
                      >
                        <Copy size={14} />
                      </Button>
                      <Button size="sm" variant="ghost" title="Save as template" onClick={() => setTpl({ p, name: p.name, desc: '' })}>
                        <LayoutTemplate size={14} />
                      </Button>
                      <Button size="sm" variant="ghost" title="Delete" onClick={() => setToDelete(p)}>
                        <Trash2 size={14} className="text-danger" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      <Modal
        open={!!toDelete}
        title="Delete project"
        onClose={() => setToDelete(null)}
        footer={
          <>
            <Button onClick={() => setToDelete(null)}>Cancel</Button>
            <Button
              variant="danger"
              busy={deleting}
              disabled={deleting}
              onClick={async () => {
                if (!toDelete || deleting) return;
                setDeleting(true);
                try {
                  await deleteProject(toDelete);
                  toast('ok', `Deleted "${toDelete.name}"`);
                  setToDelete(null);
                } catch (e) {
                  toast('error', errorText(e));
                } finally {
                  setDeleting(false);
                }
              }}
            >
              Delete project and its records
            </Button>
          </>
        }
      >
        <p className="text-sm">
          "{toDelete?.name}" and its {(toDelete && data.counts[toDelete.id]) || 0} extracted records will be removed from this device. This cannot be undone.
        </p>
      </Modal>

      <Modal
        open={!!tpl}
        title="Save as template"
        onClose={() => setTpl(null)}
        footer={
          <>
            <Button onClick={() => setTpl(null)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!tpl?.name.trim()}
              onClick={async () => {
                if (!tpl) return;
                await saveAsTemplate(tpl.name.trim(), tpl.desc.trim(), tpl.p);
                toast('ok', 'Template saved');
                setTpl(null);
              }}
            >
              Save template
            </Button>
          </>
        }
      >
        {tpl && (
          <div className="flex flex-col gap-4">
            <div>
              <label className="label" htmlFor="tpl-name">Template name</label>
              <input id="tpl-name" className="input" value={tpl.name} onChange={(e) => setTpl({ ...tpl, name: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="tpl-desc">Description</label>
              <textarea id="tpl-desc" className="input" rows={3} value={tpl.desc} onChange={(e) => setTpl({ ...tpl, desc: e.target.value })} />
              <p className="hint">Templates keep fields, selectors, pagination and limits so you can reuse them on similar pages.</p>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

export function formatInterval(min: number): string {
  if (min % 10080 === 0) return `${min / 10080} week${min / 10080 > 1 ? 's' : ''}`;
  if (min % 1440 === 0) return `${min / 1440} day${min / 1440 > 1 ? 's' : ''}`;
  if (min % 60 === 0) return `${min / 60} h`;
  return `${min} min`;
}
