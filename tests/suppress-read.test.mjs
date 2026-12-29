// EW-SUPPRESS-READ (2026-12-25): a demo view reads only the rows it needs. Before, every shown demo (and its /fakta call)
// read the whole suppress table twice over (getSuppress, plus the IN lists of DEMO_REFUSED) and the whole leads table
// (DEMO_REFUSED's SELECT id FROM leads), and each row counts against D1 Free's rows read per day. Measured on Miniflare's
// D1 with 10 000 leads and 5 000 suppress rows: 25 004 rows read per shown demo before, 11 after.
// Here: SQLite as D1 (node:sqlite), made-up companies, no network.
//   1. rows read per view: suppress rows handed to the Worker, and lead rows the demo query looks at (counted through
//      lower(), which DEMO_REFUSED runs once per lead it looks at), before vs after;
//   2. the same blocked / not blocked answer as before for every kind of suppress row and near misses: suppressedOne
//      against suppressedBy over the whole table, and every demo page against the old query + the old whole-table check.
// Run: node --test tests/suppress-read.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { test } from 'node:test';

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const worker = (await import('../src/worker.js')).default;
const SUP = await import('../src/suppress.js');
console.error = () => {};

const db = new DatabaseSync(':memory:');
// SQLite's own lower() (ASCII letters only, as without ICU), counted: DEMO_REFUSED calls it once for each lead it reads.
let lowerCalls = 0;
db.function('lower', v => { lowerCalls++; return v == null ? null : typeof v === 'string' ? v.replace(/[A-Z]+/g, m => m.toLowerCase()) : String(v); });
// Counts what reaches the Worker from the suppress table, and the most values bound to one statement (D1 allows 100).
let suppressRows = 0, maxArgs = 0;
const readsSuppress = sql => /^\s*SELECT\b[^()]*\bFROM suppress\b/i.test(sql);
function stmt(sql, args = []) {
  const seen = rows => { if (readsSuppress(sql)) suppressRows += rows; };
  return {
    bind: (...a) => { maxArgs = Math.max(maxArgs, a.length); return stmt(sql, a); },
    all: async () => { const r = db.prepare(sql).all(...args); seen(r.length); return { results: r }; },
    first: async col => { const r = db.prepare(sql).get(...args); seen(r == null ? 0 : 1); return r == null ? null : col ? r[col] : r; },
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    raw: async () => db.prepare(sql).all(...args).map(Object.values),
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };

const SITE = 'https://enkelwebben.se';
const template = p => { try { return /^\/mall[\w-]*$/.test(p) ? new Response(readFileSync(new URL('..' + p + '.html', import.meta.url), 'utf8')) : null; } catch { return null; } };
// A stub Google on 127.0.0.1 (as tests/demo-facts.test.mjs): /fakta answers 200 with hours when the demo may be shown.
let googleCalls = 0;
const srv = createServer((req, res) => { googleCalls++; res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ regularOpeningHours: { weekdayDescriptions: ['måndag: 09:00 – 18:00', 'tisdag: 09:00 – 18:00', 'onsdag: 09:00 – 18:00', 'torsdag: 09:00 – 18:00', 'fredag: 09:00 – 18:00', 'lördag: 10:00 – 14:00', 'söndag: Stängt'] }, rating: 4.5, userRatingCount: 12 })); });
await new Promise(r => srv.listen(0, '127.0.0.1', r));
srv.unref();
const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', GOOGLE_MAPS_KEY: 'g-test', GOOGLE_API_BASE: `http://127.0.0.1:${srv.address().port}`,
  ASSETS: { fetch: async req => template(new URL(req.url).pathname) || new Response('nf', { status: 404 }) } };
