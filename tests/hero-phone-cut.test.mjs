// EW-RELEASE-PICWALK (2026-12-25): the front page's phone picture (.hero-visual) was min(680px, 100vh - 208px) tall, so on
// 785-890 px tall windows its bottom edge ran through the last row of the phone: at 1280x800 (card 592 px) through the
// text of 'Boka via Bokadirekt' (577-613 px from the card top), and with ?bransch=el at 828-855 px through 'Ring'
// (611-647). Found in the release picture walk (1280x800 screenshot), measured in Chrome with
// %LOCALAPPDATA%\Atlas\tmp\ew-picwalk-1157\phone.mjs at 16 window sizes x salon/el/vvs/maleri. Rows in the phone picture
// (from the card top, desktop): salon price rows 454-489, 489-523, 523-557, button 577-613; el/maleri a 4th row 557-591 and
// the button 611-647; vvs (3-line title) rows 486-520, 520-554, 554-588, button 608-644. The card now has three fixed
// heights that all end in the gap between rows (inside a row's 8 px padding at most): 520 (windows under 768 px), 560, 680
// (888 px and taller); phones keep 480. Own file, picked up by scripts/ew-site-tests.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = html.slice(0, html.indexOf('</style>')).replace(/\/\*[\s\S]*?\*\//g, '');

test('front page phone picture: fixed card heights, never 100vh-based', () => {
  const rule = css.match(/\.hero-visual \{([^}]*)\}/)[1];
  assert.match(rule, /height: 560px;/, 'desktop card 560 px');
  assert.ok(!/100vh/.test(rule), 'no window-height formula (that cut rows on 785-890 px tall windows)');
  assert.ok(!/min-height: 520px/.test(rule), 'no min-height that lets the card grow between steps');
  assert.match(css, /@media \(min-height: 888px\) \{ \.hero-visual \{ height: 680px; \} \}/, 'tall windows: 680 px shows the whole last button');
  assert.match(css, /@media \(max-height: 767px\) \{ \.hero-visual \{ height: 520px; \} \}/, 'short windows: 520 px ends after the 2nd row');
  // the phone rule comes later in the file, so it wins over the height steps on phones
  const mobile = css.indexOf('.hero-visual { height: 480px; min-height: 0; }');
  assert.ok(mobile > css.indexOf('@media (min-height: 888px)'), 'phones keep 480 px (rule after the height steps)');
});

test('each card height ends between rows of every phone picture', () => {
  // desktop rows measured in Chrome (see the top comment); a cut is fine inside a row's 8 px top/bottom padding
  const rows = {
    salon: [[332, 368], [454, 489], [489, 523], [523, 557], [577, 613]],
    el: [[332, 368], [454, 489], [489, 523], [523, 557], [557, 591], [611, 647]],
    vvs: [[363, 399], [486, 520], [520, 554], [554, 588], [608, 644]],
  };
  for (const h of [520, 560, 680]) for (const [kind, list] of Object.entries(rows)) for (const [a, b] of list) {
    const pad = b - a === 36 ? 0 : 7;   // buttons are 36 px with the text in the middle; price rows have 8 px padding
    assert.ok(!(h > a + pad + 1 && h < b - pad - 1), `${kind}: card ${h} px cuts the row ${a}-${b}`);
  }
  // the old free height cut them: 592 px (1280x800) through the salon button
  assert.ok(592 > 577 + 1 && 592 < 613 - 1, 'the old 1280x800 height is inside the salon button');
});

// Same walk, 1280 px: the trades template card's line 'För el, VVS & måleri · från 3 000 kr' broke inside the price
// ('från 3' / '000 kr'). The three template cards now keep each price on one line with &nbsp;.
test('template card prices never split inside the number', () => {
  for (const p of ['Enkel & tydlig · 3&nbsp;000 kr', 'Utökad & exklusiv · 5&nbsp;000 kr', 'måleri · från 3&nbsp;000 kr'])
    assert.ok(html.includes(`${p}</p>`), p);
  assert.doesNotMatch(html, /class="template-sub">[^<]*\d \d{3} kr/, 'no plain space inside a card price');
});
// EW-COLDREV-LOWS (2026-12-25, cold review LOW 7): the rows above are numbers written into the test. This one measures the
// real front page in Chrome and WebKit: at common window sizes and for every trade picture, the card's bottom edge must not
// run through a row of the phone (inside a price row's 8 px padding is fine). Fails on 9847701 (1280x800 cuts the salon
// 'Boka via Bokadirekt' button). Browser part needs Playwright (tests/layout-browser.mjs).
import { inBrowsers, open, skip } from './layout-browser.mjs';

test('front page phone picture: the card edge ends between rows at common window sizes (Chrome + WebKit)', { skip, timeout: 170000 }, async () => {
  const problems = [];
  let rowsSeen = 0;
  await inBrowsers(async (browser, name, base) => {
    for (const [w, h] of [[1024, 768], [1280, 720], [1280, 800], [1280, 850], [1366, 768], [1440, 900], [1920, 1080]]) for (const q of ['', '?bransch=el', '?bransch=vvs', '?bransch=maleri']) {
      const { page, close } = await open(browser, base, '/index.html' + q, w, h);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      const r = await page.evaluate(() => {
        const c = document.querySelector('.hero-visual').getBoundingClientRect();
        const els = [...document.querySelectorAll('.hero-visual .ps-book, .hero-visual .price-line, .hero-visual .ps-call, .hero-visual .ps-prices-title')].filter(e => e.getClientRects().length);
        const cut = els.filter(e => { const b = e.getBoundingClientRect(), pad = e.classList.contains('price-line') ? 7 : 0; return c.bottom > b.top + pad + 1 && c.bottom < b.bottom - pad - 1; })
          .map(e => `${e.textContent.trim().replace(/\s+/g, ' ').slice(0, 24)} (${Math.round(e.getBoundingClientRect().top - c.top)}-${Math.round(e.getBoundingClientRect().bottom - c.top)}, card ${Math.round(c.height)})`);
        return { n: els.length, cut };
      });
      await close();
      rowsSeen += r.n;
      for (const x of r.cut) problems.push(`${name} ${w}x${h}${q}: card edge runs through ${x}`);
    }
  });
  assert.ok(rowsSeen > 100, `measured ${rowsSeen} rows`);
  assert.deepEqual(problems, [], problems.join('\n'));
});
