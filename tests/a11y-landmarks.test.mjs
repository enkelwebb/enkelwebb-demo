// EW-LH (2026-12-23): faults an axe scan found on the release head, kept fixed. Own file, picked up by
// scripts/ew-site-tests.mjs; not added to any shared npm test line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemoFor, templatePath } from '../src/demo.js';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const lead = { name: 'Provström El AB', city: 'Trollhättan', street: 'Provgatan 3', postcode: '46130', phone: '+46705550103', phone_display: '070-555 01 03', slug: 'provstrom-el-ab' };
const KINDS = ['salon', 'barber', 'beauty', 'trades', 'plumbing', 'painting'];

test('demos: all content sits in landmarks (axe region): banner region on salons, note and order button inside <main>', () => {
  for (const kind of KINDS) {
    const h = renderDemoFor(read(templatePath(kind).slice(1) + '.html'), { ...lead, kind });
    const main = h.slice(h.indexOf('<main'), h.indexOf('</main>'));
    assert.ok(main.includes('<p id="demo-note"') && main.includes('<div id="demo-order"'), kind + ': note and order button inside main');
    const after = h.slice(h.indexOf('</main>'), h.indexOf('<footer'));
    assert.ok(!after.includes('demo-note') && !after.includes('demo-order'), kind + ': nothing of the demo between main and footer');
    const banner = h.match(/<div class="demo-banner">[\s\S]*?<\/div>/)[0];
    // salon templates have the banner on its own above the menu, trades templates inside <header>
    if (templatePath(kind) === '/mall1') assert.match(banner, /^<div class="demo-banner"><span role="region" aria-label="Om den här sidan">[^]*Beställ sidan<\/a><\/span><\/div>$/, kind);
    else assert.ok(h.indexOf('<header') < h.indexOf('<div class="demo-banner">') && h.indexOf('</header>') > h.indexOf('<div class="demo-banner">'), kind + ': banner inside header');
  }
});

test('example pages: salon banners are a labelled region; the end order button goes inside <main>', () => {
  for (const f of ['mall1.html', 'mall2.html']) assert.match(read(f), /<div class="demo-banner"><span role="region" aria-label="Om den här sidan">Demo · [^<]*<a [^]*?Beställ en sida som den här<\/a><\/span><script>/, f);
  for (const f of ['mall1.html', 'mall2.html', 'mall3.html', 'mall3-vvs.html', 'mall3-maleri.html']) {
    const h = read(f);
    assert.ok(h.includes("f=document.querySelector('main')") && h.includes('f.appendChild(p)') && !h.includes('f.parentNode.insertBefore(p,f)'), f);
  }
});

test('trades templates: the menu button is named by its own visible text (WCAG 2.5.3), state by aria-expanded', () => {
  for (const f of ['mall3.html', 'mall3-vvs.html', 'mall3-maleri.html']) {
    const h = read(f);
    const btn = h.match(/<button class="nav-toggle"[^>]*>/)[0];
    assert.ok(!btn.includes('aria-label') && btn.includes('aria-expanded="false"'), f + ': ' + btn);
    assert.ok(!h.includes("setAttribute('aria-label'"), f + ': script no longer renames the button');
    assert.ok(h.includes("toggle.setAttribute('aria-expanded', String(open))"), f + ': state still announced');
  }
});

test('order forms: the live-preview label is readable (>= 4.5:1 on its dark bar)', () => {
  for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
    const a = Number(read(f).match(/\.preview-top-bar\{[^}]*;color:rgba\(255,255,255,([\d.]+)\)/)[1]);
    assert.ok(a >= 0.5, f + ': alpha ' + a + ' (0.3 gave 2.7:1 on #141414, 0.5 gives 5.2:1)');
  }
});

test('leveransguide has one main landmark', () => {
  const h = read('leveransguide.html');
  assert.equal(h.split('<main').length, 2);
  assert.ok(h.includes('<main class="page">') && /<\/main>\s*<\/body>/.test(h));
});
