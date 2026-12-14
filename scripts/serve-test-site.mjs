import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { route } from '../test-site/pages.mjs';

const port = Number(process.env.PORT || 8787);
const contentBundle = new URL('../dist/content.js', import.meta.url);

createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${port}`);
  if (url.pathname === '/__dev/content.js') {
    try {
      const js = await readFile(contentBundle);
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
      res.end(js);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Run the build first: dist/content.js not found');
    }
    return;
  }
  const out = route(url.pathname, url.search, url.origin);
  if (!out) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'content-type': `${out.type}; charset=utf-8`, 'cache-control': 'no-store' });
  res.end(out.body);
}).listen(port, () => {
  console.log(`SmartScrape test site running at http://localhost:${port}/`);
});
