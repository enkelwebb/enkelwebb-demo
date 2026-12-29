// EW-SEC-d (2026-12-23): security review of the mailbox-day release 8e58ca3..45e5c77 (EW-GUARD-TEXT, EW-BARBER-WORD,
// EW-SUPPRESS-RED). Findings in the vault: projects/enkelwebben/sec-d-2026-12-23.md.
// SQLite as D1 with a budget of 50 D1 queries per invocation (a batch() counts as one query, as in
// tests/security-b.test.mjs). D1's real limit is 1 000 queries per invocation, also on Workers Free
// (developers.cloudflare.com/d1/platform/limits/, page of 2026-12-23, per EW-FAILCLOSED-c review 4); 50 is the Free limit on external subrequests. The
// budget here is a guard against queries growing per row, not D1's limit. Made-up companies only; nothing goes to the net.
// Run: node --test tests/sec-d.test.mjs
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

const LIMIT = 50;   // a budget guard, not D1's limit (1 000 per invocation): see the top of the file
let queries = 0;
const count = () => { if (++queries > LIMIT) throw new Error('Too many API requests by single Worker invocation'); };
const db = new DatabaseSync(':memory:');
function stmt(sql, args = []) {
  return {
    bind: (...a) => stmt(sql, a),
    all: async () => { count(); return { results: db.prepare(sql).all(...args) }; },
    first: async col => { count(); const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => { count(); const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => { count(); db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };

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
const keysOf = kind => db.prepare('SELECT key FROM suppress WHERE kind = ? ORDER BY key').all(kind).map(r => r.key);

// D1: Gmail ignores dots and upper case in the name and treats googlemail.com as gmail.com, so "salong.prick@gmail.com"
// and "SalongPrick@googlemail.com" are one mailbox. The paste matched a "nej" to its lead only by the exact address
// (+tag dropped), so a nej written another way gave no key and the company stayed mailable.
test('Spärrlista: a Gmail nej written with other dots or googlemail.com still keeps the lead\'s org.nr', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  db.prepare("INSERT INTO leads (source, source_id, name, norm_name, city, org_nr, email) VALUES ('scb', '5591200001', 'Salong Prick AB', 'salong prick', 'Gävle', '5591200001', 'salongprick@gmail.com')").run();
  db.prepare("INSERT INTO leads (source, source_id, name, norm_name, city, org_nr, email) VALUES ('scb', '5591200002', 'Klipp Två AB', 'klipp tva', 'Gävle', '5591200002', 'klipp.tva@gmail.com')").run();
  // Control: Outlook keeps dots, so another Outlook name is another mailbox and holds nobody.
  db.prepare("INSERT INTO leads (source, source_id, name, norm_name, city, org_nr, email) VALUES ('scb', '5591200003', 'Annan Salong AB', 'annan salong', 'Gävle', '5591200003', 'annan.salong@outlook.com')").run();
  const r = await admin('suppress/add', { rows: [
    { email: 'Salong.Prick@gmail.com', reason: 'nej tack' },
    { email: 'klipptva+svar@googlemail.com', reason: 'nej tack' },
    { email: 'annansalong@outlook.com', reason: 'nej tack' },
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(keysOf('org'), ['5591200001', '5591200002'], 'both Gmail firms held by org.nr, the Outlook control not');
});

// D2: a website on a link page, booking site or directory names the company in its path, not its host. Since
// EW-SUPPRESS-RED a lead's website host is a key, so one "nej tack" from a salon whose Google website is
// linktr.ee/<name> kept linktr.ee: every later import with a linktr.ee website was dropped and their demos hidden.
const SHARED_PATH_HOSTS = ['https://linktr.ee/salonga', 'https://www.bokamera.se/salonga', 'https://beacons.ai/salonga', 'https://bio.link/salonga',
  'https://lnk.bio/salonga', 'https://taplink.cc/salonga', 'https://www.vagaro.com/salonga', 'https://calendly.com/salonga', 'https://wa.me/46701234567',
  'https://m.me/salonga', 'https://www.yelp.com/biz/salonga', 'https://www.tripadvisor.se/x-salonga', 'https://www.gulasidorna.se/salonga',
  'https://www.proff.se/foretag/salonga', 'https://www.mittanbud.se/salonga', 'https://www.offerta.se/salonga', 'https://www.blocket.se/salonga'];
test('a website on a link page, booking site or directory is never a do-not-contact key', () => {
  for (const w of SHARED_PATH_HOSTS) assert.deepEqual(SUP.suppressKeys({ website: w }), [], w);
  // The company's own site, and its own subdomain on a site builder, still are.
  assert.deepEqual(SUP.suppressKeys({ website: 'https://www.salonga.se/boka' }), [{ kind: 'domain', key: 'salonga.se' }]);
  assert.deepEqual(SUP.suppressKeys({ website: 'https://salonga.wixsite.com/hem' }), [{ kind: 'domain', key: 'salonga.wixsite.com' }]);
});
test('Nej tack on a salon with a linktr.ee website does not drop every other linktr.ee salon from the import', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  const a = Number(db.prepare("INSERT INTO leads (source, source_id, name, norm_name, city, kind, website) VALUES ('osm', 'n1', 'Salong A', 'salong a', 'Gävle', 'salon', 'https://linktr.ee/salonga')").run().lastInsertRowid);
  const no = await admin('leads/' + a, { do_not_call: true, outcome: 'not_interested' });
  assert.equal(no.status, 200, JSON.stringify(no.body));
  assert.deepEqual(keysOf('domain'), [], 'no key for linktr.ee');
  const imp = await admin('import', { area: 'Gävle', leads: [{ source_id: 'n2', name: 'Salong B', website: 'https://linktr.ee/salongb' }] });
  assert.equal(imp.status, 200, JSON.stringify(imp.body));
  assert.equal(imp.body.suppressed || 0, 0, 'Salong B is another company');
  assert.equal(imp.body.added, 1);
});

// D3: since EW-SUPPRESS-RED each pasted address also keeps the keys of the leads with that mailbox, so one row can give
// up to 6 statements and the same key is written once per row that names it. EW-SEC-c measured the 5 000-row maximum at
// 30 batches; now a big paste ran past the 50-query budget, answered 500 after writing part of the list, and the admin then
// marked no company "kontakta inte". Keys are now written once each, and a paste too big for one call is refused before
// anything is written.
test('Spärrlista: a big paste is written whole or not at all, never half', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  const ins = db.prepare("INSERT INTO leads (source, source_id, name, norm_name, city, org_nr, email, website) VALUES ('scb', ?, ?, ?, 'Gävle', ?, ?, ?)");
  db.exec('BEGIN');
  for (let i = 0; i < 5000; i++) { const org = String(5592000000 + i); ins.run(org, 'Firma ' + i, 'firma ' + i, org, `info@f${i}.se`, `https://w${i}.se`); }
  db.exec('COMMIT');
  const rows = Array.from({ length: 5000 }, (_, i) => ({ orgnr: String(5593000000 + i), email: `info@f${i}.se`, domain: `d${i}.se`, reason: 'nej tack' }));
  const r = await admin('suppress/add', { rows });
  assert.notEqual(r.status, 500, 'no server error half-way: ' + JSON.stringify(r.body));
  const n = db.prepare('SELECT count(*) n FROM suppress').get().n;
  if (r.status === 200) assert.equal(n, 25000, 'every key written');
  else { assert.equal(r.status, 413, JSON.stringify(r.body)); assert.equal(n, 0, 'nothing written when refused'); assert.match(r.body.error, /rader/); }
  // What the refusal promises: 3 000 such rows at a time are written whole.
  const part = await admin('suppress/add', { rows: rows.slice(0, 3000) });
  assert.equal(part.status, 200, JSON.stringify(part.body));
  assert.equal(db.prepare('SELECT count(*) n FROM suppress').get().n, 15000, '3 000 rows x (org.nr, two domains, the lead\'s org.nr and website)');
});
test('Spärrlista: the same key in many rows is written once, the strongest reason wins', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  const rows = Array.from({ length: 4000 }, () => ({ domain: 'samma.se', reason: 'nej tack' }));
  rows.push({ domain: 'samma.se', reason: 'klagomal', note: 'radering' });
  // An opt-out row for the same key AFTER the erasure (EW-SEC-d-b): "last row wins" must not weaken the erasure.
  rows.push({ domain: 'samma.se', reason: 'nej tack' });
  rows.push({ orgnr: '5591009999', reason: 'nej tack' }, { orgnr: '5591009999', reason: 'nej tack' });
  const r = await admin('suppress/add', { rows });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.keys, 2, 'two distinct keys');
  assert.equal(r.body.skipped, 0);
  assert.equal(db.prepare("SELECT reason FROM suppress WHERE key = 'samma.se'").get().reason, 'erasure');
  assert.ok(queries < 10, `few queries for duplicate rows (was one statement per row): ${queries}`);
});

// EW-SEC-d-b: the cap is exactly 40 batches of 500 = 20 000 keys. 20 000 is written whole, one key more is refused before
// anything is written (a cap of 49 batches would let 20 001 through and still pass the test above).
test('Spärrlista: the batch cap is exactly 20 000 keys', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  const ins = db.prepare("INSERT INTO leads (source, source_id, name, norm_name, city, org_nr, email, website) VALUES ('scb', ?, ?, ?, 'Gävle', ?, ?, ?)");
  db.exec('BEGIN');
  for (let i = 0; i < 4000; i++) { const org = String(5594000000 + i); ins.run(org, 'Firma ' + i, 'firma ' + i, org, `info@g${i}.se`, `https://v${i}.se`); }
  db.exec('COMMIT');
  // 5 keys a row: the pasted org.nr, the address's domain, the pasted domain, the lead's org.nr and its website.
  const rows = Array.from({ length: 4000 }, (_, i) => ({ orgnr: String(5595000000 + i), email: `info@g${i}.se`, domain: `e${i}.se`, reason: 'nej tack' }));
  const over = await admin('suppress/add', { rows: [...rows, { domain: 'en-till.se', reason: 'nej tack' }] });
  assert.equal(over.status, 413, '20 001 keys: ' + JSON.stringify(over.body));
  assert.equal(db.prepare('SELECT count(*) n FROM suppress').get().n, 0, 'nothing written when refused');
  const at = await admin('suppress/add', { rows });
  assert.equal(at.status, 200, '20 000 keys: ' + JSON.stringify(at.body));
  assert.equal(db.prepare('SELECT count(*) n FROM suppress').get().n, 20000);
});
