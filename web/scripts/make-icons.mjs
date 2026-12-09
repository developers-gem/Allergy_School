// Renders the app icons (PNG) from public/favicon.svg with headless Chromium. Run once after the mark
// changes: node scripts/make-icons.mjs. The PNGs are committed.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const svg = readFileSync(new URL('../public/favicon.svg', import.meta.url), 'utf8');
const out = (name) => new URL(`../public/icons/${name}`, import.meta.url).pathname;
const browser = await chromium.launch();
const page = await browser.newPage();
/** maskable: the mark sits inside the 80% safe zone on a full-bleed navy square. */
async function render(size, name, { maskable = false } = {}) {
  await page.setViewportSize({ width: size, height: size });
  const inner = maskable ? Math.round(size * 0.7) : size;
  const markup = svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `);
  await page.setContent(
    `<html><body style="margin:0;width:${size}px;height:${size}px;display:grid;place-items:center;background:${maskable ? '#0A1628' : 'transparent'}">${maskable ? markup.replace(/<rect[^>]*\/>/, '') : markup}</body></html>`,
  );
  await page.screenshot({ path: out(name), omitBackground: !maskable });
}
await render(192, 'icon-192.png');
await render(512, 'icon-512.png');
await render(512, 'icon-maskable-512.png', { maskable: true });
await render(180, 'apple-touch-icon.png', { maskable: true });
await browser.close();
