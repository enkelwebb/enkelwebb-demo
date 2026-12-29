// EW-SUPPRESS-COLDREV (2026-12-25): a cold second reader on EW-SUPPRESS-READ (0d915f8). Seeded random fuzz over stored-key
// forms and company forms the fixed lists in tests/suppress-read.test.mjs do not name: upper case, "www.", trailing dot,
// spaces, a whole address as a key, org.nr with a dash or as VAT, IDN against punycode, parent domains, platform and
// free-mail keys, NUL and lone surrogates, and the lead forms DEMO_REFUSED compares raw (do_not_call as text, upper-case
// e-mail domains, org.nr with a dash, deleted leads, NULL lead_id). For each: suppressedOne == suppressedBy over the whole
// table, and every demo page and /fakta == the old query (2a6e2b2) + the old whole-table check.
// Run: node --test tests/suppress-coldrev.test.mjs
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
const reset = () => db.exec('DELETE FROM demos; DELETE FROM leads; DELETE FROM suppress');
const view = async path => { suppressRows = 0; lowerCalls = 0; const r = await call(new Request(SITE + path)); await r.arrayBuffer(); return { status: r.status }; };
const supp = (kind, key) => db.prepare("INSERT OR IGNORE INTO suppress (kind, key, reason) VALUES (?, ?, 'optout')").run(kind, key);

// A small seeded generator (mulberry32), so a failure can be replayed.
let seed = Number(process.env.FUZZ_SEED || 0x5eed1225);
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = a => a[Math.floor(rnd() * a.length)];
const BASES = ['firma.se', 'salong-ab.se', 'frisör.se', 'xn--frisr-mua.se', 'mail.bolaget.se', 'bolaget.se', 'a.b.c.d.example.se', 'salongx.wixsite.com',
  'wixsite.com', 'gmail.com', 'facebook.com', 'tele.dk', 'post.tele.dk', 'klipp.nu', 'xn--klipp-dra.se', 'klippö.se', 'shop_x.firma.se', 'se', 'com'];
const ORG_TEN = ['5591234567', '5569876543', '8001011234', '5560000001', '9696123456', '2120000142'];
const orgForm = t => pick([t, t.slice(0, 6) + '-' + t.slice(6), 'SE' + t + '01', '16' + t, ' ' + t + ' ', t.slice(0, 6) + ' ' + t.slice(6), Number(t), t + 'x']);
const hostForm = h => pick([h, h.toUpperCase(), 'www.' + h, h + '.', 'WWW.' + h.toUpperCase() + '.', ' ' + h, h + ' ', 'sub.' + h, 'x.y.' + h]);
// Stored keys: the normal forms, and odd forms a hand edit or an older writer could have left.
const storedKey = () => {
  const r = rnd();
  if (r < 0.25) return ['org', pick([pick(ORG_TEN), orgForm(pick(ORG_TEN)) + '', '', 'firma.se'])];
  if (r < 0.75) return ['domain', pick(BASES)];
  return ['domain', pick([hostForm(pick(BASES)), 'info@' + pick(BASES), '@' + pick(BASES), pick(ORG_TEN), '', 'a\ud800.se', 'FIRMA.SE'])];
};
const company = () => ({
  org_nr: rnd() < 0.2 ? pick([undefined, null, '']) : orgForm(pick(ORG_TEN)),
  email: rnd() < 0.2 ? pick([undefined, null, '', 'nomail']) : pick(['info', 'X.Y', 'a+tag']) + '@' + hostForm(pick(BASES)),
  website: rnd() < 0.3 ? pick([undefined, null, '', ' ']) : pick(['', 'http://', 'https://', 'HTTPS://']) + hostForm(pick(BASES)) + pick(['', '/', '/om', ':8080/x', '?q=1', '#a']),
});
const altNames = c => pick([c, { orgNr: c.org_nr, epost: c.email }, { orgnr: c.org_nr, email: c.email, website: c.website }]);

test('fuzz: suppressedOne == suppressedBy over the whole table (40 random tables x 400 companies)', async () => {
  let n = 0, held = 0;
  maxArgs = 0;
  for (let t = 0; t < 40; t++) {
    reset();
    const rows = Array.from({ length: 1 + Math.floor(rnd() * 25) }, storedKey);
    for (const [k, v] of rows) supp(k, v);
    const all = db.prepare('SELECT kind, key, reason, added FROM suppress ORDER BY added DESC, kind, key').all();
    for (let i = 0; i < 400; i++) {
      const c = altNames(company());
      const want = SUP.suppressedBy(c, all), got = await SUP.suppressedOne(D1, c);
      assert.equal(got, want, `table ${JSON.stringify(rows)} company ${JSON.stringify(c)}`);
      n++; if (want) held++;
    }
  }
  assert.ok(held > n / 10 && held < n * 0.9, `held ${held} of ${n}: both answers covered`);
  assert.ok(maxArgs <= 100, `most values bound to one statement: ${maxArgs}`);
});

