// Beställningar till egen server (kort ew-legal A, 2026-12-18): node --test tests/orders.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as ORD from '../src/orders.js';

const base = { foretagsnamn: 'Salong Test AB', villkor_godkanda: 'ja', bestallning_bekraftad: 'ja', gdpr_godkand: 'ja', epost: 'info@test.se', telefon: '070-000 00 00', paket: 'Grundpaket — 3 000 kr', beskrivning: 'Klipp' };
const body = o => new URLSearchParams(o).toString();

test('a normal order is accepted and keeps every field', () => {
  const r = ORD.parseOrder(body({ ...base, oppnar_mon: '09:00', _replyto: 'info@test.se', _subject: 'Ny beställning' }));
  assert.ok(r.order);
  assert.equal(r.order.company, 'Salong Test AB');
  assert.equal(r.order.email, 'info@test.se');
  assert.equal(r.order.package, 'Grundpaket — 3 000 kr');
  assert.deepEqual(r.order.fields.find(f => f[0] === 'oppnar_mon'), ['oppnar_mon', '09:00']);
  assert.ok(!r.order.fields.some(f => f[0].startsWith('_')), 'old Formspree fields are dropped');
});
test('honeypot filled = spam, nothing stored', () => {
  assert.deepEqual(ORD.parseOrder(body({ ...base, _gotcha: 'http://spam' })), { spam: true });
  assert.ok(ORD.parseOrder(body({ ...base, _gotcha: '' })).order, 'empty honeypot is fine');
});
test('required fields and a way to reach the customer', () => {
  assert.equal(ORD.parseOrder(body({ ...base, foretagsnamn: ' ' })).status, 400);
  const { villkor_godkanda, ...noTerms } = base;
  assert.equal(ORD.parseOrder(body(noTerms)).status, 400);
  assert.equal(ORD.parseOrder(body({ ...base, epost: '', telefon: '' })).status, 400);
  assert.ok(ORD.parseOrder(body({ ...base, epost: '' })).order, 'phone only is enough');
  assert.equal(ORD.parseOrder(body({ ...base, epost: 'inte-en-adress' })).status, 400);
});
// EW-ORDER-REQUIRED (2026-12-24): all three boxes the form requires (cb1-cb3, value "ja") are required by the server too,
// so a direct POST cannot store an order the customer never accepted. Only an explicit "ja" passes; missing, empty or
// anything else ('nej', 'on', 'true') fails closed. Same rule as the vault's scripts/ew-deliver.mjs (A-DELIVER-CONSENT).
test('the three consent boxes: all must be "ja", else 400 with a Swedish message and nothing stored', () => {
  const BOXES = ['villkor_godkanda', 'bestallning_bekraftad', 'gdpr_godkand'];
  for (const k of BOXES) {
    const { [k]: _, ...without } = base;
    const r = ORD.parseOrder(body(without));
    assert.equal(r.status, 400, 'missing ' + k);
    assert.ok(!r.order, 'missing ' + k + ': no order');
    assert.match(r.error, /Kryssa i/, 'missing ' + k + ': says what to do, in Swedish');
    assert.ok(!/villkor_godkanda|bestallning_bekraftad|gdpr_godkand/.test(r.error), 'no raw field names shown to the customer');
    for (const v of ['nej', 'on', 'true', '1', '', ' ', 'jaa', 'ja nej']) {
      const rv = ORD.parseOrder(body({ ...base, [k]: v }));
      assert.equal(rv.status, 400, `${k}=${JSON.stringify(v)} refused`);
    }
  }
  const r = ORD.parseOrder(body({ ...base, bestallning_bekraftad: 'nej', gdpr_godkand: '' }));
  assert.match(r.error, /beställningen/i, 'names the order box');
  assert.match(r.error, /personuppgifter/i, 'names the GDPR box');
  assert.ok(!/villkoren/.test(r.error), 'does not name a box that was ticked');
});
test('consent: the error never echoes what was sent', () => {
  const r = ORD.parseOrder(body({ ...base, gdpr_godkand: '<img src=x onerror=alert(1)>' }));
  assert.equal(r.status, 400);
  assert.ok(!r.error.includes('<') && !r.error.includes('onerror'), r.error);
});
test('consent: a repeated box counts only if every copy is "ja" (no "nej" hidden behind a "ja")', () => {
  const p = new URLSearchParams(base); p.append('gdpr_godkand', 'nej');
  assert.equal(ORD.parseOrder(p.toString()).status, 400, 'ja + nej refused');
  const q = new URLSearchParams({ ...base, gdpr_godkand: 'nej' }); q.append('gdpr_godkand', 'ja');
  assert.equal(ORD.parseOrder(q.toString()).status, 400, 'nej + ja refused');
});
test('consent: exactly what the real forms send passes (value="ja"), with the same tolerance as ew-deliver (trim, case)', async () => {
  assert.ok(ORD.parseOrder(body(base)).order, 'all three "ja" stored');
  assert.ok(ORD.parseOrder(body({ ...base, gdpr_godkand: ' JA ' })).order, 'JA with spaces is still yes');
  const fs = await import('node:fs');
  for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
    const h = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    for (const k of ['villkor_godkanda', 'bestallning_bekraftad', 'gdpr_godkand'])
      assert.match(h, new RegExp(`type="checkbox"[^>]*name="${k}" value="ja" required`), f + ': ' + k + ' sends "ja" and is required');
  }
});
test('size and field limits', () => {
  assert.equal(ORD.parseOrder('').status, 400);
  assert.equal(ORD.parseOrder(body({ ...base, ovrigt: 'x'.repeat(70000) })).status, 413);
  const many = { ...base }; for (let i = 0; i < 210; i++) many['f' + i] = 'v';
  assert.equal(ORD.parseOrder(body(many)).status, 400);
  const long = ORD.parseOrder(body({ ...base, ovrigt: 'y'.repeat(21000) }));
  assert.equal(long.order.fields.find(f => f[0] === 'ovrigt')[1].length, ORD.MAX_VALUE);
  assert.ok(!ORD.parseOrder(body({ ...base, 'bad name<script>': 'x' })).order.fields.some(f => f[0].includes('<')));
});
test('orderRow parses stored fields and survives bad JSON', () => {
  assert.deepEqual(ORD.orderRow({ id: 1, fields: '[["a","b"]]', status: 'ny' }).fields, [['a', 'b']]);
  assert.deepEqual(ORD.orderRow({ id: 2, fields: '{bad', status: 'ny' }).fields, []);
});
test('the real form fields pass: every name in both forms is a field name the server keeps', async () => {
  const fs = await import('node:fs');
  for (const f of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
    const names = [...fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').matchAll(/name="([a-z0-9_]+)"/gi)].map(m => m[1])
      .filter(n => !n.startsWith('_') && !['viewport', 'robots', 'referrer', 'description'].includes(n));
    for (const n of names) assert.match(n, /^[a-z0-9_-]{1,60}$/i, f + ': ' + n);
  }
});