const call = req => worker.fetch(req, env, { waitUntil() {} });
await call(new Request(SITE + '/admin'));   // schema
const login = await call(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }) }));
const cookie = login.headers.get('set-cookie').split(';')[0];
const admin = async path => {
  const r = await call(new Request(SITE + '/api/admin/' + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-ew': '1' }, body: '{}' }));
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const reset = () => db.exec('DELETE FROM demos; DELETE FROM leads; DELETE FROM suppress');
const lead = (id, f = {}) => db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city, kind, org_nr, email, website, place_id, do_not_call)
  VALUES (?, 'scb', ?, ?, ?, 'Gävle', 'salon', ?, ?, ?, ?, ?)`).run(id, 's' + id, f.name || `Salong ${id} AB`, `salong ${id}`, f.org_nr ?? null, f.email ?? null,
  f.website ?? null, f.place_id ?? 'ChIJtest_place_' + (10000 + id), f.do_not_call ?? 0);
const supp = (kind, key) => db.prepare("INSERT OR IGNORE INTO suppress (kind, key, reason) VALUES (?, ?, 'optout')").run(kind, key);
const demo = (slug, leadId) => db.prepare('INSERT INTO demos (slug, lead_id, name, city) VALUES (?, ?, ?, ?)').run(slug, leadId, 'Salong ' + slug, 'Gävle');
const view = async path => {
  suppressRows = 0; lowerCalls = 0;
  const r = await call(new Request(SITE + path)); await r.arrayBuffer();
  return { status: r.status, suppressRows, lowerCalls };
};

// 1. Rows read per view. 300 leads (every 10th said nej tack) and 400 suppress rows that are not this company's.
test('a shown demo, its /fakta and the admin demo button read only their own lead and suppress rows', async () => {
  reset();
  for (let i = 1; i <= 300; i++) lead(i, { org_nr: String(5560000000 + i), email: `info@salong${i}.se`, website: `https://salong${i}.se`, do_not_call: i % 10 === 0 ? 1 : 0 });
  for (let i = 1; i <= 400; i++) supp(i % 2 ? 'org' : 'domain', i % 2 ? String(5590000000 + i) : `nej${i}.se`);
  demo('salong-1-ab', 1);
  demo('salong-10-ab', 10);
  const shown = await view('/demo/salong-1-ab');
  assert.equal(shown.status, 200);
  assert.equal(shown.suppressRows, 0, `suppress rows read by one shown demo (was the whole table, 400): ${shown.suppressRows}`);
  assert.ok(shown.lowerCalls <= 1, `leads the demo query looked at (was every lead, 300): ${shown.lowerCalls}`);
  db.exec('DELETE FROM google_usage');
  const facts = await view('/demo/salong-1-ab/fakta');
  assert.equal(facts.status, 200);
  assert.equal(facts.suppressRows, 0, `suppress rows read by /fakta: ${facts.suppressRows}`);
  assert.ok(facts.lowerCalls <= 1, `leads the /fakta query looked at: ${facts.lowerCalls}`);
  const refused = await view('/demo/salong-10-ab');
  assert.equal(refused.status, 404);
  assert.ok(refused.lowerCalls <= 1, `leads looked at for a refused demo: ${refused.lowerCalls}`);
  // The demo button (ensureDemo, also the 5-minute send's path): only this company's rows.
  suppressRows = 0;
  const made = await admin('leads/2/demo');
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(suppressRows, 0, `suppress rows read by the demo button: ${suppressRows}`);
  // A company that is on the list reads its own row and is still refused.
  supp('domain', 'salong3.se');
  suppressRows = 0;
  assert.equal((await admin('leads/3/demo')).status, 409);
  assert.equal(suppressRows, 1, 'exactly the one row that holds it');
});

// 2a. The same answer as the whole table, for every kind of row and near misses (unit: suppressedOne vs suppressedBy).
const DEEP = Array(100).fill('a').join('.') + '.deep.example.se';   // 215 characters, 103 names to try: asked in two parts
const LONG = 'b'.repeat(250) + '.firma.se';                          // over 253: never walked, as the matcher does
const ORGS = [undefined, null, '', '559123-4567', '5591234567', 'SE559123456701', '16559123-4567', ' 559123 4567 ', '5591234568', '8001011234',
  '800101-1234', 5591234567, '556987-6543', 'SE556987654301', '5569876543x', '1655698765'];
