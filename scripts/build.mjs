import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const vite = new URL('../node_modules/vite/bin/vite.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const run = (args) => {
  const r = spawnSync(process.execPath, [decodeURIComponent(vite), ...args], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

run(['build']);
run(['build', '-c', 'vite.content.config.ts']);

const required = ['manifest.json', 'background.js', 'content.js', 'popup.html', 'dashboard.html', 'icons/icon128.png'];
const missing = required.filter((f) => !existsSync(new URL(`../dist/${f}`, import.meta.url)));
if (missing.length) {
  console.error(`Build incomplete, missing in dist/: ${missing.join(', ')}`);
  process.exit(1);
}
console.log('dist/ is complete. Reload the extension in chrome://extensions.');
