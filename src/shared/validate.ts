import type { FieldDef, FieldType, ProjectConfig } from './types';

export const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/;
export const PHONE_RE = /(?:\+|00)?\d[\d\s().\-]{6,}\d/;
export const PRICE_RE = /(?:[$€£¥₹₩₽¢]|\b(?:USD|EUR|GBP|JPY|CAD|AUD|CHF|MAD|DH|AED|SAR|INR|CNY)\b)\s?\d|\d[\d.,\s]*\s?(?:[$€£¥₹₩₽]|\b(?:USD|EUR|GBP|MAD|DH|AED|SAR|INR|CHF)\b)/i;
export const URL_RE = /^https?:\/\/[^\s]+$/i;

const MAX_LEN = 10000;

const CURRENCY_SYMBOLS: Record<string, string> = {
  $: 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '¥': 'JPY',
  '₹': 'INR',
  '₩': 'KRW',
  '₽': 'RUB',
  DH: 'MAD',
};

export function sanitizeText(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\uFEFF]/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  if (s.length > MAX_LEN) s = s.slice(0, MAX_LEN);
  return s;
}

const NUMBER_TOKEN = /(?:(?<!\d)-)?\d(?:[\d.,]|[ \u00A0\u202F](?=\d{3}(?!\d)))*/g;

export type NumberPick = 'first' | 'last' | 'min' | 'max';

export function parseNumbers(raw: string): number[] {
  const out: number[] = [];
  for (const m of raw.matchAll(NUMBER_TOKEN)) {
    const n = tokenToNumber(m[0]);
    if (n !== null) out.push(n);
  }
  return out;
}

export function parseNumber(raw: string, pick: NumberPick = 'first'): number | null {
  const all = parseNumbers(raw);
  if (!all.length) return null;
  if (pick === 'last') return all[all.length - 1];
  if (pick === 'min') return Math.min(...all);
  if (pick === 'max') return Math.max(...all);
  return all[0];
}