const MAILS = [undefined, null, '', 'info@firma.se', 'INFO@FIRMA.SE', ' x@Mail.Firma.SE ', 'x@notfirma.se', 'x@firma.se.evil.com', 'x@firma.see',
  'a@frisör.se', 'a@xn--frisr-mua.se', 'p@gmail.com', 'p.q@googlemail.com', 'a@shop_x.firma2.se', 'a@b@firma.se', 'firma.se', 'x@salongx.wixsite.com',
  'x@other.wixsite.com', 'x@' + DEEP, 'x@' + LONG, 'x@mail.bolaget.se', 'x@bolaget.se', 'x@sub.mail.bolaget.se', 'x@firma.se.', 'x@facebook.com',
  'x@5591234567', 'x@se', 'x@com'];
const SITES = [undefined, null, '', ' ', 'https://www.FIRMA.se/om', 'firma.se', 'http://salongx.wixsite.com/x', 'https://www.facebook.com/firma',
  'https://notfirma.se', 'https://frisör.se', 'https://shop.firma.se:8080/x', 'https://' + DEEP, 'https://' + LONG, 'gmail.com', 'https://bolaget.se',
  'https://mail.bolaget.se/', 'www.other.wixsite.com'];
const TABLES = {
  // Rows as the paste, Nej tack and Radera write them, plus a platform key and a free-mail key (older rows).
  usual: [['org', '5591234567'], ['org', '5569876543'], ['org', '8001011234'], ['domain', 'firma.se'], ['domain', 'xn--frisr-mua.se'],
    ['domain', 'salongx.wixsite.com'], ['domain', 'wixsite.com'], ['domain', 'gmail.com'], ['domain', 'facebook.com'], ['domain', 'mail.bolaget.se'],
    ['domain', 'deep.example.se'], ['domain', 'firma2.se'], ['domain', 'nej1.se'], ['org', '5560000001']],
  // Odd rows a hand edit could leave: top-level names, a number as a domain, a name as an org.nr, upper case, spaces, empty.
  odd: [['domain', 'se'], ['domain', 'com'], ['domain', '5591234567'], ['org', 'firma.se'], ['domain', 'FIRMA.SE'], ['domain', ' firma.se'],
    ['domain', ''], ['org', ''], ['org', '559123-4567'], ['domain', 'a.' + DEEP.slice(2)], ['domain', LONG]],
  empty: [],
};
function* companies() {
  for (const o of ORGS) for (const e of MAILS) for (const w of SITES) yield { org_nr: o, email: e, website: w };
  // The other field names the matcher reads (SCB rows, optout.csv rows).
  for (const o of ORGS) for (const e of MAILS) { yield { orgNr: o, epost: e }; yield { orgnr: o, email: e, website: 'https://firma.se' }; }
  yield null; yield {};
}
for (const [name, rows] of Object.entries(TABLES)) {
  test(`suppressedOne gives the whole table's answer for every company (${name} table)`, async () => {
    reset();
    for (const [k, v] of rows) supp(k, v);
    const all = db.prepare('SELECT kind, key, reason, added FROM suppress ORDER BY added DESC, kind, key').all();
    let n = 0, held = 0;
    maxArgs = 0;
    for (const c of companies()) {
      const want = SUP.suppressedBy(c, all), got = await SUP.suppressedOne(D1, c);
      assert.equal(got, want, `company ${JSON.stringify(c)}`);
      n++; if (want) held++;
    }
    assert.ok(n > 7000, `companies checked: ${n}`);
    if (rows.length) assert.ok(held > 500 && held < n, `held ${held} of ${n}: both answers are covered`);
    assert.ok(maxArgs <= 100, `most values bound to one statement: ${maxArgs} (D1 allows 100)`);
  });
}
test('the keys one company can be held by: its org.nr and each name its hosts are tried under', () => {
  assert.deepEqual(SUP.matchKeys({ org_nr: 'SE559123456701', email: 'Info@Mail.Firma.se', website: 'https://www.salong.se/x' }).sort(),
    ['5591234567', 'firma.se', 'mail.firma.se', 'salong.se', 'se'].sort());
  assert.deepEqual(SUP.matchKeys({ org_nr: '800101-1234' }), [], 'a personnummer-shaped number is never an org key');
  assert.deepEqual(SUP.matchKeys({ email: 'x@' + LONG }), [], 'a host over 253 characters is never walked');
  assert.equal(SUP.matchKeys({ email: 'x@' + DEEP }).length, 103);
  assert.deepEqual(SUP.matchKeys(null), []);
});

