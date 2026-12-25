// EW-SMOOTH-TAB-PAGES (2026-12-25): the same quick-Tab check as tests/a11y-webkit-tab.test.mjs (order forms), on every
// other page with html{scroll-behavior:smooth}: the start page, the landing pages, the demo templates and the tools.
// With smooth scrolling WebKit (and sometimes Chrome) animates the scroll that brings a focused element into view; a
// Tab that comes while that animation runs can get no scroll of its own, so the focused element ends off screen.
// Fix where it is seen: html:has(:focus-visible){scroll-behavior:auto;} after the smooth rule (a mouse or touch tap on a
// link never matches :focus-visible, so clicks and the look stay as they were).
// The browser part drives Playwright from Atlas's tools folder (or EW_PLAYWRIGHT_DIR) and is skipped where it is missing.
// EW_TAB_PAGES=a.html,b.html limits the browser part to some pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ALL = ['index.html', 'hemsida-for-elektriker.html', 'hemsida-for-frisorer.html', 'hemsida-for-malare.html',
  'hemsida-for-skonhetssalonger.html', 'hemsida-for-vvs.html', 'mall1.html', 'mall2.html', 'mall3.html',
  'mall3-maleri.html', 'mall3-vvs.html', 'lankgenerator.html', 'leveransguide.html', 'test/sax-skagg-barbershop.html'];
const PAGES = process.env.EW_TAB_PAGES ? process.env.EW_TAB_PAGES.split(',') : ALL;
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const KB = /html:has\(:focus-visible\)\s*\{\s*scroll-behavior:\s*auto;?\s*\}/;

test('smooth-scroll pages: keyboard focus scrolls at once (rule after the smooth one)', () => {
  for (const f of ALL) {
    const h = read(f);
    const smooth = h.search(/html\s*\{\s*scroll-behavior:\s*smooth/);
    const kb = h.search(KB);
    assert.ok(smooth > 0, f + ': the page still scrolls smoothly otherwise');
    assert.ok(kb > smooth, f + ': with keyboard focus the page scrolls without animation (after the smooth rule)');
  }
});

function loadPlaywright() {
  const dirs = [process.env.EW_PLAYWRIGHT_DIR, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Atlas', 'tools', 'webkit')].filter(Boolean);
  for (const d of dirs) { try { return createRequire(path.join(d, 'x.js'))('playwright'); } catch {} }
  return null;
}

function serve() {
  const srv = http.createServer((q, r) => {
    const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    const type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' }[path.extname(f)];
    r.writeHead(200, { 'content-type': type || 'application/octet-stream' });
    fs.createReadStream(f).pipe(r);
  });
  return new Promise(res => srv.listen(0, '127.0.0.1', () => res(srv)));
}

// Tab through the page like a quick keyboard user (30 ms between presses) until focus has gone out to the browser bar
// and back in to the first stop again. After every 3rd press, let the page settle and check the focused element is on
// screen (wholly, or filling the screen when it is taller than it). Outside requests are blocked so fonts/maps from
// other sites can't make the timing differ from run to run.
async function tabPass(browser, browserName, base, pageFile, w, h) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w < 800 });
  await ctx.route(u => !u.href.startsWith(base), r => r.abort());
  const page = await ctx.newPage();
  await page.goto(base + '/' + pageFile, { waitUntil: 'load' });
  await page.waitForTimeout(400);
  const off = [];
  let first = null, stops = 0, left = false;
  for (let i = 1; i <= 260; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(30);
    const id = await page.evaluate(() => {
      const e = document.activeElement;
      if (!e || e === document.body) return null;
      return e.tagName + (e.id ? '#' + e.id : '') + '[' + [...document.querySelectorAll('*')].indexOf(e) + '] ' + (e.textContent || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 30);
    });
    if (!id) { if (first) left = true; continue; }
    stops++;
    if (first === null) first = id; else if (left && id === first) break;   // round again: done
    if (i % 3) continue;
    await page.waitForTimeout(700);
    const r = await page.evaluate(() => {
      const b = document.activeElement.getBoundingClientRect();
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), ih: innerHeight, size: b.width * b.height, field: /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName), fv: document.activeElement.matches(':focus-visible') };
    });
    if (!r.size) continue;
    // WebKit's own reveal brings a text field's text line into view, not its whole box: even with slow Tabs and no
    // smooth scrolling it stops a 44 px field at 636..680 on a 667 px screen (lankgenerator). So for fields in WebKit
    // the middle of the field must be on screen; everything else must be wholly on screen.
    const onScreen = r.bottom - r.top > r.ih ? r.top <= 1 && r.bottom >= r.ih - 1
      : browserName === 'webkit' && r.field ? r.top >= -1 && (r.top + r.bottom) / 2 <= r.ih
      : r.top >= -1 && r.bottom <= r.ih + 1;
    if (!onScreen) off.push(`${id} at ${r.top}..${r.bottom} (screen 0..${r.ih}, focus-visible ${r.fv})`);
  }
  await ctx.close();
  return { off, stops };
}

const pw = loadPlaywright();

test('smooth-scroll pages: a quick Tab never leaves the focused element off screen (WebKit and Chrome, 375 and 1280 px)', { skip: pw ? false : 'Playwright not found (EW_PLAYWRIGHT_DIR)', timeout: 170000 }, async () => {
  const srv = await serve();
  const base = 'http://127.0.0.1:' + srv.address().port;
  const problems = [];
  try {
    await Promise.all([['webkit', () => pw.webkit.launch()], ['chrome', () => pw.chromium.launch({ channel: 'chrome' }).catch(() => pw.chromium.launch())]].map(async ([name, launch]) => {
      const browser = await launch();
      try {
        // three passes at a time per browser, so the whole file stays well inside the suite's 180 s per file
        const jobs = PAGES.flatMap(f => [[375, 667], [1280, 800]].map(([w, h]) => [f, w, h]));
        await Promise.all([0, 1, 2].map(async () => { for (let j; (j = jobs.shift());) {
          const [f, w, h] = j;
          const { off, stops } = await tabPass(browser, name, base, f, w, h);
          if (process.env.EW_TAB_DEBUG) console.log(name, f, w, 'stops', stops, 'off', off.length);
          // WebKit, like Safari by default, tabs only to form fields and buttons (mall1 has none): no minimum there
          if (name === 'chrome') assert.ok(stops >= 3, `${name} ${f} ${w}px: Tab reached only ${stops} elements`);
          for (const o of off) problems.push(`${name} ${f} ${w}px: ${o}`);
        } }));
      } finally { await browser.close(); }
    }));
  } finally { srv.close(); }
  assert.deepEqual(problems, [], 'elements off screen after a quick Tab:\n' + problems.join('\n'));
});
