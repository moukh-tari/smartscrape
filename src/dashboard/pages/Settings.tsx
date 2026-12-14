import { useEffect, useState } from 'react';
import { ShieldCheck, Trash2 } from 'lucide-react';
import { db, getSettings, saveSettings, bumpVersion } from '../../shared/db';
import { DEFAULT_SETTINGS } from '../../shared/defaults';
import type { Settings } from '../../shared/types';
import { Button, Modal, PageHeader, Panel, Toggle, useToast } from '../../ui/components';
import { useLive } from '../../ui/hooks';

export function SettingsPage() {
  const toast = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const { data: origins, reload } = useLive(async () => (await chrome.permissions.getAll()).origins ?? []);
  const { data: usage } = useLive(async () => (navigator.storage?.estimate ? navigator.storage.estimate() : null));

  useEffect(() => {
    getSettings().then(setS);
  }, []);
  if (!s) return null;
  const update = async (patch: Partial<Settings>) => {
    const next = { ...s, ...patch };
    setS(next);
    await saveSettings(next);
    toast('ok', 'Settings saved');
  };

  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Task behaviour">
          <div className="flex flex-col gap-5">
            <div>
              <label className="label" htmlFor="wm">Open pages in</label>
              <select id="wm" className="input" value={s.workerMode} onChange={(e) => update({ workerMode: e.target.value as Settings['workerMode'] })}>
                <option value="tab">A background tab in the current window</option>
                <option value="window">A separate unfocused window</option>
              </select>
              <p className="hint">Some sites only load content while visible. If infinite scroll stalls, use a separate window and leave it uncovered.</p>
            </div>
            <div>
              <label className="label" htmlFor="mc">Tasks running at the same time</label>
              <select id="mc" className="input w-32" value={s.maxConcurrentJobs} onChange={(e) => update({ maxConcurrentJobs: Number(e.target.value) })}>
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </div>
            <Toggle checked={s.closeTabWhenDone} onChange={(v) => update({ closeTabWhenDone: v })} label="Close the worker tab when a task ends" />
            <div>
              <label className="label" htmlFor="kl">Log entries to keep</label>
              <select id="kl" className="input w-40" value={s.keepLogs} onChange={(e) => update({ keepLogs: Number(e.target.value) })}>
                {[1000, 5000, 20000, 50000].map((n) => (
                  <option key={n} value={n}>{n.toLocaleString()}</option>
                ))}
              </select>
            </div>
          </div>
        </Panel>
        <Panel title="Export">
          <div className="flex flex-col gap-4">
            <Toggle checked={s.csvFormulaProtection} onChange={(v) => update({ csvFormulaProtection: v })} label="Protect against spreadsheet formula injection" />
            <p className="hint -mt-2 pl-12">Text values starting with =, +, - or @ are prefixed with an apostrophe in CSV, Excel and Sheets exports.</p>
            <Toggle checked={s.csvBom} onChange={(v) => update({ csvBom: v })} label="Add a UTF-8 marker to CSV files (helps Excel show accents correctly)" />
            <Button className="mt-2 self-start" variant="ghost" onClick={() => (setS(DEFAULT_SETTINGS), saveSettings(DEFAULT_SETTINGS).then(() => toast('ok', 'Defaults restored')))}>
              Restore default settings
            </Button>
          </div>
        </Panel>
        <Panel title="Site access" actions={<ShieldCheck size={16} className="text-teal" />}>
          <p className="mb-3 text-sm text-ink-2">SmartScrape can only open sites you approved. Remove access you no longer need.</p>
          {!origins?.length ? (
            <p className="text-sm text-ink-3">No sites approved yet.</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {origins.map((o) => (
                <li key={o} className="flex items-center justify-between px-3 py-2 text-[13px]">
                  <span className="font-mono">{o}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await chrome.permissions.remove({ origins: [o] });
                      reload();
                      toast('ok', `Access removed for ${o}`);
                    }}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Data on this device">
          <p className="text-sm text-ink-2">
            Projects, records and logs are stored in this browser profile only.
            {usage && ` About ${((usage.usage ?? 0) / 1024 / 1024).toFixed(1)} MB in use.`}
          </p>
          <Button className="mt-4" variant="danger" onClick={() => setConfirmWipe(true)}>
            <Trash2 size={14} /> Delete all SmartScrape data
          </Button>
        </Panel>
      </div>
      <Modal
        open={confirmWipe}
        title="Delete all data"
        onClose={() => setConfirmWipe(false)}
        footer={
          <>
            <Button onClick={() => setConfirmWipe(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={async () => {
                const d = await db();
                for (const store of ['projects', 'jobs', 'records', 'logs', 'templates'] as const) await d.clear(store);
                await chrome.alarms.clearAll();
                await chrome.alarms.create('watchdog', { periodInMinutes: 1 });
                bumpVersion(true, true);
                setConfirmWipe(false);
                toast('ok', 'All data deleted');
              }}
            >
              Delete everything
            </Button>
          </>
        }
      >
        <p className="text-sm">All projects, records, templates, task history and logs will be permanently removed. Running tasks should be stopped first.</p>
      </Modal>
    </>
  );
}