function tokenToNumber(token: string): number | null {
  let s = token.replace(/[^\d.,\-]/g, '').replace(/[.,]+$/, '');
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (lastComma > -1) {
    const decimals = s.length - lastComma - 1;
    const commas = (s.match(/,/g) || []).length;
    s = commas === 1 && decimals > 0 && decimals <= 2 ? s.replace(',', '.') : s.replace(/,/g, '');
  } else if (lastDot > -1) {
    const dots = (s.match(/\./g) || []).length;
    if (dots > 1) s = s.replace(/\./g, '');
  }
  s = s.replace(/(?!^)-/g, '');
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

export function detectCurrency(raw: string): string {
  const code = raw.match(/\b(USD|EUR|GBP|JPY|CAD|AUD|CHF|MAD|AED|SAR|INR|CNY|KRW|RUB)\b/i);
  if (code) return code[1].toUpperCase();
  if (/\bDH\b|\bdhs?\b/i.test(raw)) return 'MAD';
  for (const [sym, iso] of Object.entries(CURRENCY_SYMBOLS)) if (raw.includes(sym)) return iso;
  return '';
}

export function absolutizeUrl(raw: string, base: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (/^(javascript|vbscript|data:text\/html)/i.test(s)) return '';
  try {
    const u = new URL(s, base || undefined);
    if (!['http:', 'https:', 'mailto:', 'tel:', 'data:', 'ftp:'].includes(u.protocol)) return '';
    return u.href;
  } catch {
    return s;
  }
}

export interface NormalizedValue {
  value: string;
  valid: boolean;
  extra?: Record<string, string>;
}

export function normalizeValue(type: FieldType, raw: string, baseUrl: string, fieldName: string, pick: NumberPick = 'first'): NormalizedValue {
  const value = sanitizeText(raw);
  if (!value) return { value: '', valid: true };
  switch (type) {
    case 'email': {
      const parts = value.split(/;\s*/).map((v) => v.replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase());
      const valid = parts.every((p) => new RegExp(`^${EMAIL_RE.source}$`).test(p));
      return { value: parts.join('; '), valid };
    }
    case 'phone': {
      const parts = value.split(/;\s*/).map((v) => v.replace(/^tel:/i, '').trim());
      const valid = parts.every((p) => {
        const digits = p.replace(/\D/g, '');
        return digits.length >= 7 && digits.length <= 15;
      });
      return { value: parts.join('; '), valid };
    }
    case 'url':
    case 'image': {
      const parts = value.split(/;\s*/).map((v) => absolutizeUrl(v, baseUrl)).filter(Boolean);
      return { value: parts.join('; '), valid: parts.length > 0 };
    }
    case 'number': {
      const n = parseNumber(value, pick);
      return n === null ? { value, valid: false } : { value: String(n), valid: true };
    }
    case 'price': {
      const n = parseNumber(value, pick);
      const currency = detectCurrency(value);
      if (n === null) return { value, valid: false };
      return { value: String(n), valid: true, extra: { [`${fieldName} currency`]: currency } };
    }
    case 'date': {
      const iso = toIsoDate(value);
      return iso ? { value: iso, valid: true } : { value, valid: false };
    }
    default:
      return { value, valid: true };
  }
}

export function toIsoDate(value: string): string {
  const v = value.trim();
  const m = v.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
  if (m) {
    const [, d, mo, y] = m;
    const day = Number(d);
    const month = Number(mo);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = Date.parse(v);
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  if (/\d{1,2}:\d{2}/.test(v)) return d.toISOString();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function applyRegex(value: string, regex: string | undefined, multiple: boolean | undefined): string {
  if (!regex) return value;
  let re: RegExp;
  try {
    re = new RegExp(regex, 'gi');
  } catch {
    return value;
  }
  const out: string[] = [];
  for (const m of value.matchAll(re)) {
    out.push((m[1] ?? m[0]).trim());
    if (!multiple) break;
  }
  return Array.from(new Set(out)).join('; ');
}

export function applyTransform(value: string, field: FieldDef): string {
  switch (field.transform) {
    case 'lowercase':
      return value.toLowerCase();
    case 'uppercase':
      return value.toUpperCase();
    case 'number': {
      const n = parseNumber(value, field.pick);
      return n === null ? value : String(n);
    }
    case 'stripPrefix':
      return value.replace(/^(mailto:|tel:|https?:\/\/(www\.)?)/i, '');
    default:
      return value;
  }
}

export interface ProcessedRecord {
  data: Record<string, string>;
  invalidFields: string[];
  dropReason?: string;
}

export function processRecord(raw: Record<string, string>, fields: FieldDef[], baseUrl: string): ProcessedRecord {
  const data: Record<string, string> = {};
  const invalidFields: string[] = [];
  const active = fields.filter((f) => f.enabled);
  for (const f of active) {
    let v = sanitizeText(raw[f.name] ?? '');
    v = applyRegex(v, f.regex, f.multiple);
    v = applyTransform(v, f);
    if (!v && f.defaultValue) v = f.defaultValue;
    const norm = normalizeValue(f.type, v, baseUrl, f.name, f.pick);
    data[f.name] = norm.value;
    if (norm.extra) Object.assign(data, norm.extra);
    if (!norm.valid) invalidFields.push(f.name);
  }
  const missing = active.filter((f) => f.required && !data[f.name]);
  if (missing.length) return { data, invalidFields, dropReason: `missing required field(s): ${missing.map((f) => f.name).join(', ')}` };
  if (!active.some((f) => data[f.name])) return { data, invalidFields, dropReason: 'empty record' };
  return { data, invalidFields };
}

export const SOURCE_KEY = '__source';

export function keyFieldsFor(cfg: Pick<ProjectConfig, 'fields' | 'dedupe' | 'itemSelector'>): string[] {
  const enabled = cfg.fields.filter((f) => f.enabled);
  const chosen = cfg.dedupe.keyFields.filter((k) => enabled.some((f) => f.name === k));
  if (chosen.length) return chosen;
  if ((cfg.dedupe.mode ?? 'update') !== 'update') return [];
  if (!cfg.itemSelector.trim()) return [SOURCE_KEY];
  const link = enabled.find((f) => f.type === 'url' && f.source === 'href') ?? enabled.find((f) => f.type === 'url');
  if (link) return [link.name];
  const title = enabled.find((f) => /^(title|name|heading|product)\b/i.test(f.name)) ?? enabled.find((f) => f.type === 'text');
  return title ? [title.name] : [];
}

export function keySignature(cfg: Pick<ProjectConfig, 'fields' | 'dedupe' | 'itemSelector'>): string {
  return JSON.stringify([cfg.dedupe.enabled, cfg.dedupe.mode ?? 'update', keyFieldsFor(cfg)]);
}

const TRACKING_PARAM = /^(utm_\w+|fbclid|gclid|dclid|msclkid|yclid|mc_cid|mc_eid|ref|ref_src|_ga|igshid|srsltid)$/i;

export function canonicalKeyValue(v: string): string {
  const s = v.trim();
  if (!/^https?:\/\//i.test(s)) return s;
  try {
    const u = new URL(s);
    u.hash = '';
    for (const k of Array.from(u.searchParams.keys())) if (TRACKING_PARAM.test(k)) u.searchParams.delete(k);
    u.hostname = u.hostname.replace(/^www\./i, '');
    return u.href.replace(/\/$/, '');
  } catch {
    return s;
  }
}

export function recordKey(data: Record<string, string>, keys: string[], sourceUrl: string): Promise<string> {
  if (!keys.length) return hashRecord(data, []);
  const picked: Record<string, string> = {};
  for (const k of keys) picked[k] = canonicalKeyValue(k === SOURCE_KEY ? sourceUrl : (data[k] ?? ''));
  return hashRecord(picked, keys);
}

export async function hashRecord(data: Record<string, string>, keyFields: string[]): Promise<string> {
  const keys = (keyFields.length ? keyFields : Object.keys(data)).slice().sort();
  const canon = keys.map((k) => `${k}=${(data[k] ?? '').toLowerCase().replace(/\s+/g, ' ').trim()}`).join('\u0001');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canon));
  return Array.from(new Uint8Array(buf).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}
