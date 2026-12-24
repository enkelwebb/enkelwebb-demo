// EW-SEC-d-b part 2 (2026-12-23): what a cold review of EW-SEC-d (ae97eb9) found in the same spärrlista code.
//   (a) "Markera matchande" in the admin matched pasted e-mails exactly (and a pasted free-mail domain matched every lead
//       there); the server's paste already finds Gmail dots, +tags and googlemail.com. Now the server answers which leads
//       the paste holds and the admin marks those: one rule.
//   (b) more shared hosts are never keys, and a website host another company in the pool also uses is not a key either.
//   (d) a paste over 5 000 rows was cut silently at 5 000: now 413, nothing written.
//   (e) erasure keys are written first, so a failure part-way never loses an erasure.
// SQLite as D1 with a budget of 50 D1 queries per invocation, a guard, not D1's limit of 1 000 (as tests/sec-d.test.mjs). Made-up companies; nothing goes to the net.
// Run: node --test tests/sec-d-b2.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import * as SUP from '../src/suppress.js';

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const worker = (await import('../src/worker.js')).default;
console.error = () => {};

const LIMIT = 50;
let queries = 0, failSuppressBatch = 0, suppressBatches = 0;
const count = () => { if (++queries > LIMIT) throw new Error('Too many API requests by single Worker invocation'); };
const db = new DatabaseSync(':memory:');
function stmt(sql, args = []) {
  return {
    sql,
    bind: (...a) => stmt(sql, a),
    all: async () => { count(); return { results: db.prepare(sql).all(...args) }; },
    first: async col => { count(); const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => { count(); const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => {
  count();
  // failSuppressBatch = n: the n-th batch that writes spärrlista keys fails (D1 down part-way through a paste).
  if (list.some(s => /INSERT INTO suppress/.test(s.sql)) && ++suppressBatches === failSuppressBatch) throw new Error('D1 test failure');
  db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; }
} };

const SITE = 'https://enkelwebben.se';
const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };
const call = req => { queries = 0; return worker.fetch(req, env, { waitUntil() {} }); };

await call(new Request(SITE + '/admin'));   // schema
const login = await call(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }) }));
const cookie = login.headers.get('set-cookie').split(';')[0];
const admin = async (path, body) => {
  const r = await call(new Request(SITE + '/api/admin/' + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-ew': '1' }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const keys = () => db.prepare('SELECT kind, key, reason FROM suppress ORDER BY kind, key').all().map(r => ({ ...r }));
const addLead = (o) => Number(db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, city, org_nr, email, website) VALUES (?, ?, ?, ?, 'Gävle', ?, ?, ?)`)
  .run(o.source || 'scb', o.sid || o.org || o.name, o.name, o.name.toLowerCase(), o.org || null, o.email || null, o.website || null).lastInsertRowid);

const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };

// (a) ──────────────────────────────────────────────
test('(a) Spärrlista: the paste answers which leads it holds, by the same mailbox rule as the keys', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  const L = {
    dots: addLead({ name: 'Salong Prick AB', org: '5591500001', email: 'salongprick@gmail.com' }),
    google: addLead({ name: 'Klipp Tva AB', org: '5591500002', email: 'klipp.tva@gmail.com' }),
    tag: addLead({ name: 'Firma Tag AB', org: '5591500003', email: 'info@firmatag.se' }),
    org: addLead({ name: 'Org Firma AB', org: '5591500004', email: 'kontakt@orgfirma.se' }),
    dom: addLead({ name: 'Dom Firma AB', org: '5591500005', email: 'boka@post.domfirma.se' }),
    site: addLead({ name: 'Webb Firma', source: 'osm', sid: 'n1', website: 'https://www.webbfirma.se/' }),
    // Controls: another Outlook name (Outlook keeps dots), another gmail company (a pasted "gmail.com" is no key).
    outlook: addLead({ name: 'Annan Salong AB', org: '5591500006', email: 'annan.salong@outlook.com' }),
    gmail: addLead({ name: 'Gmail Firma AB', org: '5591500007', email: 'gmailfirma@gmail.com' }),
  };
  const r = await admin('suppress/add', { rows: [
    { email: 'Salong.Prick@gmail.com', reason: 'nej tack' },
    { email: 'klipptva+svar@googlemail.com', reason: 'nej tack' },
    { email: 'info+nej@firmatag.se', reason: 'nej tack' },
    { orgnr: '5591500004', reason: 'nej tack' },
    { domain: 'domfirma.se', reason: 'nej tack' },
    { domain: 'webbfirma.se', reason: 'nej tack' },
    { email: 'annansalong@outlook.com', reason: 'nej tack' },
    { domain: 'gmail.com', reason: 'nej tack' },
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(Array.isArray(r.body.matched), 'the answer lists the leads the paste holds: ' + JSON.stringify(r.body));
  assert.deepEqual([...r.body.matched].sort((a, b) => a - b), [L.dots, L.google, L.tag, L.org, L.dom, L.site].sort((a, b) => a - b));
});

test('(a) admin: "Markera matchande" marks the leads the server matched, not its own exact-address guess', () => {
  const src = grab(/function optoutMatches\([^)]*\) \{[\s\S]*?\r?\n\}\r?\n/);
  const S = { leads: [
    { id: 1, email: 'salongprick@gmail.com', org_nr: '5591500001' }, { id: 2, email: 'gmailfirma@gmail.com', org_nr: '5591500007' },
    { id: 3, email: 'x@firma.se', do_not_call: 1 }, { id: 4, email: 'annan.salong@outlook.com' },
  ] };
  const optoutMatches = new Function('S', `${src}\nreturn optoutMatches;`)(S);
  const rows = [{ email: 'salong.prick@gmail.com' }, { domain: 'gmail.com' }, { email: 'x@firma.se' }];
  const hit = optoutMatches(rows, { matched: [1, 3] }).map(l => l.id);
  assert.deepEqual(hit, [1], 'the Gmail-dot lead is marked, the other gmail company is not, an already marked one is skipped');
  assert.match(adm, /optoutMatches\(rows, r\)/, 'the paste button hands the server answer to optoutMatches');
});

// (b) ──────────────────────────────────────────────
test('(b) more link, booking and map hosts are never keys; their subdomain sites stay the company\'s own', () => {
  for (const w of ['https://www.google.se/maps/place/Salong', 'https://maps.google.com/?cid=1', 'https://instagr.am/salonga', 'https://youtu.be/abc',
    'https://g.co/kgs/abc', 'https://www.facebook.se/salonga', 'https://cliento.com/business/salonga', 'https://www.booking.com/hotel/se/x.html',
    'https://wolt.com/sv/swe/gavle/restaurant/x', 'https://www.foodora.se/restaurant/x', 'https://www.thefork.se/restaurang/x',
    'https://setmore.com', 'https://simplybook.me', 'https://sumupbookings.com', 'https://zoezi.se']) {
    assert.deepEqual(SUP.suppressKeys({ website: w }), [], w);
  }
  // Booking systems that give each company its own subdomain: that subdomain is the company's own, like salonga.wixsite.com.
  for (const w of ['https://salonga.setmore.com', 'https://salonga.simplybook.me/v2/', 'https://salonga.sumupbookings.com', 'https://salonga.zoezi.se']) {
    assert.deepEqual(SUP.suppressKeys({ website: w }), [{ kind: 'domain', key: new URL(w).hostname }], w);
  }
});

test('(b) Nej tack: a website host another company in the pool also uses is not kept as a key', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  const a = addLead({ name: 'Salong A', source: 'osm', sid: 'n1', website: 'https://bokasalong.example.se/salong-a' });
  addLead({ name: 'Salong B', source: 'osm', sid: 'n2', website: 'https://bokasalong.example.se/salong-b' });
  const own = addLead({ name: 'Salong C', source: 'osm', sid: 'n3', website: 'https://www.salong-c.se' });
  // The same firm twice (an SCB row and its Google row, same name) is not "another company".
  addLead({ name: 'Salong C', source: 'google', sid: 'g3', website: 'https://salong-c.se/' });
  for (const id of [a, own]) assert.equal((await admin('leads/' + id, { do_not_call: true, outcome: 'not_interested' })).status, 200);
  assert.deepEqual(keys().map(k => k.key), ['salong-c.se'], 'only the company\'s own website is kept');
  // Radera takes the same rule.
  db.exec('DELETE FROM suppress');
  assert.equal((await admin(`leads/${a}/delete`, { erasure: true })).status, 200);
  assert.deepEqual(keys(), [], 'Radera keeps no shared host either');
});

test('(b) Spärrlista paste: a lead\'s website host that another company uses is not kept; a pasted domain is', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  addLead({ name: 'Firma Ett AB', org: '5591500011', email: 'firmaett@gmail.com', website: 'https://delad.example.se/ett' });
  addLead({ name: 'Firma Tva', source: 'osm', sid: 'n9', website: 'https://delad.example.se/tva' });
  const r = await admin('suppress/add', { rows: [{ email: 'firmaett@gmail.com', reason: 'nej tack' }, { domain: 'uttrycklig.se', reason: 'nej tack' }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(keys().map(k => k.kind + ':' + k.key), ['domain:uttrycklig.se', 'org:5591500011'], 'org.nr kept, shared host not');
});

// (d) ──────────────────────────────────────────────
test('(d) Spärrlista: a paste over 5 000 rows is refused whole (413), not cut at 5 000', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  const rows = Array.from({ length: 5001 }, (_, i) => ({ domain: `rad${i}.se`, reason: 'nej tack' }));
  const r = await admin('suppress/add', { rows });
  assert.equal(r.status, 413, JSON.stringify(r.body));
  assert.match(r.body.error || '', /inget sparades/);
  assert.equal(keys().length, 0, 'nothing written');
  assert.equal((await admin('suppress/add', { rows: rows.slice(0, 5000) })).status, 200, '5 000 rows still go');
});

// (e) ──────────────────────────────────────────────
test('(e) Spärrlista: erasures are written first, so a failure part-way never loses one', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  const rows = Array.from({ length: 600 }, (_, i) => ({ domain: `nej${i}.se`, reason: 'nej tack' }));
  rows.push({ domain: 'radera-mig.se', reason: 'nej tack', note: 'radering' });
  suppressBatches = 0; failSuppressBatch = 2;
  try { await admin('suppress/add', { rows }); } finally { failSuppressBatch = 0; }
  assert.deepEqual(db.prepare("SELECT key FROM suppress WHERE reason = 'erasure'").all().map(r => r.key), ['radera-mig.se'], 'the erasure is kept');
});
