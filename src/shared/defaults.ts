import type { FieldDef, ProjectConfig, Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  workerMode: 'tab',
  maxConcurrentJobs: 2,
  csvFormulaProtection: true,
  csvBom: true,
  closeTabWhenDone: true,
  keepLogs: 5000,
};

export function uid(prefix = ''): string {
  const rnd = crypto.getRandomValues(new Uint8Array(8));
  return prefix + Array.from(rnd, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function defaultConfig(startUrl = ''): ProjectConfig {
  return {
    sourceMode: 'single',
    startUrl,
    urls: [],
    sitemapUrl: '',
    sitemapFilter: '',
    extractionMode: 'auto',
    itemSelector: '',
    fields: [],
    pagination: { mode: 'none', maxScrolls: 20, startPage: 1, urlPattern: '' },
    limits: {
      maxPages: 10,
      maxRecords: 1000,
      delayMinMs: 1500,
      delayMaxMs: 3500,
      pageTimeoutMs: 30000,
      retries: 2,
    },
    dedupe: { enabled: true, keyFields: [], mode: 'update' },
    schedule: { enabled: false, intervalMinutes: 1440 },
    respectRobots: true,
    detail: { enabled: false, mode: 'fast', concurrency: 4, linkField: '', fields: [], onlyNew: true, maxPerRun: 500 },
    alerts: { enabled: false, onNew: true, onChange: true, field: '', direction: 'any' },
  };
}

export function newField(partial: Partial<FieldDef> = {}): FieldDef {
  return {
    id: uid('f_'),
    name: 'New field',
    selector: '',
    source: 'text',
    type: 'text',
    transform: 'none',
    enabled: true,
    ...partial,
  };
}

export function normalizeConfig(cfg: Partial<ProjectConfig>): ProjectConfig {
  const base = defaultConfig();
  return {
    ...base,
    ...cfg,
    pagination: { ...base.pagination, ...(cfg.pagination ?? {}) },
    limits: { ...base.limits, ...(cfg.limits ?? {}) },
    dedupe: { ...base.dedupe, ...(cfg.dedupe ?? {}) },
    schedule: { ...base.schedule, ...(cfg.schedule ?? {}) },
    fields: (cfg.fields ?? []).map((f) => newField(f)),
    urls: cfg.urls ?? [],
    detail: { ...base.detail!, ...(cfg.detail ?? {}), fields: (cfg.detail?.fields ?? []).map((f) => newField(f)) },
    alerts: { ...base.alerts!, ...(cfg.alerts ?? {}) },
  };
}

export function detailOn(cfg: ProjectConfig): boolean {
  return !!cfg.detail?.enabled && !!cfg.detail.linkField && cfg.detail.fields.some((f) => f.enabled);
}

export function allFields(cfg: ProjectConfig): FieldDef[] {
  return detailOn(cfg) ? [...cfg.fields, ...cfg.detail!.fields] : cfg.fields;
}
