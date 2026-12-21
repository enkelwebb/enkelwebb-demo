// Beställningar till egen server (kort ew-legal A, 2026-12-18): node --test tests/orders.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as ORD from '../src/orders.js';

const base = { foretagsnamn: 'Salong Test AB', villkor_godkanda: 'ja', epost: 'info@test.se', telefon: '070-000 00 00', paket: 'Grundpaket — 3 000 kr', beskrivning: 'Klipp' };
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
