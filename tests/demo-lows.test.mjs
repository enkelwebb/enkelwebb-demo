// EW-DEMO-COLDREV-LOWS (2026-12-24): two small leftovers from the demo cold review.
// 1. The booking link ("bokningslank") had no length cap: the order form took any length and the Worker stored up to
//    20 000 characters, so a pasted tracking URL (or junk) became the href of every booking button. Cap: 500 characters,
//    refused with a Swedish message by the Worker (src/orders.js parseOrder, BOOKING_MAX) and by the form before sending;
//    the form's preview, its ?bokning= prefill and the demo's buttons treat a longer link as none (same rule as ew-deliver.mjs).
//    No maxlength attribute: the browser would cut a pasted link short without a word and send a broken address.
// 2. One word for a booking button that goes to another booking site than Bokadirekt: "Boka tid", as the demo, the
//    templates' menu button and the landing pages ("Knappen Boka tid") already say (dna.md: salon sites have a "Boka tid"
//    button). The form preview said "Boka online"; ew-deliver.mjs (vault) gets the same word.
// Run: node --test tests/demo-lows.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import vm from 'node:vm';
import * as ORD from '../src/orders.js';
import { bookingHost, bookingUrl, orderLink, renderDemoFor } from '../src/demo.js';

const BASE = 'https://www.bokadirekt.se/places/salong-test-12345';
const sized = n => BASE + '?' + 'x'.repeat(n - BASE.length - 1);   // a real-looking Bokadirekt link of exactly n characters
const LONG = sized(501), MAX = sized(500);
const TIMMA = 'https://www.timma.se/salong-test';
const consent = { villkor_godkanda: 'ja', bestallning_bekraftad: 'ja', gdpr_godkand: 'ja' };
const order = extra => new URLSearchParams({ foretagsnamn: 'Salong Test AB', epost: 'info@test.se', ...consent, ...extra }).toString();

test('sizes are what the test says', () => { assert.equal(LONG.length, 501); assert.equal(MAX.length, 500); });

test('the Worker refuses a booking link over 500 characters with a Swedish message', () => {
  assert.equal(ORD.BOOKING_MAX, 500);
  const r = ORD.parseOrder(order({ bokningslank: LONG }));
  assert.equal(r.status, 400, 'refused, nothing stored');
  assert.match(r.error, /för lång/);
  assert.match(r.error, /500 tecken/);
  assert.ok(ORD.parseOrder(order({ bokningslank: MAX })).order, '500 characters are fine');
  assert.ok(ORD.parseOrder(order({ bokningslank: '  ' + MAX + '  ' })).order, 'spaces around do not count (the form trims)');
  assert.ok(ORD.parseOrder(order({ bokningslank: '' })).order, 'empty is fine');
  // a second copy of the field (a hand-made post) is checked too
  const two = order({ bokningslank: MAX }) + '&bokningslank=' + encodeURIComponent(LONG);
  assert.equal(ORD.parseOrder(two).status, 400, 'every copy is checked');
  // trades send the same box as "omrade" (free text): not a link, no link cap
  assert.ok(ORD.parseOrder(order({ omrade: 'Trollhättan, Vänersborg '.repeat(30) })).order, 'work area is not a link');
});

test('the Worker answers 400 with that message, not a crash', async () => {
  registerHooks({ load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  } });
  const worker = (await import('../src/worker.js')).default;
  const db = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a), all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); } });
  const D1 = { prepare: sql => stmt(sql), batch: async list => list.map(s => s.exec()) };
  const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', STATS_TOKEN: 'atlas-stats-token-0123456789', ASSETS: { fetch: async () => new Response('asset') } };
  const SITE = 'https://enkelwebben.se';
  const post = body => worker.fetch(new Request(SITE + '/api/order', { method: 'POST', body,
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, 'cf-connecting-ip': '1.2.3.4' } }), env, { waitUntil() {} });
  let r = await post(order({ bokningslank: LONG }));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /för lång/);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'orders'").get() ? db.prepare('SELECT COUNT(*) AS n FROM orders').get().n : 0, 0, 'nothing stored');
  r = await post(order({ bokningslank: MAX }));
  assert.equal(r.status, 200, 'a 500-character link is taken');
});

// The order forms' own scripts on a small fake DOM (as tests/demo-booking-prefill.test.mjs)
function form(file, search = '') {
  const html = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const location = { search };
  const nodes = new Map();
  const el = id => { if (!nodes.has(id)) nodes.set(id, { id, value: '', style: {}, dataset: {}, textContent: '', classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, removeAttribute() {} }); return nodes.get(id); };
  const ctx = { console: { error() {} }, URLSearchParams, URL, AbortController, Date, location, setTimeout() { return 1; }, clearTimeout() {}, alert() {},
    document: { getElementById: el, createElement: () => ({ style: {} }), querySelectorAll: () => [], querySelector: () => null, addEventListener() {} },
    window: { location, addEventListener() {}, scrollTo() {} }, HTMLFormElement: { prototype: {} } };
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], ctx);
  return { ctx, html };
}

for (const file of ['enkel-webb-formular.html', 'enkel-webb-formular-public.html']) {
  test(file + ': a booking link over 500 characters gets a clear message and no booking button', () => {
    const { ctx, html } = form(file);
    assert.match(ctx.linkProblem(LONG), /för lång.*500 tecken/);
    assert.equal(ctx.linkProblem(MAX), '', '500 characters are fine');
    assert.equal(ctx.bookingHost(LONG), '', 'preview: no button to a link the page will not get');
    assert.deepEqual([...ctx.bookingWords(LONG, '070-123 45 67', '')], ['Ring oss så hittar vi en tid som passar dig.', 'Ring och boka →']);
    assert.ok(!/id="f-bokning"[^>]*maxlength/.test(html), 'no maxlength: the browser would cut a pasted link without a word');
  });
  test(file + ': another booking site than Bokadirekt says "Boka tid", like the demo and the delivered page', () => {
    const { ctx } = form(file);
    assert.deepEqual([...ctx.bookingWords(TIMMA, '070-123 45 67', '')], ['Enkel och snabb bokning online.', 'Boka tid →']);
    assert.deepEqual([...ctx.bookingWords(BASE, '070-123 45 67', '')], ['Enkel och snabb bokning online via Bokadirekt.', 'Boka via Bokadirekt →'], 'Bokadirekt keeps its words');
  });
}

test('the personal form does not prefill a booking link over 500 characters', () => {
  assert.equal(form('enkel-webb-formular.html', '?bokning=' + encodeURIComponent(MAX)).ctx.bookingParam(), MAX);
  assert.equal(form('enkel-webb-formular.html', '?bokning=' + encodeURIComponent(LONG)).ctx.bookingParam(), '');
});

test('the demo links no booking page over 500 characters (its order link then carries none)', () => {
  assert.equal(bookingUrl(MAX), MAX);
  assert.equal(bookingHost(LONG), null);
  const param = link => new URL(link.replace(/&amp;/g, '&'), 'https://enkelwebben.se').searchParams.get('bokning');
  assert.equal(param(orderLink({ name: 'Salong Test AB', kind: 'salon', website: LONG })), null);
  const mall1 = readFileSync(new URL('../mall1.html', import.meta.url), 'utf8');
  const h = renderDemoFor(mall1, { name: 'Salong Test AB', city: 'Gävle', kind: 'salon', website: LONG, phone: '+46701234567', slug: 'salong-test-ab' });
  assert.ok(!h.includes('xxxxxxxxxx'), 'the long link is on no button');
});
