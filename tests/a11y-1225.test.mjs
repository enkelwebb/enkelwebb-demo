// EW-A11Y-1225 (2026-12-25): faults a keyboard + axe pass found on the release head, kept fixed. Own file, picked up
// by scripts/ew-site-tests.mjs. Measured in Chrome and WebKit at 375 and 1280 px (vault note a11y-2026-12-25.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemoFor, templatePath } from '../src/demo.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const lead = { name: 'Provström El AB', city: 'Trollhättan', street: 'Provgatan 3', postcode: '46130', phone: '+46705550103', phone_display: '070-555 01 03', slug: 'provstrom-el-ab' };
const KINDS = ['salon', 'barber', 'beauty', 'trades', 'plumbing', 'painting'];
const demo = kind => renderDemoFor(read(templatePath(kind).slice(1) + '.html'), { ...lead, kind });
const OWN = ['index.html', 'hemsida-for-elektriker.html', 'hemsida-for-frisorer.html', 'hemsida-for-malare.html', 'hemsida-for-skonhetssalonger.html', 'hemsida-for-vvs.html'];
const TEMPLATES = ['mall1.html', 'mall2.html', 'mall3.html', 'mall3-vvs.html', 'mall3-maleri.html'];
const TRADES = ['mall3.html', 'mall3-vvs.html', 'mall3-maleri.html'];

// The global ring: before, outline:3px solid currentColor sat 4 px outside the element, on the page colour. On filled
// buttons the text colour is chosen against the fill, so the ring matched the page: 1.0:1 on 'Fyll i beställningsformulär',
// 1.1:1 on 'Beställ grundpaket', 1.0:1 on the salon hero's 'Boka din tid'. Now a dark line with a white edge on both sides.
function ring(h, where) {
  const m = h.match(/(?:^|[\s}])\s*:focus-visible\s*\{([^}]*)\}/);
  assert.ok(m, where + ': has a global :focus-visible rule');
  const r = m[1];
  const w = Number((r.match(/outline:\s*(\d+)px solid #141210/) || [])[1]);
  const off = Number((r.match(/outline-offset:\s*(\d+)px/) || [])[1]);
  const halo = Number((r.match(/box-shadow:\s*0 0 0 (\d+)px #fff/) || [])[1]);
  assert.ok(w >= 2, where + ': dark outline: ' + r);
  assert.ok(off >= 1 && halo >= off + w + 2, where + ': white edge inside and outside the dark line: ' + r);
  assert.ok(!/outline:\s*3px solid currentColor/.test(h), where + ': no currentColor ring left');
}

test('own pages and every template: the focus ring shows on light pages, dark sections and filled buttons alike', () => {
  for (const f of [...OWN, ...TEMPLATES]) ring(read(f), f);
  for (const kind of KINDS) ring(demo(kind), 'demo ' + kind);
});

test('trades: buttons no longer get the yellow ring (1.5:1 on white)', () => {
  for (const f of TRADES) {
    const h = read(f);
    assert.ok(!/\.btn:focus-visible\s*\{[^}]*outline:[^}]*var\(--yellow\)/.test(h), f);
  }
});

test('trades on phones: Tab never leaves the focused link under the fixed call bar (WCAG 2.4.11)', () => {
  for (const src of [...TRADES.map(f => [f, read(f)]), ...['trades', 'plumbing', 'painting'].map(k => ['demo ' + k, demo(k)])]) {
    const [where, h] = src;
    const start = h.indexOf('@media (max-width: 800px)');
    const block = h.slice(start, h.indexOf('@media (max-width: 480px)', start));
    assert.ok(/\.call-bar \{ display: grid;[^}]*position: fixed;[^}]*bottom: 0/.test(block), where + ': the fixed call bar is in this block');
    const pad = Number((block.match(/html \{ scroll-padding-bottom: (\d+)px; \}/) || [])[1]);
    // the bar is 78 px tall at 375 px (12 + 48 px button + 12 + border); 'Visa karta', 'Öppna i Google Maps' and
    // 'Till toppen' were fully under it after Tab
    assert.ok(pad >= 90, where + ': scroll-padding-bottom ' + pad);
  }
});

test('order forms: a hidden radio covers its whole card, so Tab scrolls the card into view (was a 1 px corner)', () => {
  for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
    const h = read(f);
    const sel = '.pkg-card input,.design-opt input,.color-opt input,.radio-opt input';
    const first = h.indexOf(sel + '{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none;}');
    // EW-A11Y-COLDREV: covers the card only with keyboard focus (a tap on a half-visible card made Chrome scroll), tests/a11y-coldrev
    const cover = h.indexOf(sel.split(',').map(s => s + ':focus-visible').join(',') + '{inset:0;width:100%;height:100%;margin:0;}');
    assert.ok(first > 0 && cover > first, f + ': the cover rule comes after the 1 px rule');
    for (const c of ['.pkg-card{position:relative;}', '.design-opt{position:relative;}', '.color-opt{position:relative;}', '.radio-opt{position:relative;']) assert.ok(h.includes(c), f + ': ' + c);
    assert.ok(h.includes('.pkg-card input:focus-visible+label'), f + ': the ring is still drawn on the card');
  }
});

test('fade-in blocks: a block that gets keyboard focus is shown at once', () => {
  assert.match(read('index.html'), /\.js \.reveal:focus-within \{ opacity: 1; transform: none; transition: none; \}/);
  for (const f of ['mall1.html', 'mall2.html']) assert.match(read(f), /\.reveal:focus-within \{ opacity: 1; transform: none; transition: none; \}/, f);
  for (const kind of ['salon', 'barber', 'beauty']) assert.match(demo(kind), /\.reveal:focus-within \{/, kind);
});
