// EW-RELEASE-PICWALK (2026-12-25): on 300-340 px phones the trades call bar (Hantverkarmallen: el, VVS, måleri; demos and
// delivered pages) wrapped 'Ring 070-555 01 03' and left '03' alone on a second line (seen in the 320 px pictures of every
// trades demo). Under 380 px the bar now has less side padding, so normal Swedish numbers stay on one line.
// EW-COLDREV-LOWS (2026-12-25, cold review LOW 5 + 7): the first fix also set white-space:nowrap, so a longer phone_display
// (a foreign number, or one typed by hand in the admin) ran past the button and off the screen at 300-360 px (65 px at
// 300). The nowrap is gone: a number that does not fit wraps inside the button. This file now measures the real layout in
// Chrome and WebKit (it used to check only the CSS text). On 9847701 (before the picture-walk fix) the normal number
// wraps; on 107ddb1 (nowrap) the long number overflows; both fail here.
// The browser part needs Playwright (see tests/layout-browser.mjs) and is skipped where it is missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderDemoFor, templatePath } from '../src/demo.js';
import { readPage, inBrowsers, open, skip } from './layout-browser.mjs';

const KINDS = ['trades', 'plumbing', 'painting'];
const NUMBERS = { short: '070-555 01 03', long: '0521-123 45 67', intl: '+46 70 555 01 03', foreign: '+44 20 7946 0958 ext 12' };
const WIDTHS = [300, 320, 340, 360, 379, 414];

test('trades call bar: Swedish numbers on one line, any number inside the button and the screen (Chrome + WebKit, 300-414 px)', { skip, timeout: 170000 }, async () => {
  const virtual = {};
  for (const kind of KINDS) for (const [k, pd] of Object.entries(NUMBERS))
    virtual[`/${kind}-${k}`] = renderDemoFor(readPage(templatePath(kind).slice(1) + '.html'),
      { kind, name: 'Provström El AB', city: 'Trollhättan', street: 'Provgatan 3', postcode: '46130', phone: '+46705550103', phone_display: pd, slug: 'prov-' + kind });
  const problems = [];
  await inBrowsers(async (browser, name, base) => {
    const jobs = Object.keys(virtual).flatMap(p => WIDTHS.map(w => [p, w]));
    await Promise.all([0, 1, 2].map(async () => { for (let j; (j = jobs.shift());) {
      const [p, w] = j;
      const { page, close } = await open(browser, base, p, w, 640, { isMobile: name === 'chrome' });
      const r = await page.evaluate(() => {
        const m = document.querySelector('.call-bar .call-main'), a = m.closest('a'), g = document.querySelector('.call-bar .btn-ghost');
        const rg = document.createRange(); rg.selectNodeContents(m.lastChild);
        const lines = new Set([...rg.getClientRects()].filter(x => x.width > 1).map(x => Math.round(x.top / 12))).size;
        const tr = rg.getBoundingClientRect(), ar = a.getBoundingClientRect(), gr = g.getBoundingClientRect();
        return { lines, out: Math.round(Math.max(tr.right - ar.right, ar.left - tr.left, gr.right - innerWidth, ar.right - gr.left)) };
      });
      await close();
      const kind = p.split('-')[1];
      if (r.out > 0) problems.push(`${name} ${p} ${w}px: text or Offert button ${r.out} px outside its place`);
      // Swedish numbers fit on one line from 300 px ('+46 70 555 01 03' from 320 px); longer ones may wrap, never overflow
      if (r.lines > 1 && (kind === 'short' || kind === 'long' || (kind === 'intl' && w >= 320)))
        problems.push(`${name} ${p} ${w}px: number on ${r.lines} lines`);
    } }));
  }, virtual);
  assert.deepEqual(problems, [], problems.join('\n'));
});
