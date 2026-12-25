// EW-RELEASE-PICWALK (2026-12-25): on 300-340 px phones the trades call bar (Hantverkarmallen: el, VVS, måleri; demos and
// delivered pages) wrapped 'Ring 070-555 01 03' and left '03' alone on a second line (seen in the 320 px pictures of every
// trades demo). Under 380 px the bar now has less side padding and the number does not wrap. Measured in Chrome and WebKit
// at 300-414 px with %LOCALAPPDATA%\Atlas\tmp\ew-picwalk-1157\callbar.mjs: 'Ring 070-555 01 03' and 'Ring 0521-123 45 67'
// stay on one line with the Offert button inside the screen from 300 px ('+46 70 555 01 03' from 320 px); before the change
// all three wrapped at 300-320 px. Own file, picked up by scripts/ew-site-tests.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemoFor, templatePath } from '../src/demo.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const RULE = /@media \(max-width: 379px\) \{\s*\.call-bar \{ padding-left: 12px; padding-right: 12px; \}\s*\.call-bar \.btn \{ padding-left: 10px; padding-right: 10px; \}\s*\.call-bar \.btn-primary \.call-main \{ gap: 6px; white-space: nowrap; \}\s*\}/;

test('every trades template keeps the call bar number on one line under 380 px', () => {
  for (const f of ['mall3.html', 'mall3-vvs.html', 'mall3-maleri.html']) {
    const h = read(f);
    assert.match(h, RULE, f);
    assert.ok(h.indexOf('@media (max-width: 379px) {') < h.indexOf('@media (max-width: 480px) {'), f + ': rule sits with the other phone rules');
  }
});

test('the rule survives into the rendered trades demos', () => {
  const lead = kind => ({ kind, name: 'Provström El AB', city: 'Trollhättan', street: 'Provgatan 3', postcode: '46130', phone: '+46705550103', phone_display: '070-555 01 03', slug: 'prov-' + kind });
  for (const kind of ['trades', 'plumbing', 'painting']) {
    const h = renderDemoFor(read(templatePath(kind).slice(1) + '.html'), lead(kind));
    assert.match(h, RULE, kind);
  }
});
