function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

export interface ParsedSitemap {
  isIndex: boolean;
  locs: string[];
}

export function parseSitemap(xml: string): ParsedSitemap {
  const isIndex = /<sitemapindex[\s>]/i.test(xml);
  const locs: string[] = [];
  const re = /<loc>([\s\S]*?)<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const v = decodeXml(m[1]);
    if (/^https?:\/\//i.test(v)) locs.push(v);
  }
  if (!locs.length && !/<urlset|<sitemapindex/i.test(xml)) {
    for (const line of xml.split(/\r?\n/)) {
      const t = line.trim();
      if (/^https?:\/\/\S+$/i.test(t)) locs.push(t);
    }
  }
  return { isIndex, locs };
}

export function filterUrls(urls: string[], filter: string): string[] {
  const f = filter.trim();
  if (!f) return urls;
  let re: RegExp | null = null;
  if (f.startsWith('/') && f.lastIndexOf('/') > 0) {
    try {
      re = new RegExp(f.slice(1, f.lastIndexOf('/')), f.slice(f.lastIndexOf('/') + 1));
    } catch {
      re = null;
    }
  }
  return urls.filter((u) => (re ? re.test(u) : u.includes(f)));
}

export async function resolveSitemap(
  url: string,
  filter: string,
  limit: number,
  fetcher: (u: string) => Promise<string> = async (u) => {
    const r = await fetch(u, { credentials: 'omit' });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${u}`);
    return r.text();
  },
): Promise<string[]> {
  const out = new Set<string>();
  const queue = [url];
  const seen = new Set<string>();
  let fetched = 0;
  while (queue.length && out.size < limit && fetched < 50) {
    const next = queue.shift()!;
    if (seen.has(next)) continue;
    seen.add(next);
    fetched++;
    const parsed = parseSitemap(await fetcher(next));
    if (parsed.isIndex) queue.push(...parsed.locs);
    else for (const u of filterUrls(parsed.locs, filter)) {
      out.add(u);
      if (out.size >= limit) break;
    }
  }
  return Array.from(out);
}
