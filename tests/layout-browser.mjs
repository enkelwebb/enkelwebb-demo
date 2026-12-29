// Shared helper for the layout tests that measure real pages in a browser (EW-COLDREV-LOWS, 2026-12-25).
// Not a test file itself (no .test. in the name), so scripts/ew-site-tests.mjs does not run it on its own.
// - Playwright comes from Atlas's tools folder (or EW_PLAYWRIGHT_DIR); tests skip their browser part where it is missing.
// - Pages are served from this repo, or from EW_LAYOUT_ROOT when set (a checkout of an older commit), so a test can be
//   shown to fail on the old pages: EW_LAYOUT_ROOT=<old checkout> node --test tests/<file>.
// - Only the local server is reachable: every other request is aborted (fonts and maps from outside stay out).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const REPO = fileURLToPath(new URL('..', import.meta.url));
export const ROOT = process.env.EW_LAYOUT_ROOT ? path.resolve(process.env.EW_LAYOUT_ROOT) + path.sep : REPO;
export const readPage = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

export function loadPlaywright() {
  const dirs = [process.env.EW_PLAYWRIGHT_DIR, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Atlas', 'tools', 'webkit')].filter(Boolean);
  for (const d of dirs) { try { return createRequire(path.join(d, 'x.js'))('playwright'); } catch {} }
  return null;
}
export const pw = loadPlaywright();
export const skip = pw ? false : 'Playwright not found (EW_PLAYWRIGHT_DIR)';

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.ico': 'image/x-icon' };

// Serve ROOT (like Cloudflare assets: /x -> x.html). `virtual` maps a path to an HTML string (rendered demos).
export function serve(virtual = {}) {
  const srv = http.createServer((q, r) => {
    const p = decodeURIComponent(q.url.split('?')[0]);
    if (virtual[p] != null) { r.writeHead(200, { 'content-type': TYPES['.html'] }); return r.end(virtual[p]); }
    let f = path.join(ROOT, p === '/' ? 'index.html' : p);
    if (!(fs.existsSync(f) && fs.statSync(f).isFile()) && fs.existsSync(f + '.html')) f += '.html';
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(r);
  });
  return new Promise(res => srv.listen(0, '127.0.0.1', () => res(srv)));
}

// Run fn(browser, engineName, base) in WebKit and Chrome (Playwright's Chromium where Chrome is missing), in parallel.
export async function inBrowsers(fn, virtual) {
  const srv = await serve(virtual);
  const base = 'http://127.0.0.1:' + srv.address().port;
  try {
    await Promise.all([['webkit', () => pw.webkit.launch()], ['chrome', () => pw.chromium.launch({ channel: 'chrome' }).catch(() => pw.chromium.launch())]].map(async ([name, launch]) => {
      const browser = await launch();
      try { await fn(browser, name, base); } finally { await browser.close(); }
    }));
  } finally { srv.close(); }
}

// A page at the given size with outside requests blocked.
export async function open(browser, base, url, w, h, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w < 800, ...opts });
  await ctx.route(u => !u.href.startsWith(base), r => r.abort());
  const page = await ctx.newPage();
  await page.goto(base + url, { waitUntil: 'load' });
  await page.waitForTimeout(250);
  return { page, close: () => ctx.close() };
}
