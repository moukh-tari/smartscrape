import { useRef } from 'react';
import { Download, LayoutTemplate, Plus, Trash2, Upload } from 'lucide-react';
import { Templates } from '../../shared/db';
import { normalizeConfig, uid } from '../../shared/defaults';
import type { Template } from '../../shared/types';
import { Button, Empty, PageHeader, Panel, errorText, useToast } from '../../ui/components';
import { downloadBlob, formatTime } from '../../ui/api';
import { go, useLive } from '../../ui/hooks';

export function TemplatesPage() {
  const toast = useToast();
  const { data } = useLive(() => Templates.list());
  const fileRef = useRef<HTMLInputElement>(null);

  const importFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      const list: Partial<Template>[] = Array.isArray(parsed) ? parsed : [parsed];
      let n = 0;
      for (const t of list) {
        if (!t || typeof t !== 'object' || !t.config || !t.name) continue;
        await Templates.put({ id: uid('t_'), name: String(t.name).slice(0, 120), description: String(t.description ?? '').slice(0, 500), createdAt: Date.now(), config: normalizeConfig(t.config) });
        n++;
      }
      toast(n ? 'ok' : 'error', n ? `Imported ${n} template(s)` : 'No valid templates found in that file');
    } catch (e) {
      toast('error', `Could not import: ${errorText(e)}`);
    }
  };

  if (!data) return null;
  return (
    <>
      <PageHeader
        title="Templates"
        sub="Reusable extraction setups: fields, selectors, pagination and limits."
        actions={
          <>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0]).finally(() => (e.target.value = ''))} />
            <Button onClick={() => fileRef.current?.click()}>
              <Upload size={15} /> Import
            </Button>
            <Button disabled={!data.length} onClick={() => downloadBlob(JSON.stringify(data, null, 2), 'smartscrape-templates.json', 'application/json')}>
              <Download size={15} /> Export all
            </Button>
          </>
        }
      />
      <Panel pad={false}>
        {data.length === 0 ? (
          <Empty icon={<LayoutTemplate size={28} />} title="No templates yet">
            Save any project as a template from the Projects list or the project editor, or import a template file.
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {data.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{t.name}</div>
                  {t.description && <div className="text-[13px] text-ink-2">{t.description}</div>}
                  <div className="mt-1 text-xs text-ink-3">
                    {t.config.fields.filter((f) => f.enabled).length} fields, {t.config.pagination.mode === 'none' ? 'no pagination' : `pagination: ${t.config.pagination.mode}`}, saved {formatTime(t.createdAt)}
                  </div>
                </div>
                <Button size="sm" variant="primary" onClick={() => go(`projects/new/${t.id}`)}>
                  <Plus size={13} /> New project from template
                </Button>
                <Button size="sm" variant="ghost" title="Export" onClick={() => downloadBlob(JSON.stringify(t, null, 2), `template-${t.name.replace(/\W+/g, '-')}.json`, 'application/json')}>
                  <Download size={14} />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  title="Delete"
                  onClick={async () => {
                    await Templates.remove(t.id);
                    toast('ok', 'Template deleted');
                  }}
                >
                  <Trash2 size={14} className="text-danger" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
