// EW-RELEASE-PICWALK (2026-12-25): a trades demo for 'Provfärg Måleri & Fasadservice i Västra Götaland AB' (52 characters;
// SCB names this long exist) squeezed the computer-size header at 1280 px: 'Om / oss', 'Exempel: öppet / nu' and the phone
// button '070-555 01 / 07' each broke over two lines (picture walk, 1280 px). Links, status and phone button now never wrap
// and the company name takes the lines it needs (2 lines at 1100-1440 px, 4 at 1001 px; header 106-135 px). Measured in
// Chrome and WebKit at 801-1440 px with %LOCALAPPDATA%\Atlas\tmp\ew-picwalk-1157\navwrap.mjs. Own file, run by ew-site-tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemoFor, templatePath } from '../src/demo.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const RULE = /\.nav-links a, \.nav-status \{ white-space: nowrap; \}\s*\.logo \{ min-width: 0; \}/;

test('trades templates: header links, status and phone button never wrap', () => {
  for (const f of ['mall3.html', 'mall3-vvs.html', 'mall3-maleri.html']) {
    const h = read(f);
    assert.match(h, RULE, f);
    assert.ok(h.search(RULE) < h.indexOf('@media (max-width: 1000px)'), f + ': base rule, before the smaller-screen rules');
  }
});

test('a long-named trades demo keeps the rule', () => {
  const name = 'Provfärg Måleri & Fasadservice i Västra Götaland AB';
  for (const kind of ['trades', 'plumbing', 'painting']) {
    const h = renderDemoFor(read(templatePath(kind).slice(1) + '.html'), { kind, name, city: 'Trollhättan', street: 'Färggränd 5', postcode: '46136', phone: '+46705550107', phone_display: '070-555 01 07', slug: 'prov-' + kind });
    assert.match(h, RULE, kind);
    assert.ok(h.includes('Provfärg Måleri &amp; Fasadservice i Västra Götaland AB') || h.includes(name), kind + ': name on the page');
  }
});
