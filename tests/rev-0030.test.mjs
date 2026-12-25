// Cold review 0030: OSM notice on every demo kind, every template; booking cap edge cases client vs Worker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { renderDemoFor, templatePath } from '../src/demo.js';
import * as ORD from '../src/orders.js';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const NOTICE = 'openstreetmap.org/copyright';

test('every kind and variant renders with source osm and gets one notice; delivery none', () => {
  const rows = [
    { kind: 'salon', name: 'Salong Prov AB' }, { kind: 'barber', name: 'Prov Barber' }, { kind: 'beauty', name: 'Hudstudio Prov AB' },
    { kind: 'beauty', name: 'Lilja Nails AB' }, { kind: 'salon', name: 'Falu Barbershop AB' }, { kind: undefined, name: 'X AB' },
    { kind: 'trades', name: 'Prov El AB' }, { kind: 'plumbing', name: 'Prov Rör AB' }, { kind: 'painting', name: 'Prov Måleri AB' },
  ];
  for (const r of rows) for (const extra of [{}, { phone: '+46261234567', phone_display: '026-12 34 56', street: 'Storgatan 1', postcode: '80255' },
    { website: 'https://www.bokadirekt.se/places/prov-1' }]) {
    const tpl = read(templatePath(r.kind).slice(1) + '.html');
    const row = { ...r, ...extra, city: 'Gävle', slug: 'x', source: 'osm' };
    const h = renderDemoFor(tpl, row);
    assert.equal(h.split(NOTICE).length - 1, 1, JSON.stringify(row));
    const main = h.slice(h.indexOf('<main'), h.indexOf('</main>'));
    assert.ok(main.includes(NOTICE), 'notice inside main: ' + r.kind);
    assert.ok(!renderDemoFor(tpl, { ...row, delivery: true }).includes(NOTICE), 'delivery: ' + r.kind);
  }
});

function form(file) {
  const html = read(file);
  const location = { search: '' };
  const nodes = new Map();
  const el = id => { if (!nodes.has(id)) nodes.set(id, { id, value: '', style: {}, dataset: {}, textContent: '', classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, removeAttribute() {} }); return nodes.get(id); };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location, setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {} }), querySelectorAll: () => [], querySelector: () => null, addEventListener() {} },
    window: { location, addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx);
  return ctx;
}
const consent = { villkor_godkanda: 'ja', bestallning_bekraftad: 'ja', gdpr_godkand: 'ja' };
const order = extra => new URLSearchParams({ foretagsnamn: 'Salong Test AB', epost: 'info@test.se', ...consent, ...extra }).toString();

test('form OK implies Worker OK for the value the form submits (linkFix), over many edge inputs', () => {
  const B = 'https://www.bokadirekt.se/places/';
  const inputs = [];
  for (const n of [480, 490, 492, 493, 494, 495, 499, 500, 501]) {
    inputs.push(B + 'x'.repeat(n - B.length));
    inputs.push('bokadirekt.se/places/' + 'x'.repeat(n - 21));
    inputs.push('http://www.bokadirekt.se/places/' + 'x'.repeat(n - 32));
    inputs.push(B + 'salong-' + 'å'.repeat(Math.floor((n - B.length - 7) / 6)));
    inputs.push('https://www.BOKADIREKT.se:443/./places/' + 'x'.repeat(n - 40));
    inputs.push(B + 'x'.repeat(n - B.length - 6) + '#a b c');
    inputs.push(B + 'a|b^c`' + 'x'.repeat(n - B.length - 6));
  }
  for (const file of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
    const c = form(file);
    for (const s of inputs) {
      const sent = c.linkFix(s);
      const okClient = c.linkProblem(s) === '';
      const r = ORD.parseOrder(order({ bokningslank: sent }));
      if (okClient) assert.ok(r.order, `${file}: form OK but Worker refuses (${s.length}): ${r.error}`);
    }
  }
});
