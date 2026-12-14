import type { AnalysisResult, DetailAnalysis, DetailFetch, FieldDef, PickerResult, ProjectConfig, RawExtraction } from './types';

export type BgRequest =
  | { type: 'job:start'; projectId: string }
  | { type: 'job:pause'; jobId: string }
  | { type: 'job:resume'; jobId: string }
  | { type: 'job:stop'; jobId: string }
  | { type: 'analyze:url'; url: string }
  | { type: 'analyze:tab'; tabId: number }
  | { type: 'preview'; config: ProjectConfig }
  | { type: 'detail:analyze'; config: ProjectConfig; url?: string }
  | { type: 'picker:start'; projectId: string; url?: string; tabId?: number }
  | { type: 'picker:result'; result: PickerResult }
  | { type: 'picker:cancel'; projectId: string }
  | { type: 'project:delete'; projectId: string }
  | { type: 'schedule:sync' }
  | { type: 'sitemap:resolve'; url: string; filter: string; limit: number }
  | { type: 'open:dashboard'; hash?: string };

export type ContentRequest =
  | { type: 'ping' }
  | { type: 'waitReady'; itemSelector: string; timeoutMs: number }
  | { type: 'analyze' }
  | { type: 'analyzeDetail' }
  | { type: 'fetchDetails'; urls: string[]; fields: FieldDef[]; concurrency: number; gapMs: number; timeoutMs: number }
  | { type: 'extract'; itemSelector: string; fields: FieldDef[] }
  | { type: 'findNext'; selector?: string; mode: 'next' | 'loadMore' }
  | { type: 'click'; selector?: string; mode: 'next' | 'loadMore'; itemSelector?: string; timeoutMs?: number }
  | { type: 'scroll'; itemSelector: string; timeoutMs: number }
  | { type: 'picker:start'; projectId: string; itemSelector?: string; fields?: FieldDef[]; nextSelector?: string };

export const PICKER_KEY_PREFIX = 'ss:picker:';

export interface PreviewResult {
  url: string;
  itemCount: number;
  records: Record<string, string>[];
  invalid: number;
  dropped: number;
  coverage: { field: string; filled: number; total: number }[];
}

export interface NextInfo {
  found: boolean;
  disabled: boolean;
  href?: string;
  selector?: string;
  label?: string;
}

export type ContentResponseMap = {
  ping: { ok: true };
  waitReady: { matched: number; blocked?: string };
  analyze: AnalysisResult;
  analyzeDetail: DetailAnalysis;
  fetchDetails: DetailFetch[];
  extract: RawExtraction;
  findNext: NextInfo;
  click: { clicked: boolean; grew?: boolean };
  scroll: { grew: boolean; itemCount: number };
  'picker:start': { started: boolean };
};

export interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export function toEnvelope<T>(p: Promise<T>, send: (r: Envelope<T>) => void): true {
  p.then(
    (data) => send({ ok: true, data }),
    (e: unknown) => send({ ok: false, error: e instanceof Error ? e.message : String(e) }),
  );
  return true;
}

export function originPatterns(urls: string[]): string[] {
  const set = new Set<string>();
  for (const raw of urls) {
    try {
      const u = new URL(raw);
      if (!/^https?:$/.test(u.protocol)) continue;
      const host = u.hostname.replace(/^www\./, '');
      set.add(`*://${host}/*`);
      set.add(`*://*.${host}/*`);
    } catch {
      /* ignore invalid */
    }
  }
  return Array.from(set);
}

export function configUrls(cfg: ProjectConfig): string[] {
  if (cfg.sourceMode === 'list') return cfg.urls;
  if (cfg.sourceMode === 'sitemap') return [cfg.sitemapUrl, cfg.startUrl].filter(Boolean);
  return [cfg.startUrl, cfg.pagination.urlPattern?.replace('{page}', '1') ?? ''].filter(Boolean);
}
