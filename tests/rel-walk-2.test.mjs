// EW-REL-WALK-2 (2026-12-23): the customer's copy on the thank-you page, for a service without a price.
// A trades order (el, VVS, måleri) comes with three services and no prices (the form says "lämna tomt om ni lämnar offert"),
// so the receipt showed "Tjänster och priser" with each service name squeezed into the narrow grey label column
// ("Läckor & akuta / fel") next to an empty value column. Found walking Högkvist VVS AB, Elinstallation i Strömsbro AB and
// Måleriservice mm i Trollhättan AB to the thank-you page (WebKit + Chrome 390, Chrome 1366).
// Now: a row without a value spans the whole row in normal text, and the section is called "Tjänster" when no service has
// a price or a time. Rows with a value (salon prices, team roles) look as before. Both order forms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const FILES = ['enkel-webb-formular.html', 'enkel-webb-formular-public.html'];
const src = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

// Run the form's own receiptSections + showReceipt with a small fake page.
function receiptFor(file, entries) {
  const html = src(file);
  const fn = name => { const m = html.match(new RegExp('function ' + name + '\\([\\s\\S]*?\\r?\\n}\\r?\\n')); assert.ok(m, file + ': ' + name + ' found'); return m[0]; };
  const esc = fn('esc');
  const receipt = { innerHTML: '' };
  const document = {
    querySelectorAll: () => [],
    querySelector: sel => sel === '.legal-text' ? { innerText: 'Villkor v1.4\n\nVillkorstext.' } : null,
    getElementById: id => id === 'receipt' ? receipt : id === 'legal-price' ? { textContent: '3 000 kr' } : null,
  };
  const payload = { _e: entries, get(k) { const e = entries.find(([a]) => a === k); return e ? e[1] : null; }, entries() { return entries[Symbol.iterator](); } };
  const ctx = { document, payload, RECEIPT: [], console };
  vm.createContext(ctx);
  vm.runInContext(`const DAYS = ['Måndag','Tisdag','Onsdag','Torsdag','Fredag','Lördag','Söndag'];
const DAY_KEYS = ['mandag','tisdag','onsdag','torsdag','fredag','lordag','sondag'];
let RECEIPT = [];
${esc}${fn('dropKr')}${fn('plainPrice')}${fn('priceText')}${fn('receiptSections')}${fn('showReceipt')}
showReceipt(payload); this.out = RECEIPT;`, ctx);
  return { sections: ctx.out, html: receipt.innerHTML };
}

const TRADES = [['foretagsnamn', 'Högkvist VVS AB'], ['tjanst_1', 'Läckor & akuta fel'], ['pris_1', ''], ['tid_1', ''],
  ['tjanst_2', 'Kranar & blandare'], ['pris_2', ''], ['tid_2', ''], ['tjanst_3', 'Stopp i avlopp'], ['pris_3', ''], ['tid_3', '']];
const SALON = [['foretagsnamn', 'Hårharmoni i Sandviken AB'], ['tjanst_1', 'Klippning'], ['pris_1', '350 kr'], ['tid_1', '30min'],
  ['tjanst_2', 'Färgning'], ['pris_2', ''], ['tid_2', ''], ['team_namn_1', 'Anna'], ['team_roll_1', '']];

for (const file of FILES) {
  test(file + ': trades services without prices are listed under "Tjänster", each name across the whole row', () => {
    const { sections, html } = receiptFor(file, TRADES);
    const s = sections.find(x => /^Tjänster/.test(x.title));
    assert.equal(s.title, 'Tjänster');
    assert.ok(!html.includes('Tjänster och priser'), 'no "och priser" heading when nothing has a price');
    for (const name of ['Läckor &amp; akuta fel', 'Kranar &amp; blandare', 'Stopp i avlopp'])
      assert.ok(html.includes('<div class="solo"><dt>' + name + '</dt><dd></dd></div>'), name + ' is a full-width row');
  });

  test(file + ': salon services with a price keep "Tjänster och priser" and the two columns; empty rows go full width', () => {
    const { sections, html } = receiptFor(file, SALON);
    assert.ok(sections.some(x => x.title === 'Tjänster och priser'));
    assert.ok(html.includes('<div><dt>Klippning</dt><dd>350 kr, 30min</dd></div>'), 'priced row unchanged');
    assert.ok(html.includes('<div class="solo"><dt>Färgning</dt><dd></dd></div>'), 'a service left without price spans the row');
    assert.ok(html.includes('<div class="solo"><dt>Anna</dt><dd></dd></div>'), 'a team member without role spans the row');
    assert.ok(html.includes('<div><dt>Företagsnamn</dt><dd>Hårharmoni i Sandviken AB</dd></div>') || html.includes('<dd>Hårharmoni i Sandviken AB</dd>'), 'own details unchanged');
  });

  test(file + ': the full-width row is styled: one column, normal text colour, empty value hidden (also in print)', () => {
    const css = src(file).match(/<style[\s\S]*?<\/style>/)[0];
    assert.match(css, /\.receipt dl div\.solo\{[^}]*grid-template-columns:1fr/);
    assert.match(css, /\.receipt dl div\.solo dt\{[^}]*color:var\(--ink\)/);
    assert.match(css, /\.receipt dl div\.solo dd\{[^}]*display:none/);
  });
}
