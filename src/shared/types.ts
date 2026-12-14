export type FieldType =
  | 'text'
  | 'number'
  | 'price'
  | 'email'
  | 'phone'
  | 'url'
  | 'image'
  | 'date'
  | 'address';

export type FieldSource = 'text' | 'href' | 'src' | 'attr' | 'jsonld' | 'spec';

export type FieldTransform = 'none' | 'lowercase' | 'uppercase' | 'number' | 'stripPrefix';

export interface FieldDef {
  id: string;
  name: string;
  selector: string;
  source: FieldSource;
  attr?: string;
  type: FieldType;
  regex?: string;
  transform?: FieldTransform;
  required?: boolean;
  multiple?: boolean;
  defaultValue?: string;
  pick?: 'first' | 'last' | 'min' | 'max';
  enabled: boolean;
}

export type PaginationMode = 'none' | 'next' | 'loadMore' | 'scroll' | 'urlPattern';

export interface PaginationConfig {
  mode: PaginationMode;
  nextSelector?: string;
  urlPattern?: string;
  startPage?: number;
  maxScrolls?: number;
}

export type SourceMode = 'single' | 'list' | 'sitemap';
export type ExtractionMode = 'auto' | 'visual' | 'manual';

export interface Limits {
  maxPages: number;
  maxRecords: number;
  delayMinMs: number;
  delayMaxMs: number;
  pageTimeoutMs: number;
  retries: number;
}

export type DedupeMode = 'update' | 'skip';

export interface ProjectConfig {
  sourceMode: SourceMode;
  startUrl: string;
  urls: string[];
  sitemapUrl: string;
  sitemapFilter: string;
  extractionMode: ExtractionMode;
  itemSelector: string;
  fields: FieldDef[];
  pagination: PaginationConfig;
  limits: Limits;
  dedupe: { enabled: boolean; keyFields: string[]; mode?: DedupeMode };
  schedule: { enabled: boolean; intervalMinutes: number };
  respectRobots: boolean;
  detail?: DetailConfig;
  alerts?: AlertConfig;
}

export interface AlertConfig {
  enabled: boolean;
  onNew: boolean;
  onChange: boolean;
  field: string;
  direction: 'any' | 'down' | 'up';
}

export interface RunSummary {
  added: number;
  changed: number;
  matched: number;
  examples: string[];
}

export type DetailMode = 'fast' | 'browser';

export interface DetailFetch {
  url: string;
  finalUrl?: string;
  ok: boolean;
  raw?: Record<string, string>;
  status?: number;
  blocked?: string;
  error?: string;
}

export interface DetailConfig {
  enabled: boolean;
  mode?: DetailMode;
  concurrency?: number;
  linkField: string;
  fields: FieldDef[];
  onlyNew: boolean;
  maxPerRun: number;
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  lastRunAt?: number;
  keySig?: string;
  config: ProjectConfig;
}

export type JobStatus = 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'stopped';

export interface PageCursor {
  count: number;
  last: string;
}

export interface Job {
  id: string;
  projectId: string;
  projectName: string;
  status: JobStatus;
  trigger: 'manual' | 'schedule';
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  queue: string[];
  visited: string[];
  currentUrl: string;
  onPage: boolean;
  initialized: boolean;
  consecutiveEmpty: number;
  pagesVisited: number;
  stepsOnPage: number;
  pageCursor?: PageCursor;
  recordsAdded: number;
  recordsUpdated?: number;
  fieldStats?: Record<string, { filled: number; total: number }>;
  duplicates: number;
  invalid: number;
  errors: number;
  lastError?: string;
  tabId?: number;
  windowId?: number;
  detailTabId?: number;
  detailVisited?: number;
  detailMode?: DetailMode;
  summary?: RunSummary;
  progress: number;
  totalEstimate?: number;
}

export interface RecordRow {
  id?: number;
  projectId: string;
  jobId: string;
  hash: string;
  data: Record<string, string>;
  sourceUrl: string;
  createdAt: number;
  updatedAt?: number;
  lastSeenAt?: number;
  changedJobId?: string;
  changes?: FieldChange[];
}

export interface FieldChange {
  at: number;
  field: string;
  from: string;
  to: string;
}

export type LogLevel = 'info' | 'warn' | 'error';

export interface LogEntry {
  id?: number;
  ts: number;
  level: LogLevel;
  message: string;
  projectId?: string;
  jobId?: string;
  url?: string;
}

export interface Template {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  config: ProjectConfig;
}

export interface Settings {
  workerMode: 'tab' | 'window';
  maxConcurrentJobs: number;
  csvFormulaProtection: boolean;
  csvBom: boolean;
  closeTabWhenDone: boolean;
  keepLogs: number;
}

export interface Candidate {
  id: string;
  kind: 'list' | 'table' | 'page';
  label: string;
  itemSelector: string;
  count: number;
  fields: FieldDef[];
  sample: Record<string, string>[];
  score: number;
}

export interface PaginationDetection {
  mode: PaginationMode;
  nextSelector?: string;
  label: string;
}

export interface AnalysisResult {
  url: string;
  title: string;
  candidates: Candidate[];
  pagination: PaginationDetection;
}

export interface RawExtraction {
  url: string;
  itemCount: number;
  records: Record<string, string>[];
}

export interface PickerResult {
  projectId: string;
  itemSelector: string;
  fields: FieldDef[];
  nextSelector?: string;
  url: string;
}

export interface DetailAnalysis {
  url: string;
  title: string;
  fields: FieldDef[];
  sample: Record<string, string>;
}
