import { IMAGE_CELL_PX, type XlsxImage } from '../shared/export';

export const MAX_EMBEDDED_IMAGES = 1500;

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image could not be decoded'));
    img.src = src;
  });
}

async function toThumbnail(url: string, signal: AbortSignal): Promise<XlsxImage> {
  const res = await fetch(url, { credentials: 'omit', signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await load(objectUrl);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error('Empty image');
    const scale = Math.min(1, IMAGE_CELL_PX / w, IMAGE_CELL_PX / h);
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const factor = 2;
    const canvas = document.createElement('canvas');
    canvas.width = tw * factor;
    canvas.height = th * factor;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
    if (!out) throw new Error('Could not encode image');
    return { bytes: new Uint8Array(await out.arrayBuffer()), width: tw, height: th };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface FetchResult {
  images: Map<string, XlsxImage>;
  failed: number;
  skipped: number;
}

export async function fetchThumbnails(urls: string[], onProgress?: (done: number, total: number) => void, concurrency = 6): Promise<FetchResult> {
  const unique = Array.from(new Set(urls.filter((u) => /^(https?:|data:image\/)/i.test(u))));
  const list = unique.slice(0, MAX_EMBEDDED_IMAGES);
  const images = new Map<string, XlsxImage>();
  let failed = 0;
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const url = list[next++];
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      try {
        images.set(url, await toThumbnail(url, ctrl.signal));
      } catch {
        failed++;
      } finally {
        clearTimeout(timer);
        onProgress?.(++done, list.length);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  return { images, failed, skipped: unique.length - list.length };
}
