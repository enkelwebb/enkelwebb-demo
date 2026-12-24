// A nej tack leaves only the block list (EW-NEJ-MINIMAL, 2026-12-23). /integritet "Säga nej" says that after a nej tack only
// org.nr, e-mail address, company domain and date are kept. The address lives in the vault's optout.csv, org.nr and domain in
// the `suppress` table; the lead row (name, phone, kommun, address, mail log, demo) goes the night after the mark is a day old,
// when every key it gives is on the list. Re-imports by org.nr or by domain stay blocked, the admin's list and undo work,
// an erasure is never weakened, an order or a row the list can't hold is kept. SQLite as D1, fake SCB, nothing goes to the net.
// Run: node tests/nej-minimal.test.mjs   (against another tree: EW_SRC=<dir with src/> node tests/nej-minimal.test.mjs)
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const SRC = process.env.EW_SRC ? pathToFileURL(process.env.EW_SRC.replace(/[\\/]?$/, '/')).href : new URL('../', import.meta.url).href;
const worker = (await import(SRC + 'src/worker.js')).default;
console.error = () => {};

function makeEnv() {
  const db = new DatabaseSync(':memory:');
  function stmt(sql, args = []) {
    return {
      bind: (...a) => stmt(sql, a),
      all: async () => ({ results: db.prepare(sql).all(...args) }),
      first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
      run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
      exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
    };
  }
  const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', STATS_TOKEN: TOKEN, OUTREACH_MODE: 'trial', SCB_API_KEY: 'k', SCB_API_BASE: 'https://scb.test/v1',
    ASSETS: { fetch: async req => { const p = new URL(req.url).pathname; try { return /^\/mall[\w-]*$/.test(p) ? new Response(readFileSync(new URL('..' + p + '.html', import.meta.url), 'utf8')) : new Response('nf', { status: 404 }); } catch { return new Response('nf', { status: 404 }); } } } };
  return { db, env };
}
const SITE = 'https://enkelwebben.se', TOKEN = 'atlas-stats-token-0123456789';

// Fake SCB: code tables, one page of hair salons, and the fresh block check (no blocks). Fake DNS: every domain has mail.
const co = (org, namn, epost) => ({ orgNr: org, namn, jurform: '49', kommunSate: '2181', anstKl: '1', reklamSparrTyp: 1, epostSparrTyp: 1, telefonSparrTyp: 1,
  slutDat: null, aeAnt: 1, tel: null, epost, postAdress: { gatuAdress: 'Storgatan 1', postNr: '81130', postOrt: 'SANDVIKEN' },
  naringsgrenar: [{ rangordning: 1, naringsgren: '96210', andelProcent: 100 }] });
const A = co('559100-1001', 'Alfa Hår AB', 'info@alfa.se');
const B = co('559100-1002', 'Beta Frisör AB', 'info@beta.se');
const C = co('559100-1003', 'Beta Barber HB', 'kontakt@beta.se');        // another company at B's domain
const D = co('559100-1004', 'Delta Salong AB', 'deltasalong@gmail.com');  // free mailbox
const E = co('559100-1005', 'Epsilon Klipp AB', 'info@epsilon.se');
const F = co('559100-1006', 'Fi Frisyr AB', 'info@fi-frisyr.se');         // opted out before it was ever imported
let PAGE = [A, B, C, D, E];
globalThis.fetch = async url => {
  const u = new URL(url);
  if (u.host === 'cloudflare-dns.com') { const name = u.searchParams.get('name'); return Response.json({ Status: 0, Answer: [{ name, type: 15, data: '10 mx.' + name + '.' }] }); }
  if (u.host !== 'scb.test') throw new Error('unexpected fetch ' + url);
  if (u.pathname.endsWith('/jurformkoder')) return Response.json([{ kod: '10', klartext: 'Fysiska personer' }, { kod: '31', klartext: 'Handelsbolag, kommanditbolag' }, { kod: '49', klartext: 'Övriga aktiebolag' }]);
  if (u.pathname.endsWith('/anstklkoder')) return Response.json([{ kod: 0, klartext: '0 anställda' }, { kod: 1, klartext: '1-4 anställda' }]);
  if (/naringsgren\/\d+\/full/.test(u.pathname)) return Response.json({ jes: PAGE, pagination: { hasMore: false, nextCursorId: null } });
  if (u.pathname.includes('/juridiskaenheter/')) return Response.json({ reklamSparrTyp: 1, epostSparrTyp: 1 });
  return Response.json([{ reklamSparrTyp: 1, epostSparrTyp: 1 }]);
};

