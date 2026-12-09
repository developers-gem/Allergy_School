// Fails when the first download (the JS and CSS that index.html loads before any page chunk) grows
// past the budget. Run after `vite build`: node scripts/bundle-budget.mjs
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const BUDGET = { js: 200 * 1024, css: 20 * 1024 }; // gzip bytes
const dist = new URL('../dist/', import.meta.url);
const html = readFileSync(new URL('index.html', dist), 'utf8');
const files = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
const totals = { js: 0, css: 0 };
for (const f of new Set(files)) {
  const size = gzipSync(readFileSync(new URL(f, dist))).length;
  totals[f.endsWith('.css') ? 'css' : 'js'] += size;
  console.log(`${(size / 1024).toFixed(1).padStart(7)} KB  ${f}`);
}
let failed = false;
for (const kind of ['js', 'css']) {
  const ok = totals[kind] <= BUDGET[kind];
  failed ||= !ok;
  console.log(
    `${ok ? 'ok  ' : 'OVER'} initial ${kind}: ${(totals[kind] / 1024).toFixed(1)} KB gzip (budget ${BUDGET[kind] / 1024} KB)`,
  );
}
process.exit(failed ? 1 : 0);
