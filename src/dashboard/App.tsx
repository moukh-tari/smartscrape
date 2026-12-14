import type { ReactNode } from 'react';
import { Activity, FolderKanban, History, LayoutGrid, LayoutTemplate, Settings, Table2 } from 'lucide-react';
import { Jobs } from '../shared/db';
import { useHashRoute, useLive } from '../ui/hooks';
import { OverviewPage } from './pages/Overview';
import { ProjectsPage } from './pages/Projects';
import { ProjectEditor } from './pages/ProjectEditor';
import { LivePage } from './pages/Live';
import { ResultsPage } from './pages/Results';
import { TemplatesPage } from './pages/Templates';
import { HistoryPage } from './pages/History';
import { SettingsPage } from './pages/Settings';

const NAV: { path: string; label: string; icon: ReactNode }[] = [
  { path: '', label: 'Dashboard', icon: <LayoutGrid size={17} /> },
  { path: 'projects', label: 'Projects', icon: <FolderKanban size={17} /> },
  { path: 'live', label: 'Live tasks', icon: <Activity size={17} /> },
  { path: 'results', label: 'Results', icon: <Table2 size={17} /> },
  { path: 'templates', label: 'Templates', icon: <LayoutTemplate size={17} /> },
  { path: 'history', label: 'History & logs', icon: <History size={17} /> },
  { path: 'settings', label: 'Settings', icon: <Settings size={17} /> },
];

export function App() {
  const route = useHashRoute();
  const [section, param, extra] = route;
  const { data: active } = useLive(() => Jobs.byStatus('running', 'queued'), []);
  const activeCount = active?.length ?? 0;

  let page: ReactNode;
  switch (section ?? '') {
    case 'projects':
      page = param ? <ProjectEditor key={`${param}/${extra ?? ''}`} id={param === 'new' ? undefined : param} templateId={param === 'new' ? extra : undefined} /> : <ProjectsPage />;
      break;
    case 'live':
      page = <LivePage />;
      break;
    case 'results':
      page = <ResultsPage projectId={param} view={extra} />;
      break;
    case 'templates':
      page = <TemplatesPage />;
      break;
    case 'history':
      page = <HistoryPage />;
      break;
    case 'settings':
      page = <SettingsPage />;
      break;
    default:
      page = <OverviewPage />;
  }

  return (
    <div className="flex h-full">
      <aside className="flex w-[232px] shrink-0 flex-col border-r border-line bg-paper">
        <div className="flex items-center gap-2.5 px-5 pb-6 pt-5">
          <img src="icons/icon48.png" alt="" className="h-8 w-8" />
          <div>
            <div className="text-[16px] font-semibold leading-tight">SmartScrape</div>
            <div className="text-xs text-ink-3">Local web data extraction</div>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 px-3" aria-label="Main">
          {NAV.map((n) => {
            const on = (section ?? '') === n.path;
            return (
              <a
                key={n.path}
                href={`#/${n.path}`}
                aria-current={on ? 'page' : undefined}
                className={`relative flex items-center gap-3 rounded-md px-3 py-2 text-sm ${on ? 'bg-teal-soft font-semibold text-teal-dark' : 'text-ink-2 hover:bg-surface hover:text-ink'}`}
              >
                {on && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-teal" />}
                {n.icon}
                <span className="flex-1">{n.label}</span>
                {n.path === 'live' && activeCount > 0 && <span className="tnum rounded-full bg-amber px-1.5 text-xs font-semibold text-white">{activeCount}</span>}
              </a>
            );
          })}
        </nav>
        <p className="px-5 py-4 text-xs leading-relaxed text-ink-3">Data is stored on this device only. Nothing is uploaded.</p>
      </aside>
      <main className="min-w-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-[1280px] px-8 py-7">{page}</div>
      </main>
    </div>
  );
}
