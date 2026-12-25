// EW-COLDREV-LOWS (2026-12-25, cold review LOW 4): after line-height:1.4 on the order forms' text inputs (06003f5), the
// service row's text inputs were 39 px at computer width next to a time select of 35 px (Chrome) or 43 px (WebKit).
// Both forms now give .svc-row inputs and selects one height above 860 px. Measured here in Chrome and WebKit: every
// control in a service row has the same height at 1024 and 1280 px, and on phones/tablets (390, 768 px) none is under 44 px.
// Fails on 107ddb1 (39 vs 35/43 at 1280). The browser part needs Playwright (tests/layout-browser.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inBrowsers, open, skip } from './layout-browser.mjs';

test('order forms: service row inputs and select are one height (Chrome + WebKit)', { skip, timeout: 170000 }, async () => {
  const problems = [], seen = [];
  await inBrowsers(async (browser, name, base) => {
    for (const form of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) for (const w of [390, 768, 1024, 1280]) {
      const { page, close } = await open(browser, base, `/${form}?paket=grund&bransch=el`, w, 900);
      await page.evaluate(() => document.fonts.ready);
      const rows = await page.evaluate(() => [...document.querySelectorAll('.svc-row')].filter(r => r.offsetParent)
        .map(r => [...r.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select')].filter(e => e.offsetParent)
          .map(e => e.tagName[0] + Math.round(e.getBoundingClientRect().height * 10) / 10)));
      await close();
      assert.ok(rows.length >= 1 && rows[0].some(x => x[0] === 'S') && rows[0].some(x => x[0] === 'I'), `${name} ${form} ${w}: a service row with inputs and a select`);
      for (const r of rows) {
        const hs = r.map(x => Number(x.slice(1)));
        seen.push(`${name} ${form} ${w}: ${r.join(',')}`);
        // above 860 px one height; on touch screens every control keeps at least 44 px (WebKit's select there is 47 px on
        // its own, also before 06003f5, and is left as it is: Safari on a phone draws its own select)
        if (w > 860 && Math.max(...hs) - Math.min(...hs) > 1) problems.push(`${name} ${form} ${w}px: ${r.join(', ')}`);
        if (w <= 860 && Math.min(...hs) < 44) problems.push(`${name} ${form} ${w}px: under 44 px on a touch screen: ${r.join(', ')}`);
      }
    }
  });
  if (process.env.EW_LAYOUT_DEBUG) console.log(seen.join('\n'));
  assert.deepEqual(problems, [], problems.join('\n'));
});
