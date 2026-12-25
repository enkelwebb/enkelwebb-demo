// EW-RELEASE-PICWALK (2026-12-25): the delivery guide's provider table (Steg 2) had three columns on phones too. At 320-360 px
// the fixed table layout with overflow-wrap:anywhere broke 'STRATO.s/e', 'Loopia.s/e' and 'Hostinge/r', ran the LEVERANTÖR
// and PRIS headings into each other ('LEVERANTÖRPRIS') and left the comment column one word per line (seen in the
// picture walk). Under 601 px each provider is now a block: name (+ badge), then 'Pris:' and 'Kommentar:' lines from
// data-label; the heading row stays for screen readers, visually hidden. Checked in Chrome and WebKit at 320/360/414/601/1280
// with %LOCALAPPDATA%\Atlas\tmp\ew-picwalk-1157\elshot.mjs (no sideways scroll, no split words). Own file, run by ew-site-tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const h = fs.readFileSync(new URL('../leveransguide.html', import.meta.url), 'utf8');
const table = h.slice(h.indexOf('<table class="providers">'), h.indexOf('</table>'));

test('provider table: every price and comment cell carries its label', () => {
  const rows = table.match(/<tr>\s*<td>[\s\S]*?<\/tr>/g) || [];
  assert.equal(rows.length, 4, 'four providers');
  for (const r of rows) {
    assert.equal((r.match(/<td data-label="Pris">/g) || []).length, 1, 'Pris label: ' + r.slice(0, 40));
    assert.equal((r.match(/<td data-label="Kommentar">/g) || []).length, 1, 'Kommentar label: ' + r.slice(0, 40));
  }
  assert.match(table, /<thead>\s*<tr><th>Leverantör<\/th><th>Pris<\/th><th>Kommentar<\/th><\/tr>/, 'headings kept for wide screens and screen readers');
});

test('provider table: blocks on phones, no mid-word breaking', () => {
  const css = h.slice(0, h.indexOf('</style>')).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/\.providers td\{[^}]*overflow-wrap:anywhere/.test(css), 'no overflow-wrap:anywhere on the cells (split STRATO.s/e)');
  assert.ok(!/\.providers\{table-layout:fixed;\}/.test(css), 'no fixed three-column layout on phones');
  const m = css.match(/@media\(max-width:600px\)\{\s*\.providers,\.providers tbody,\.providers tr,\.providers td\{display:block;width:auto;\}([\s\S]*?)\n\}/);
  assert.ok(m, 'cells become blocks under 601 px');
  assert.match(m[1], /\.providers thead\{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect\(0 0 0 0\);/, 'heading row visually hidden, still read');
  assert.match(m[1], /\.providers td\[data-label\]::before\{content:attr\(data-label\) ": ";/, 'Pris: / Kommentar: shown before the text');
});