// The Worker makes its schema once per process (schemaReady), so later databases get the first one's tables and rows.
let first = null;
async function start() {
  const { db, env } = makeEnv();
  if (!first) { await worker.fetch(new Request(SITE + '/admin'), env, {}); first = db; }   // schema
  else {
    const objs = first.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type = 'index'").all();
    for (const o of objs) db.exec(o.sql);
    for (const o of objs.filter(x => x.type === 'table')) {
      const rows = first.prepare(`SELECT * FROM "${o.name}"`).all();
      for (const r of rows) { const k = Object.keys(r); db.prepare(`INSERT INTO "${o.name}" (${k.map(x => `"${x}"`).join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map(x => r[x])); }
    }
    db.exec('DELETE FROM leads; DELETE FROM demos; DELETE FROM mail_log; DELETE FROM login_fail;' + (objs.some(o => o.name === 'suppress') ? ' DELETE FROM suppress;' : ''));
  }
  const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }) }), env, {});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const admin = async (path, body) => {
    const r = await worker.fetch(new Request(SITE + '/api/admin/' + path, body === undefined ? { headers: { cookie } }
      : { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-ew': '1' }, body: JSON.stringify(body) }), env, {});
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const picks = async n => (await (await worker.fetch(new Request(SITE + '/api/stats/handsend?n=' + n, { headers: { authorization: 'Bearer ' + TOKEN } }), env, {})).json());
  const refill = () => admin('scb/page', { sni: '96210', kommun: '2181' });
  const leads = () => db.prepare('SELECT id, org_nr, email FROM leads ORDER BY id').all();
  const idOf = org => db.prepare('SELECT id FROM leads WHERE org_nr = ?').get(org.replace(/\D/g, ''))?.id;
  const mailable = () => db.prepare("UPDATE leads SET web_status = 'none', web_checked_at = datetime('now') WHERE source = 'scb'").run();
  return { db, env, admin, picks, refill, leads, idOf, mailable };
}

const night = t => worker.scheduled({}, t.env, {});
const age = (t, ids) => t.db.prepare(`UPDATE leads SET created_at = datetime('now', '-2 days'), updated_at = datetime('now', '-2 days') WHERE id IN (${ids.join(',')})`).run();
// Every text value in every table but `suppress`, to look for what must be gone.
function everything(db) {
  const tabs = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'suppress'").all().map(r => r.name);
  return tabs.flatMap(n => db.prepare(`SELECT * FROM "${n}"`).all().flatMap(r => Object.values(r))).filter(v => typeof v === 'string').join('\n').toLowerCase();
}
const supRows = db => db.prepare('SELECT kind, key, reason FROM suppress ORDER BY kind, key').all().map(r => ({ ...r }));

test('nej tack: the lead row goes, only org.nr + domain + reason + date stay, re-imports stay blocked', async () => {
  const t = await start();
  PAGE = [A, B, C, D, E];
  assert.equal((await t.refill()).body.added, 5);
  t.mailable();
  t.db.prepare("UPDATE leads SET phone = '+46261234567', phone_display = '026-123 45 67', area = 'Sandviken', notes = 'ringde 12/12' WHERE org_nr = '5591001002'").run();
  const p = await t.picks(5);                                    // hand drafts + demo pages: mail_log has B's address
  assert.ok(p.picks.some(x => x.id === t.idOf(B.orgNr)), 'B got a draft and a demo first');
  assert.ok(everything(t.db).includes('info@beta.se'));

  const [idA, idB, idC, idD, idE] = [A, B, C, D, E].map(c => t.idOf(c.orgNr));
  await t.admin(`leads/${idB}`, { outcome: 'no_contact', do_not_call: true });          // Nej tack / Kontakta inte
  await t.admin(`leads/${idD}`, { outcome: 'no_contact', do_not_call: true });          // gmail company: org.nr only
  await t.admin(`leads/${idE}`, { outcome: 'not_interested' });                         // Inte intresserad
  await t.admin(`leads/${idC}`, { ordered: true }); await t.admin(`leads/${idC}`, { do_not_call: true });  // ordered: a contract, kept
  t.db.exec("INSERT OR IGNORE INTO meta (k, v) VALUES ('call_list_emptied', '2026-12-19')");   // as live: the one-time call-list cleanup has run
  // A manual lead with no org.nr and a free mailbox: the list can't hold it, so its row is the only block and stays.
  t.db.prepare("INSERT INTO leads (source, source_id, name, norm_name, email, city, do_not_call, outcome) VALUES ('manual', 'm1', 'Gamma Hår', 'gamma har', 'gammahar@gmail.com', 'Gävle', 1, 'no_contact')").run();
  const idG = t.db.prepare("SELECT id FROM leads WHERE source_id = 'm1'").get().id;
  const before = supRows(t.db);
  assert.deepEqual(before, [{ kind: 'domain', key: 'beta.se', reason: 'optout' }, { kind: 'domain', key: 'epsilon.se', reason: 'optout' },
    { kind: 'org', key: '5591001002', reason: 'optout' }, { kind: 'org', key: '5591001003', reason: 'optout' },
    { kind: 'org', key: '5591001004', reason: 'optout' }, { kind: 'org', key: '5591001005', reason: 'optout' }].filter(r => before.some(b => b.key === r.key)));

  // Same day: nothing deleted yet (a misclick can still be undone with the row intact).
  await night(t);
  assert.ok([idA, idB, idC, idD, idE, idG].every(id => t.db.prepare('SELECT 1 FROM leads WHERE id = ?').get(id)), 'all rows still there on the day of the mark');

  // A day later: B, D, E go with their mail log, queue and demo; A (no nej), C (ordered) and G (no key) stay.
  age(t, [idA, idB, idC, idD, idE, idG]);
  await night(t);
  const left = t.db.prepare('SELECT id FROM leads ORDER BY id').all().map(r => r.id);
  assert.deepEqual(left, [idA, idC, idG].sort((x, y) => x - y), 'only A, the ordered C and the keyless G are left');
  const all = everything(t.db);
  for (const gone of ['beta frisör', 'info@beta.se', '026-123 45 67', '46261234567', 'ringde 12/12', 'delta salong', 'deltasalong@gmail.com', 'epsilon klipp', 'info@epsilon.se'])
    assert.ok(!all.includes(gone), 'nothing of a nej tack company is left outside the list: ' + gone);
  assert.equal(t.db.prepare(`SELECT count(*) n FROM mail_log WHERE lead_id IN (${idB}, ${idD}, ${idE})`).get().n, 0);
  assert.equal(t.db.prepare(`SELECT count(*) n FROM demos WHERE lead_id IN (${idB}, ${idD}, ${idE})`).get().n, 0);
  assert.equal(t.db.prepare(`SELECT count(*) n FROM outreach_events WHERE lead_id IN (${idB}, ${idD}, ${idE})`).get().n, 0);
  // The list itself is untouched by the cleanup: same rows, same reasons, only the four columns.
  assert.deepEqual(supRows(t.db), before, 'the list is not changed by the cleanup');
  assert.deepEqual(Object.keys(t.db.prepare('SELECT * FROM suppress LIMIT 1').get()).sort(), ['added', 'key', 'kind', 'reason']);

  // Re-import: the same companies by org.nr (B, D, E), and a new org.nr at B's domain (domain only), stay out.
  const H = co('559100-1008', 'Beta Nya AB', 'boka@beta.se');
  PAGE = [A, B, C, D, E, H];
  const again = (await t.refill()).body;
  assert.equal(again.dropped.suppressed, 5, 'B, D, E by org.nr, H by domain only, and C (its own Kontakta inte; its ordered row stays)');
  assert.deepEqual(t.db.prepare("SELECT org_nr FROM leads WHERE source = 'scb' ORDER BY org_nr").all().map(r => r.org_nr), ['5591001001', '5591001003']);
  const man = await t.admin('leads', { name: 'Beta Hand', website: 'beta.se', city: 'Sandviken' });
  assert.equal(man.status, 409, 'manual add by the domain only is refused');
  const p2 = await t.picks(5);
  assert.ok(!p2.picks.some(x => /beta|delta|epsilon/i.test(x.name || '')), 'never picked again');

  // The admin still shows the block, and its undo still works: E's two keys removed -> the next refill brings E back.
  const shown = (await t.admin('suppress')).body.suppress.map(r => r.kind + ' ' + r.key);
  for (const k of ['org 5591001002', 'domain beta.se', 'org 5591001004', 'org 5591001005', 'domain epsilon.se']) assert.ok(shown.includes(k), 'admin shows ' + k);
  await t.admin('suppress/delete', { kind: 'org', key: '5591001005' });
  await t.admin('suppress/delete', { kind: 'domain', key: 'epsilon.se' });
  PAGE = [E];
  assert.equal((await t.refill()).body.added, 1, 'E back after undo');

  // An erasure is never weakened: B pasted as an erasure, then a later nej tack row and another night: still 'erasure'.
  await t.admin('suppress/add', { rows: [{ orgnr: '5591001002', email: 'info@beta.se', domain: 'beta.se', reason: 'klagomal', note: 'svar 2026-12-23 radering' }] });
  await t.admin('suppress/add', { rows: [{ orgnr: '5591001002', email: 'info@beta.se', domain: 'beta.se', reason: 'nej tack', note: 'svar' }] });
  await night(t);
  assert.deepEqual(t.db.prepare("SELECT DISTINCT reason FROM suppress WHERE key IN ('5591001002', 'beta.se')").all().map(r => r.reason), ['erasure']);
});

test('a lead is kept while one of its keys is not on the list', async () => {
  const t = await start();
  PAGE = [B];
  await t.refill();
  const idB = t.idOf(B.orgNr);
  await t.admin(`leads/${idB}`, { outcome: 'no_contact', do_not_call: true });
  await t.admin('suppress/delete', { kind: 'domain', key: 'beta.se' });   // Oliver took the domain back
  age(t, [idB]);
  await night(t);
  assert.ok(t.db.prepare('SELECT 1 FROM leads WHERE id = ?').get(idB), 'not deleted: the domain alone would no longer be blocked');
  await t.admin('suppress/delete', { kind: 'org', key: '5591001002' });
  await night(t);
  assert.ok(t.db.prepare('SELECT 1 FROM leads WHERE id = ?').get(idB), 'no key on the list: the row is the block and stays');
});

test('pure helper: nothing on the list, nothing deleted', async () => {
  const S = await import(SRC + 'src/suppress.js');
  assert.equal(typeof S.pruneOptedOut, 'function');
  assert.equal(await S.pruneOptedOut({ prepare() { throw new Error('must not read'); } }, []), 0);
});

// EW-NEJ-MINIMAL-b (2026-12-24): the company's own website is a key too (EW-SUPPRESS-RED), so the row goes only when that key
// is on the list as well. Its own second record (the Google row without AB) does not make the site "shared"; a host another
// firm really uses gives no key, and then org.nr + e-mail domain are the whole block.
test('own website: the row goes only when the site key is held; the second record stays blocked by it', async () => {
  const S = await import(SRC + 'src/suppress.js');
  const t = await start();
  PAGE = [B];
  await t.refill();
  const idB = t.idOf(B.orgNr);
  t.db.prepare("UPDATE leads SET website = 'https://www.betafrisor.se/' WHERE id = ?").run(idB);
  // The same salon found again on Google: no org.nr, no e-mail, same site, name without "AB".
  t.db.prepare("INSERT INTO leads (source, source_id, name, norm_name, website, city) VALUES ('osm', 'g1', 'Beta Frisör', 'beta frisor', 'https://betafrisor.se', 'Sandviken')").run();
  const idG = t.db.prepare("SELECT id FROM leads WHERE source_id = 'g1'").get().id;
  await t.admin(`leads/${idB}`, { outcome: 'no_contact', do_not_call: true });
  const keys = supRows(t.db).map(r => r.kind + ' ' + r.key);
  assert.ok(keys.includes('domain betafrisor.se'), 'Nej tack kept the own site (its second record is the same firm): ' + keys);

  // Oliver took the site key back: org.nr + beta.se alone would let the Google row's salon come back by its site, so B stays.
  await t.admin('suppress/delete', { kind: 'domain', key: 'betafrisor.se' });
  age(t, [idB, idG]);
  await night(t);
  assert.ok(t.db.prepare('SELECT 1 FROM leads WHERE id = ?').get(idB), 'kept while its own site is off the list');

  // Site key back on the list: B goes, the second record stays (it said nothing) but is held by the site key.
  await t.admin('suppress/add', { rows: [{ orgnr: '', email: '', domain: 'betafrisor.se', reason: 'nej tack', note: 'svar' }] });
  assert.ok(supRows(t.db).some(r => r.key === 'betafrisor.se'));
  await night(t);
  assert.ok(!t.db.prepare('SELECT 1 FROM leads WHERE id = ?').get(idB), 'B deleted once every key is held');
  const g = t.db.prepare('SELECT org_nr, email, website FROM leads WHERE id = ?').get(idG);
  assert.ok(g, 'the second record is not deleted (no nej tack of its own)');
  assert.equal(S.suppressedBy(g, supRows(t.db)), 'site', 'and the list still holds it by the site');
  const man = await t.admin('leads', { name: 'Beta Ny', website: 'betafrisor.se', city: 'Sandviken' });
  assert.equal(man.status, 409, 'a new manual row by the website only is refused');
});

test('shared booking host: no site key is kept, org.nr + e-mail domain are the whole block, the row goes', async () => {
  const t = await start();
  PAGE = [A, B];
  await t.refill();
  const [idA, idB] = [A, B].map(c => t.idOf(c.orgNr));
  t.db.prepare("UPDATE leads SET website = 'https://bokasalong.example.se/beta' WHERE id = ?").run(idB);
  t.db.prepare("UPDATE leads SET website = 'https://bokasalong.example.se/alfa' WHERE id = ?").run(idA);
  await t.admin(`leads/${idB}`, { outcome: 'no_contact', do_not_call: true });
  const keys = supRows(t.db).map(r => r.kind + ' ' + r.key);
  assert.ok(!keys.includes('domain bokasalong.example.se'), 'a host Alfa also uses is not kept: ' + keys);
  assert.ok(keys.includes('org 5591001002') && keys.includes('domain beta.se'));
  age(t, [idA, idB]);
  await night(t);
  assert.ok(!t.db.prepare('SELECT 1 FROM leads WHERE id = ?').get(idB), 'B deleted: its keys are all held');
  assert.ok(t.db.prepare('SELECT 1 FROM leads WHERE id = ?').get(idA), 'Alfa (no nej tack) untouched');
});