test('a company with the most keys a host can give stays under D1 100 bound values per statement and is still held', async () => {
  reset();
  const host = Array(126).fill('a').join('.') + '.firma.se';   // 260 > 253: never walked
  const host2 = Array(124).fill('a').join('.') + '.firma.se';  // 256 > 253 too
  const host3 = Array(122).fill('b').join('.') + '.firma.se';  // 252: 124 names to try
  assert.ok(host3.length <= 253 && host.length > 253 && host2.length > 253);
  supp('domain', 'firma.se');
  maxArgs = 0;
  const c = { org_nr: '5591234567', email: 'x@' + host3, website: 'https://' + Array(122).fill('c').join('.') + '.firma.se' };
  const keys = SUP.matchKeys(c);
  assert.ok(keys.length > 200, `keys asked: ${keys.length}`);
  assert.equal(await SUP.suppressedOne(D1, c), 'domain');
  assert.ok(maxArgs <= 100, `most values bound to one statement: ${maxArgs}`);
  // The parent key found only in the last part of the list.
  reset(); supp('domain', 'se');
  assert.equal(await SUP.suppressedOne(D1, c), SUP.suppressedBy(c, db.prepare('SELECT kind, key FROM suppress').all()));
});

const OLD_REFUSED = `lead_id IN (SELECT id FROM leads WHERE coalesce(do_not_call, 0) <> 0
  OR org_nr IN (SELECT key FROM suppress WHERE kind = 'org')
  OR lower(substr(email, instr(email, '@') + 1)) IN (SELECT key FROM suppress WHERE kind = 'domain'))`;
const OLD_ROW = `SELECT d.slug, d.name, d.city, l.street, l.postcode, l.phone, l.phone_display, l.website, l.kind, l.org_nr, l.email, l.source FROM demos d LEFT JOIN leads l ON l.id = d.lead_id WHERE d.slug = ? AND d.created >= datetime('now', '-30 days') AND NOT ${OLD_REFUSED}`;
const OLD_FACTS = `SELECT l.place_id, l.org_nr, l.email, l.website FROM demos d JOIN leads l ON l.id = d.lead_id WHERE d.slug = ? AND d.created >= datetime('now', '-30 days') AND NOT ${OLD_REFUSED}`;
const oldAnswer = (sql, slug) => {
  const row = db.prepare(sql).get(slug);
  return !!row && !SUP.suppressedBy(row, db.prepare('SELECT kind, key, reason, added FROM suppress').all());
};
test('fuzz: every demo page and /fakta answer as the old query + whole-table check (12 random tables x 60 demos)', async () => {
  let shown = 0, refused = 0;
  for (let t = 0; t < 12; t++) {
    reset();
    for (const [k, v] of Array.from({ length: 1 + Math.floor(rnd() * 20) }, storedKey)) supp(k, v);
    const slugs = [];
    for (let id = 1; id <= 60; id++) {
      const c = company();
      // The lead row as SQL stores it: org.nr as written (a number becomes TEXT), do_not_call in odd forms too.
      db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city, kind, org_nr, email, website, place_id, do_not_call)
        VALUES (?, 'scb', ?, ?, ?, 'Gävle', 'salon', ?, ?, ?, ?, ?)`).run(id, 's' + id, `Salong ${id} AB`, `salong ${id}`, c.org_nr == null ? null : String(c.org_nr),
        c.email ?? null, c.website ?? null, 'ChIJtest_place_' + (10000 + id), pick([0, 0, 0, 0, 1, '', ' ', '0', '0x0', null, 'ja']));
      const lid = rnd() < 0.08 ? null : rnd() < 0.08 ? 90000 + id : pick([id, id, id, String(id), id + 0.0]);
      db.prepare('INSERT INTO demos (slug, lead_id, name, city) VALUES (?, ?, ?, ?)').run('f' + id, lid, 'Salong ' + id, 'Gävle');
      slugs.push('f' + id);
    }
    for (const slug of slugs) {
      const page = (await view('/demo/' + slug)).status === 200;
      assert.equal(page, oldAnswer(OLD_ROW, slug), `/demo/${slug} lead ${JSON.stringify(db.prepare('SELECT l.org_nr, l.email, l.website, l.do_not_call, d.lead_id FROM demos d LEFT JOIN leads l ON l.id = d.lead_id WHERE d.slug = ?').get(slug))}`);
      page ? shown++ : refused++;
      db.exec('DELETE FROM google_usage');
      const f = (await view('/demo/' + slug + '/fakta')).status;
      assert.equal(f === 200, oldAnswer(OLD_FACTS, slug), `/demo/${slug}/fakta answered ${f}`);
    }
  }
  assert.ok(shown > 50 && refused > 50, `shown ${shown}, refused ${refused}: both answers covered`);
});

// The one divergence found: a stored key with a NUL in it ('firma.se\0'). node:sqlite reads it back cut at the NUL
// ('firma.se'), so the whole-table read held x@firma.se and the key lookup (exact equality) does not. No writer can store
// such a key: every INSERT goes through suppressKeys, and normDomain refuses a NUL (URL rejects it), orgKey keeps digits.
// D1 (workerd) may not cut at a NUL at all [unverified]. Pinned here so a writer that starts storing raw text is caught.
test('no suppress writer stores a key with a NUL or other control sign (the only form where the two reads differ)', () => {
  for (const v of ['firma.se\u0000', 'firma.se\u0000evil', '\u0000firma.se', 'fir\u0000ma.se', 'firma.se\u0001', 'info@firma.se\u0000'])
    for (const src of [{ email: v }, { domain: v }, { website: 'https://' + v }, { orgnr: v }, { org_nr: '5591234567\u0000' }])
      for (const k of SUP.suppressKeys(src)) assert.ok(!/[\u0000-\u001f]/.test(k.key), `${JSON.stringify(src)} -> ${JSON.stringify(k)}`);
});
