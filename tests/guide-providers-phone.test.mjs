// EW-RELEASE-PICWALK (2026-12-25): the delivery guide's provider table (Steg 2) had three columns on phones too. At 320-360 px
// the fixed table layout with overflow-wrap:anywhere broke 'STRATO.s/e', 'Loopia.s/e' and 'Hostinge/r', ran the LEVERANTÖR
// and PRIS headings into each other ('LEVERANTÖRPRIS') and left the comment column one word per line (seen in the
// picture walk). Under 601 px each provider is now a block: name (+ badge), then 'Pris:' and 'Kommentar:' lines from
// data-label; the heading row stays for screen readers, visually hidden.
// EW-COLDREV-LOWS (2026-12-25, cold review LOW 6 + 7): display:block makes WebKit/VoiceOver stop reading it as a table, so
// the markup now carries explicit table/rowgroup/row/columnheader/cell roles. The layout is measured in Chrome and WebKit
// (this file used to check only the CSS text): fails on 9847701 (split names, headings run together) and on 107ddb1 (no
// explicit roles). The browser part needs Playwright (tests/layout-browser.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPage, inBrowsers, open, skip } from './layout-browser.mjs';

test('provider table: labels on every price and comment cell, explicit table roles', () => {
  const h = readPage('leveransguide.html');
  const table = h.slice(h.indexOf('<table class="providers"'), h.indexOf('</table>'));
  assert.match(table, /^<table class="providers" role="table">/, 'table role kept when the table is display:block');
  assert.equal((table.match(/<(thead|tbody) role="rowgroup">/g) || []).length, 2, 'row groups');
  const rows = table.match(/<tr role="row">\s*<td[\s\S]*?<\/tr>/g) || [];
  assert.equal(rows.length, 4, 'four providers, each a row');
  for (const r of rows) {
    assert.equal((r.match(/<td role="cell"/g) || []).length, 3, 'three cells: ' + r.slice(0, 50));
    assert.equal((r.match(/<td role="cell" data-label="Pris">/g) || []).length, 1, 'Pris label: ' + r.slice(0, 50));
    assert.equal((r.match(/<td role="cell" data-label="Kommentar">/g) || []).length, 1, 'Kommentar label: ' + r.slice(0, 50));
  }
  assert.match(table, /<thead role="rowgroup">\s*<tr role="row"><th role="columnheader">Leverantör<\/th><th role="columnheader">Pris<\/th><th role="columnheader">Kommentar<\/th><\/tr>/, 'headings kept for wide screens and screen readers');
});

test('provider table in Chrome and WebKit: blocks on phones, whole names, hidden headings, a table in the accessibility tree', { skip, timeout: 170000 }, async () => {
  const problems = [];
  await inBrowsers(async (browser, name, base) => {
    for (const w of [320, 360, 414, 601, 1280]) {
      const { page, close } = await open(browser, base, '/leveransguide.html', w, 800, { isMobile: name === 'chrome' && w < 800 });
      await page.evaluate(() => document.fonts.ready);
      const r = await page.evaluate(() => {
        const t = document.querySelector('.providers'), tr = t.getBoundingClientRect();
        const lines = el => { const rg = document.createRange(); rg.selectNodeContents(el); return new Set([...rg.getClientRects()].filter(x => x.width > 1).map(x => Math.round(x.top / 6))).size; };
        const names = [...t.querySelectorAll('tbody tr td:first-child')].map(td => ({ n: td.firstChild.textContent.trim(), lines: lines(td.firstChild) }));
        const head = t.querySelector('thead').getBoundingClientRect();   // the th boxes keep their size, clipped by the thead
        const cells = [...t.querySelectorAll('tbody td')].map(td => td.getBoundingClientRect());
        return { names, headW: head.width, headH: head.height,
          full: cells.every(b => Math.abs(b.width - tr.width) < 2), over: document.documentElement.scrollWidth - innerWidth,
          label: t.querySelector('td[data-label]') ? getComputedStyle(t.querySelector('td[data-label]'), '::before').content : 'none' };
      });
      await close();
      const phone = w < 601;
      for (const n of r.names) if (n.lines > 1) problems.push(`${name} ${w}px: '${n.n}' split over ${n.lines} lines`);
      if (r.over > 0) problems.push(`${name} ${w}px: ${r.over} px sideways scroll`);
      if (phone && !r.full) problems.push(`${name} ${w}px: cells are not stacked full width`);
      if (phone && (r.headW > 1 || r.headH > 1)) problems.push(`${name} ${w}px: heading row visible (${r.headW}x${r.headH})`);
      if (phone && !/Pris/.test(r.label)) problems.push(`${name} ${w}px: no 'Pris:' label before the price (${r.label})`);
      if (!phone && r.full) problems.push(`${name} ${w}px: wide screens should keep three columns`);
    }
    if (name === 'chrome') {   // Chrome's own accessibility tree at phone width (WebKit's is not reachable from here)
      const { page, close } = await open(browser, base, '/leveransguide.html', 360, 800, { isMobile: true });
      const cdp = await page.context().newCDPSession(page);
      const { nodes } = await cdp.send('Accessibility.getFullAXTree');
      const count = role => nodes.filter(n => n.role && n.role.value === role).length;
      const heads = nodes.filter(n => n.role?.value === 'columnheader').map(n => (n.name?.value || '').toLowerCase());
      await close();
      if (count('table') < 1) problems.push('chrome 360px: no table in the accessibility tree');
      if (count('row') < 5) problems.push(`chrome 360px: ${count('row')} rows in the accessibility tree, want 5`);
      if (count('cell') < 12) problems.push(`chrome 360px: ${count('cell')} cells in the accessibility tree, want 12`);
      assert.deepEqual(heads, ['leverantör', 'pris', 'kommentar'], 'column headings in the accessibility tree');
    }
  });
  assert.deepEqual(problems, [], problems.join('\n'));
});
