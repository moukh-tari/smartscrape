import type { BgRequest, Envelope } from '../shared/messages';
import { originPatterns } from '../shared/messages';

export async function bg<T = unknown>(msg: BgRequest): Promise<T> {
  const res = (await chrome.runtime.sendMessage(msg)) as Envelope<T> | undefined;
  if (!res) throw new Error('The background service did not respond. Try again.');
  if (!res.ok) throw new Error(res.error ?? 'Request failed');
  return res.data as T;
}

export function requestSiteAccess(urls: string[]): Promise<boolean> {
  const origins = originPatterns(urls);
  if (!origins.length) return Promise.resolve(false);
  return chrome.permissions.request({ origins }).catch(() => false);
}

export function downloadBlob(data: BlobPart, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function formatTime(ts?: number): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function relTime(ts?: number): string {
  if (!ts) return 'never';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
