// Lasting do-not-contact list (EW-SUPPRESS, from EW-FIRST-WEEK-SIM gap 4): a company that said "nej tack" or asked to
// be erased never comes back through the SCB refill, and the picks never mail it or build a demo for it, also after
// its lead row was deleted or the lead table wiped. SQLite as D1, fake SCB and DNS, nothing goes to the net.
// Run: node tests/suppress.test.mjs
// Baseline dump (same scenario, empty list, any source tree): EW_SRC=<dir with src/> node tests/suppress.test.mjs --dump
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { listRows } from './lead-list.mjs';   // the admin's own decoder of GET leads (EW-LEADLIST-SLIM)

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const SRC = process.env.EW_SRC ? pathToFileURL(process.env.EW_SRC.replace(/[\\/]?$/, '/')).href : new URL('../', import.meta.url).href;
const DUMP = process.argv.includes('--dump');
const worker = (await import(SRC + 'src/worker.js')).default;
console.error = () => {};

function makeEnv() {
  const db = new DatabaseSync(':memory:');
  function stmt(sql, args = []) {
    return {
      bind: (...a) => stmt(sql, a),
      all: async () => ({ results: db.prepare(sql).all(...args) }),
      raw: async () => db.prepare(sql).all(...args).map(r => Object.values(r)),   // D1 .raw(): rows as arrays (EW-LEADLIST-SLIM)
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
const strip = p => ({ id: p.id, name: p.name, to: p.to, subject: p.subject, demo: p.demo_url });

// The empty-list scenario. Its output must be the same with and without this change (compare with --dump).
async function emptyScenario() {
  const t = await start();
  PAGE = [A, B, C, D, E];
  const imp = (await t.refill()).body;
  t.mailable();
  const p = await t.picks(3);
  return { t, out: { refill: imp, leads: t.leads(), picks: p.picks.map(strip), skipped: p.skipped, demos: t.db.prepare('SELECT slug, lead_id FROM demos ORDER BY slug').all() } };
}

if (DUMP) {
  const { out } = await emptyScenario();
  console.log(JSON.stringify(out));
} else {
  test('empty list: refill and picks unchanged', async () => {
    const { t, out } = await emptyScenario();
    assert.equal(out.refill.added, 5, 'all five imported');
    assert.equal(out.refill.dropped.suppressed, undefined, 'no suppressed counter when the list is empty (same response as before)');
    assert.equal(out.picks.length, 3);
    assert.equal(t.db.prepare('SELECT count(*) n FROM suppress').get().n, 0);
    // The frozen output of the same scenario on the release before this change (e2e9082, made with --dump).
    const base = JSON.parse(readFileSync(process.env.EW_BASELINE || new URL('./fixtures/suppress-empty-baseline.json', import.meta.url), 'utf8'));
    assert.deepEqual(JSON.parse(JSON.stringify(out)), base, 'the same as the release before EW-SUPPRESS');
  });

  test('opt-out and erasure: lasting, minimal, respected by refill and picks', async () => {
    const t = await start();
    PAGE = [A, B, C, D, E];
    assert.equal((await t.refill()).body.added, 5);
    t.mailable();

    // 1. B says "nej tack" (the button / Spärrlista mark): org.nr + company domain kept, reason optout.
    const idB = t.idOf(B.orgNr);
    assert.equal((await t.admin(`leads/${idB}`, { outcome: 'no_contact', do_not_call: true })).status, 200);
    let sup = t.db.prepare('SELECT kind, key, reason FROM suppress ORDER BY kind, key').all();
    assert.deepEqual(sup.map(r => ({ ...r })), [{ kind: 'domain', key: 'beta.se', reason: 'optout' }, { kind: 'org', key: '5591001002', reason: 'optout' }]);

    // 2. D (gmail) says nej tack too: only its org.nr, never gmail.com and never the address.
    const idD = t.idOf(D.orgNr);
    await t.admin(`leads/${idD}`, { outcome: 'no_contact', do_not_call: true });
    sup = t.db.prepare('SELECT kind, key, reason FROM suppress ORDER BY kind, key').all();
    assert.ok(sup.some(r => r.kind === 'org' && r.key === '5591001004'), 'org.nr of the gmail company kept');
    assert.ok(!sup.some(r => /gmail/.test(r.key)), 'a free mailbox domain is never kept');

    // 3. B is erased (Radera on an opted-out company): the row goes, the minimum stays, upgraded to 'erasure'.
    assert.equal((await t.admin(`leads/${idB}/delete`, {})).status, 200);
    assert.equal(t.idOf(B.orgNr), undefined, 'lead row deleted');
    assert.deepEqual(t.db.prepare("SELECT DISTINCT reason FROM suppress WHERE key IN ('5591001002', 'beta.se')").all().map(r => r.reason), ['erasure']);

    // 4. Deleting a lead that never opted out (a wrong row) keeps nothing.
    const idE = t.idOf(E.orgNr), before = t.db.prepare('SELECT count(*) n FROM suppress').get().n;
    await t.admin(`leads/${idE}/delete`, {});
    assert.equal(t.db.prepare('SELECT count(*) n FROM suppress').get().n, before, 'no key for a plain delete');

    // 5. Spärrlista paste: every row is kept, also F, which is not in the lead list yet; a bounce and a lone gmail
    //    address keep nothing; the sorter's erasure note becomes 'erasure'.
    const r = await t.admin('suppress/add', { rows: [
      { orgnr: '5591001006', email: 'info@fi-frisyr.se', domain: 'fi-frisyr.se', reason: 'klagomal', note: 'svar 2026-12-23 radering' },
      { orgnr: '', email: 'someone@gmail.com', domain: '', reason: 'nej tack', note: 'svar' },
      { orgnr: '', email: 'info@studs.se', domain: 'studs.se', reason: 'studs', note: 'svar' },
      { orgnr: '850101-1234', email: '', domain: '', reason: 'nej-tack', note: '' },   // personnummer-shaped: never kept
    ] });
    assert.equal(r.status, 200); assert.equal(r.body.keys, 2); assert.equal(r.body.skipped, 3);
    sup = t.db.prepare('SELECT kind, key, reason FROM suppress ORDER BY kind, key').all();
    assert.ok(sup.some(x => x.key === '5591001006' && x.reason === 'erasure') && sup.some(x => x.key === 'fi-frisyr.se'));
    assert.ok(!sup.some(x => /studs|gmail|8501011234/.test(x.key)), 'bounce, free mailbox and personnummer never kept');
    assert.ok(sup.every(x => !x.key.includes('@') && ['org', 'domain'].includes(x.kind) && ['optout', 'erasure'].includes(x.reason)), 'no addresses, only the two kinds and reasons');
    assert.deepEqual(Object.keys(t.db.prepare('SELECT * FROM suppress LIMIT 1').get()).sort(), ['added', 'key', 'kind', 'reason'], 'no other columns');

    // 6. The lead table is wiped and the refill runs again with F now in SCB: B (org), C (same company domain as the
    //    erased B: decided to block, legal row 4 blocks by domain), D (org) and F (pasted before import) stay out.
    t.db.exec('DELETE FROM leads; DELETE FROM demos; DELETE FROM mail_log;');
    PAGE = [A, B, C, D, E, F];
    const again = (await t.refill()).body;
    assert.equal(again.added, 2, 'only A and E come back'); assert.equal(again.dropped.suppressed, 4);
    assert.deepEqual(t.leads().map(l => l.org_nr).sort(), ['5591001001', '5591001005']);

    // 7. Picks: suppressed companies slipped in by another path (an old import) are never picked and get no demo.
    const ins = t.db.prepare("INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, web_checked_at, score, org_nr) VALUES ('scb', ?, ?, ?, ?, 'Sandviken', 'salon', 'none', datetime('now'), ?, ?)");
    ins.run('5591001002', 'Beta Frisör AB', 'beta frisor', 'info@beta.se', 999, '5591001002');      // B by org.nr
    ins.run('5591001009', 'Beta Nya AB', 'beta nya', 'boka@beta.se', 998, '5591001009');            // new org, erased domain
    ins.run('5591001004', 'Delta Salong AB', 'delta salong', 'deltasalong@gmail.com', 997, '5591001004'); // D by org.nr
    t.mailable();
    const p = await t.picks(5);
    const pickedOrgs = p.picks.map(x => t.db.prepare('SELECT org_nr FROM leads WHERE id = ?').get(x.id).org_nr).sort();
    assert.deepEqual(pickedOrgs, ['5591001001', '5591001005'], 'only A and E picked');
    const held = ['5591001002', '5591001009', '5591001004'].map(o => t.idOf(o));
    assert.ok(held.every(id => p.skipped.some(s => s.id === id && /nej tack sparat/.test(s.why))), 'skipped with the reason');
    assert.equal(t.db.prepare(`SELECT count(*) n FROM demos WHERE lead_id IN (${held.join(',')})`).get().n, 0, 'no demo built');

    // 8. An open hand draft (E) whose company opts out by paste before Oliver sends: dropped, no demo again.
    await t.admin('suppress/add', { rows: [{ orgnr: '5591001005', email: 'info@epsilon.se', domain: 'epsilon.se', reason: 'nej tack', note: 'svar' }] });
    const p2 = await t.picks(5);
    const idE2 = t.idOf(E.orgNr);
    assert.ok(!p2.picks.some(x => x.id === idE2) && p2.skipped.some(s => s.id === idE2), 'open draft dropped');
    assert.equal(t.db.prepare("SELECT mode FROM mail_log WHERE lead_id = ? AND kind = 'first' ORDER BY id DESC").get(idE2).mode, 'hand_dropped');

    // 9. The admin's own demo button and the admin list say no too.
    t.db.prepare('DELETE FROM demos').run();
    assert.equal((await t.admin(`leads/${t.idOf('5591001002')}/demo`, {})).status, 409, 'admin demo button refuses');
    assert.equal(t.db.prepare('SELECT count(*) n FROM demos').get().n, 0);
    const list = listRows((await t.admin('leads')).body).find(l => l.org_nr === '5591001009');
    assert.ok(list.gate && /nej tack sparat/.test(JSON.stringify(list.gate)), 'Nya att mejla shows why');

    // 10. Undo: remove both keys, and the next refill imports B again.
    assert.equal((await t.admin('suppress')).body.suppress.length, t.db.prepare('SELECT count(*) n FROM suppress').get().n);
    await t.admin('suppress/delete', { kind: 'org', key: '5591001002' });
    await t.admin('suppress/delete', { kind: 'domain', key: 'beta.se' });
    t.db.exec("DELETE FROM leads WHERE org_nr IN ('5591001002', '5591001009')");
    PAGE = [B];
    assert.equal((await t.refill()).body.added, 1, 'back after undo');
  });

  test('pure helpers', async () => {
    const S = await import(SRC + 'src/suppress.js');
    assert.deepEqual(S.suppressKeys({ org_nr: '16556123-4567', email: 'Info@WWW.Firma.se' }), [{ kind: 'org', key: '5561234567' }, { kind: 'domain', key: 'firma.se' }]);
    assert.deepEqual(S.suppressKeys({ orgnr: '850101-1234', email: 'anna@hotmail.com', domain: 'outlook.com' }), []);
    assert.equal(S.reasonOf('studsar', ''), null);
    assert.equal(S.reasonOf('nej tack', 'svar'), 'optout');
    assert.equal(S.reasonOf('klagomal', 'svar 2026-12-23 radering'), 'erasure');
    assert.equal(S.suppressedBy({ orgNr: '5561234567' }, []), null);
    assert.equal(S.suppressedBy({ epost: 'x@shop.firma.se' }, [{ kind: 'domain', key: 'firma.se' }]), 'domain');
    assert.equal(S.suppressedBy({ epost: 'x@notfirma.se' }, [{ kind: 'domain', key: 'firma.se' }]), null);
  });
}