// 2b. Every demo page answers as before: the old query (2a6e2b2, copied) and the old whole-table check.
const OLD_REFUSED = `lead_id IN (SELECT id FROM leads WHERE coalesce(do_not_call, 0) <> 0
  OR org_nr IN (SELECT key FROM suppress WHERE kind = 'org')
  OR lower(substr(email, instr(email, '@') + 1)) IN (SELECT key FROM suppress WHERE kind = 'domain'))`;
const OLD_ROW = `SELECT d.slug, d.name, d.city, l.street, l.postcode, l.phone, l.phone_display, l.website, l.kind, l.org_nr, l.email, l.source FROM demos d LEFT JOIN leads l ON l.id = d.lead_id WHERE d.slug = ? AND d.created >= datetime('now', '-30 days') AND NOT ${OLD_REFUSED}`;
const OLD_FACTS = `SELECT l.place_id, l.org_nr, l.email, l.website FROM demos d JOIN leads l ON l.id = d.lead_id WHERE d.slug = ? AND d.created >= datetime('now', '-30 days') AND NOT ${OLD_REFUSED}`;
const oldAnswer = (sql, slug) => {
  const row = db.prepare(sql).get(slug);
  return !!row && !SUP.suppressedBy(row, db.prepare('SELECT kind, key, reason, added FROM suppress').all());
};
test('every demo page and /fakta answer as before, with and without refused leads (incl. demos with no lead)', async () => {
  for (const refusedLead of [false, true]) {
    for (const [name, rows] of Object.entries(TABLES)) {
      reset();
      for (const [k, v] of rows) supp(k, v);
      const cases = [];
      let id = 0;
      const dnc = [0, 1, 2, '', ' ', '0', '0x0', null];
      for (const o of ORGS.slice(0, 13)) for (const e of MAILS.slice(0, 24)) {
        id++;
        lead(id, { org_nr: o == null ? null : String(o), email: e ?? null, website: SITES[id % SITES.length] ?? null, do_not_call: 0 });
        cases.push(['d' + id, id]);
      }
      for (const v of dnc) { id++; lead(id, { email: 'ok@vanlig.se', do_not_call: v }); cases.push(['d' + id, id]); }
      if (!refusedLead) db.exec('UPDATE leads SET do_not_call = 0');
      else lead(++id, { do_not_call: 1 });
      cases.push(['ingen-lead', null], ['borttagen-lead', 99999]);
      for (const [slug, lid] of cases) demo(slug, lid);
      // Does any lead meet the old SQL test? (A demo with no lead_id hangs on this.)
      const anyRefused = !!db.prepare(`SELECT 1 FROM leads WHERE coalesce(do_not_call, 0) <> 0 OR org_nr IN (SELECT key FROM suppress WHERE kind = 'org')
        OR lower(substr(email, instr(email, '@') + 1)) IN (SELECT key FROM suppress WHERE kind = 'domain') LIMIT 1`).get();
      let shown = 0, facts = 0;
      for (const [slug] of cases) {
        const page = (await view('/demo/' + slug)).status === 200;
        assert.equal(page, oldAnswer(OLD_ROW, slug), `${name} table, refused lead ${refusedLead}: /demo/${slug}`);
        if (page) shown++;
        db.exec('DELETE FROM google_usage');   // the demo quota (8 a day) is not what is tested here
        const f = (await view('/demo/' + slug + '/fakta')).status;
        assert.equal(f === 200, oldAnswer(OLD_FACTS, slug), `${name} table, refused lead ${refusedLead}: /demo/${slug}/fakta answered ${f}`);
        if (f === 200) facts++;
      }
      assert.ok(facts > 0, `${name}: /fakta answered for ${facts} demos`);
      assert.ok(shown > 0 && (shown < cases.length || (name === 'empty' && !refusedLead)), `${name}: ${shown} of ${cases.length} shown (both answers covered)`);
      if (name !== 'empty') assert.equal(oldAnswer(OLD_ROW, 'ingen-lead'), !anyRefused);
    }
  }
});
