// EW-TRADES-HOURS (2026-12-23, from the owner walk EW-DEMO-WALK): the order form opened from a trades demo (?bransch=el|vvs|maleri)
// prefilled the salon's example hours (Mon-Fri 09-18, Saturday 10-16), while the trades demo it came from says
// "Måndag–fredag 07.00–16.00, lördag–söndag stängt". An electrician who did not touch the table ordered a Saturday opening.
// Now a trades form starts with the trades demo's hours (read here from the mall3 templates, so the two cannot drift apart),
// and every salon, barber and beauty form keeps the salon example exactly as before.
// The vault's scripts/ew-order-examples.mjs reads TRADE_OPEN / TRADE_CLOSE / TRADE_SHUT from the form, so an untouched trades
// order is still flagged as "example hours" before delivery (EW-EXAMPLE-LEFT / EW-EXAMPLE-DELIVER).
// Runs the forms' own scripts on a small fake DOM. Run: node --test tests/form-hours.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const FORMS = ['enkel-webb-formular-public.html', 'enkel-webb-formular.html'];
const TEMPLATES = { el: 'mall3.html', vvs: 'mall3-vvs.html', maleri: 'mall3-maleri.html' };

// The table the form builds on page load, as [open, close, shut] per day (Mon..Sun), with the select's disabled state checked
function prefill(file, search = '') {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  const nodes = new Map(), rows = [];
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, { id, value: '', checked: false, disabled: false, style: {}, dataset: {}, textContent: '', innerHTML: '',
      addEventListener() {}, removeAttribute() {}, appendChild(c) { if (id === 'hours-body') rows.push(c); }, classList: { toggle() {}, add() {}, remove() {} } });
    return nodes.get(id);
  };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location: { search },
    setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {}, textContent: '', innerHTML: '' }), querySelectorAll: () => [], querySelector: () => null, addEventListener() {} },
    window: { addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx, { filename: file });
  ctx.buildHours();
  assert.equal(rows.length, 7, file + search + ': seven day rows');
  return rows.map((tr, i) => {
    const sel = idp => {
      const m = tr.innerHTML.match(new RegExp(`<select[^>]*id="${idp}-${i}"([^>]*)>([\\s\\S]*?)</select>`));
      assert.ok(m, `${file}${search}: day ${i} has ${idp}-${i}`);
      const picked = [...m[2].matchAll(/<option value="([^"]*)" selected>/g)].map(x => x[1]);
      assert.ok(picked.length <= 1, 'at most one option selected');
      return { value: picked[0] || '', disabled: /\bdisabled\b/.test(m[0].slice(0, m[0].indexOf('>'))) };
    };
    const o = sel('ho'), c = sel('hc');
    const shut = /<input type="checkbox" name="stangt_[a-z]+" value="ja" checked/.test(tr.innerHTML);
    assert.equal(o.disabled, shut, `${file}${search}: day ${i} open select disabled exactly when the day is shut`);
    assert.equal(c.disabled, shut, `${file}${search}: day ${i} close select disabled exactly when the day is shut`);
    return [o.value, c.value, shut];
  });
}

// What the trades demo (and the delivered trades page before the owner's own hours) says, read from its template
function demoHours(tpl) {
  const html = fs.readFileSync(path.join(root, tpl), 'utf8');
  const m = html.match(/<dt>Öppettider<\/dt><dd>Måndag–fredag (\d\d)\.(\d\d)–(\d\d)\.(\d\d)<br>Lördag–söndag stängt<\/dd>/);
  assert.ok(m, tpl + ': contact row still reads "Måndag–fredag HH.MM–HH.MM<br>Lördag–söndag stängt"');
  const week = [`${m[1]}:${m[2]}`, `${m[3]}:${m[4]}`, false];
  return [week, week, week, week, week, ['', '', true], ['', '', true]];
}

const SALON = [...Array(5).fill(['09:00', '18:00', false]), ['10:00', '16:00', false], ['', '', true]];

test('the three trades demos show the same hours (Mon-Fri 07.00-16.00, weekend closed)', () => {
  for (const tpl of Object.values(TEMPLATES)) assert.deepEqual(demoHours(tpl)[0], ['07:00', '16:00', false], tpl);
});

for (const file of FORMS) {
  for (const [trade, tpl] of Object.entries(TEMPLATES)) {
    test(`${file}?bransch=${trade}: prefills the trades demo's hours, no Saturday`, () => {
      assert.deepEqual(prefill(file, '?bransch=' + trade), demoHours(tpl));
    });
  }

  for (const search of ['', '?tjanster=barber', '?tjanster=beauty', '?bransch=okand', '?paket=premium']) {
    test(`${file}${search || ' (salon)'}: salon example hours unchanged (Mon-Fri 09-18, Sat 10-16, Sun closed)`, () => {
      assert.deepEqual(prefill(file, search), SALON);
    });
  }

  test(file + ': the example hours are plain literals the vault check can read (TRADE_OPEN / TRADE_CLOSE / TRADE_SHUT)', () => {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    for (const name of ['DEF_OPEN', 'DEF_CLOSE', 'DEF_SHUT', 'TRADE_OPEN', 'TRADE_CLOSE', 'TRADE_SHUT'])
      assert.match(html, new RegExp(`const\\s+${name}\\s*=\\s*\\[[^\\]]*\\]`), name + ' is a literal array');
  });
}
