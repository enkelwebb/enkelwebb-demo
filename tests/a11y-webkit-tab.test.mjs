// EW-WEBKIT-BILDER-TAB (2026-12-25): in WebKit (Safari's engine) a Tab onto an order-form radio could leave its card
// off screen ('Bilder' 1224 px below the top of an 800 px screen; 'Grundpaket' 6 400 px above it after Tab came back
// into the page from the browser bar). Cause: the forms have html{scroll-behavior:smooth}, so WebKit animates the
// scroll that brings a focused field into view, and when the next Tab comes while that animation still runs, WebKit
// drops the new field's scroll and the page stops where the old one ended. On 1f3abc4 this test saw it on the
// package card after Tab came back from the browser bar (WebKit 375 px: card 7 000 px above the screen; Chrome 375 px:
// card top 65-80 px under the sticky top bar); which stop is hit depends on timing ('Bilder' in run 0235's measure).
// Fix: html:has(:focus-visible){scroll-behavior:auto;} on both forms, so keyboard focus scrolls at once; the forms'
// own scripts pass behavior:'smooth' themselves and a mouse or touch tap on a card never matches :focus-visible
// (tests/a11y-coldrev), so taps, clicks and the page look stay as they were.
// The browser part drives Playwright from Atlas's tools folder (or EW_PLAYWRIGHT_DIR) and is skipped where it is missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FORMS = ['enkel-webb-formular.html', 'enkel-webb-formular-public.html'];
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const CARD = '.pkg-card,.design-opt,.color-opt,.radio-opt';

test('order forms: keyboard focus scrolls at once, so a quick Tab is never dropped by a running smooth scroll', () => {
  for (const f of FORMS) {
    const h = read(f);
    const smooth = h.indexOf('html{scroll-behavior:smooth;}');
    const kb = h.indexOf('html:has(:focus-visible){scroll-behavior:auto;}');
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
    let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    const type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }[path.extname(f)];
    r.writeHead(200, { 'content-type': type || 'application/octet-stream' });
    fs.createReadStream(f).pipe(r);
  });
  return new Promise(res => srv.listen(0, '127.0.0.1', () => res(srv)));
}

// Tab through the whole form like a quick keyboard user (30 ms between presses), out past the last field into the
// browser bar and back in, until the first radio comes round again. At every radio, wait for the page to settle and
// check its whole card is on screen below the sticky top bar.
async function tabPass(browser, base, form, w, h) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w < 800 });
  const page = await ctx.newPage();
  await page.goto(base + '/' + form, { waitUntil: 'load' });
  await page.waitForTimeout(400);
  const off = [], seen = [];
  let first = null;
  for (let i = 0; i < 160; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(30);
    const id = await page.evaluate(() => { const e = document.activeElement; return e && e.type === 'radio' ? e.name + '=' + e.value : null; });
    if (!id) continue;
    await page.waitForTimeout(700);
    const r = await page.evaluate(SEL => {
      const e = document.activeElement, b = e.closest(SEL).getBoundingClientRect(), bar = document.querySelector('.topbar');
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), ih: innerHeight, bar: bar ? Math.round(bar.getBoundingClientRect().bottom) : 0, fv: e.matches(':focus-visible') };
    }, CARD);
    seen.push(id);
    if (r.top < r.bar - 1 || r.bottom > r.ih + 1 || !r.fv) off.push(`${id} card ${r.top}..${r.bottom} (screen ${r.bar}..${r.ih}, focus-visible ${r.fv})`);
    if (first === null) first = id; else if (id === first) break;   // round again: done
  }
  await ctx.close();
  return { off, seen };
}

const pw = loadPlaywright();

test('order forms: every radio a quick Tab lands on has its whole card on screen (WebKit and Chrome, 375 and 1280 px)', { skip: pw ? false : 'Playwright not found (EW_PLAYWRIGHT_DIR)', timeout: 170000 }, async () => {
  const srv = await serve();
  const base = 'http://127.0.0.1:' + srv.address().port;
  const problems = [];
  try {
    for (const [name, launch] of [['webkit', () => pw.webkit.launch()], ['chrome', () => pw.chromium.launch({ channel: 'chrome' }).catch(() => pw.chromium.launch())]]) {
      const browser = await launch();
      try {
        for (const form of FORMS) for (const [w, h] of [[375, 667], [1280, 800]]) {
          const { off, seen } = await tabPass(browser, base, form, w, h);
          // every radio group is reached by Tab (one stop per group, twice: before and after the browser bar)
          assert.ok(seen.length >= (form.includes('public') ? 7 : 6), `${name} ${form} ${w}px: Tab reached only ${seen.length} radios`);
          for (const o of off) problems.push(`${name} ${form} ${w}px: ${o}`);
        }
      } finally { await browser.close(); }
    }
  } finally { srv.close(); }
  assert.deepEqual(problems, [], 'radios whose card was off screen after Tab:\n' + problems.join('\n'));
});
