// EW-SE1-TRADES (2026-12-24): on the 320x568 iPhone SE (1st gen) the no-phone el/VVS/måleri demos' Telefon row ("Ert nummer
// läggs in här när ni beställer sidan") stood at 562-606 px after the jump to #kontakt, under the fixed call bar (490-568):
// the owner who tapped "Ring oss" or "Begär offert" saw no way to order. Under 380 px the jump now lands 64 px lower in the
// section (the eyebrow 20 px under the menu, the room the template keeps above the section) and the call bar, whose two
// buttons only lead to #kontakt on these demos, steps aside while the contact rows show. Wider screens, demos with a
// number, salon demos and delivered pages are unchanged. Measured in WebKit with %LOCALAPPDATA%\Atlas\tmp\ew-se1\check3.mjs.
// Own file, picked up by scripts/ew-site-tests.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDemoFor, templatePath } from '../src/demo.js';

const tpl = kind => fs.readFileSync(new URL('../' + templatePath(kind).slice(1) + '.html', import.meta.url), 'utf8');
const lead = (kind, more) => ({ kind, name: 'Prov AB', city: 'Gävle', street: 'Provgatan 3', postcode: '80320', slug: 'prov-' + kind, ...more });
const PHONE = { phone: '+46705550103', phone_display: '070-555 01 03' };
const RULE = '@media (max-width:379px){#kontakt{scroll-margin-top:-64px}.call-bar.demo-at-kontakt{transform:translateY(110%);visibility:hidden}}';
const has = h => h.includes('demo-at-kontakt') || h.includes('scroll-margin-top:-64px');

test('no-phone trades demos: on the narrowest phones the Kontakt jump shows the Telefon row\'s order link above the screen edge', () => {
  for (const kind of ['trades', 'plumbing', 'painting']) {
    const h = renderDemoFor(tpl(kind), lead(kind));
    assert.match(h, /<dt>Telefon<\/dt><dd>Ert nummer läggs in här när ni <a href="\/enkel-webb-formular[^"]*">beställer sidan<\/a>\.<\/dd>/, kind + ': the order link in the Telefon row');
    assert.ok(h.includes(RULE), kind + ': under 380 px the jump lands lower and the call bar can step aside');
    // the bar steps aside while the contact rows show, on its own class (the template's hero rule keeps is-away)
    assert.match(h, /querySelector\('#kontakt \.contact-details'\)[^<]*classList\.toggle\('demo-at-kontakt',e\[0\]\.isIntersecting\)/, kind + ': observer on the contact rows');
    assert.match(h, /querySelector\('\.hero \.actions'\)[^<]*classList\.toggle\('is-away'/, kind + ': the hero rule is still there');
    assert.equal(h.split('demo-at-kontakt').length - 1, 2, kind + ': one rule, one observer');
  }
});

test('trades demos with a number, salon demos and delivered pages are unchanged', () => {
  for (const kind of ['trades', 'plumbing', 'painting']) {
    assert.ok(!has(renderDemoFor(tpl(kind), lead(kind, PHONE))), kind + ' with a number');
    assert.ok(!has(renderDemoFor(tpl(kind), lead(kind, { ...PHONE, delivery: true }))), kind + ' delivery');
  }
  for (const kind of ['salon', 'barber', 'beauty']) {
    assert.ok(!has(renderDemoFor(tpl(kind), lead(kind))), kind + ' no-phone demo');
    assert.ok(!has(renderDemoFor(tpl(kind), lead(kind, { delivery: true }))), kind + ' delivery');
  }
});
