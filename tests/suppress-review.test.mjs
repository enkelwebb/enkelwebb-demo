// Review of the lasting do-not-contact list (EW-SUPPRESS-b, Atlas 2026-12-23): the gaps a fresh-eyes review found in
// cfd1200, each as a test that failed before its fix. SQLite as D1, nothing goes to the net, made-up companies only.
// Run: node tests/suppress-review.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const worker = (await import('../src/worker.js')).default;
const S = await import('../src/suppress.js');
const O = await import('../src/outreach.js');
console.error = () => {};

const SITE = 'https://enkelwebben.se', TOKEN = 'atlas-stats-token-0123456789';
globalThis.fetch = async url => { throw new Error('unexpected fetch ' + url); };

function d1(db) {
  function stmt(sql, args = []) {
    return {
      bind: (...a) => stmt(sql, a),
      all: async () => ({ results: db.prepare(sql).all(...args) }),
      first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
      run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
      exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
    };
  }
  return { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
// One database for the whole file: the Worker makes its schema once per process.
const db = new DatabaseSync(':memory:');
const env = { DB: d1(db), ADMIN_PASSWORD: 'test-losenord-123', STATS_TOKEN: TOKEN, OUTREACH_MODE: 'trial',
  ASSETS: { fetch: async req => { const p = new URL(req.url).pathname; try { return /^\/mall[\w-]*$/.test(p) ? new Response(readFileSync(new URL('..' + p + '.html', import.meta.url), 'utf8')) : new Response('nf', { status: 404 }); } catch { return new Response('nf', { status: 404 }); } } } };
await worker.fetch(new Request(SITE + '/admin'), env, {});
const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }) }), env, {});
const cookie = login.headers.get('set-cookie').split(';')[0];
const admin = async (path, body) => {
  const r = await worker.fetch(new Request(SITE + '/api/admin/' + path, body === undefined ? { headers: { cookie } }
    : { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-ew': '1' }, body: JSON.stringify(body) }), env, {});
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const clean = () => db.exec('DELETE FROM leads; DELETE FROM demos; DELETE FROM mail_log; DELETE FROM suppress;');
const keys = () => db.prepare('SELECT kind, key, reason FROM suppress ORDER BY kind, key').all().map(r => ({ ...r }));

test('free mailbox domains are never stored, also the ones the old list missed', async () => {
  clean();
  for (const d of ['swipnet.se', 'bredband2.com', 'ownit.nu', 'hotmail.co.uk', 'live.dk', 'gmx.se', 'gmx.de', 'web.de', 'ymail.com', 'pm.me', 'tutanota.com', 'mail.telia.com', 'GMAIL.com.'])
    assert.deepEqual(S.suppressKeys({ email: 'info@' + d, domain: d }), [], d);
  const r = await admin('suppress/add', { rows: [{ orgnr: '', email: 'salong@swipnet.se', domain: 'swipnet.se', reason: 'nej tack', note: '' }] });
  assert.equal(r.status, 200); assert.equal(r.body.keys, 0);
  assert.deepEqual(keys(), [], 'nothing kept: one company at a free mailbox must never block every other company there');
});

test('domain keys are normalised the same way on both sides', async () => {
  for (const v of ['beta.se', 'BETA.SE', ' @beta.se ', 'beta.se.', 'www.beta.se', 'https://www.Beta.se/kontakt', 'http://beta.se:80/']) {
    assert.deepEqual(S.suppressKeys({ domain: v }), [{ kind: 'domain', key: 'beta.se' }], JSON.stringify(v));
  }
  // Swedish letters: stored and matched in one form (punycode), whichever form the address comes in.
  const [k] = S.suppressKeys({ email: 'info@Frisörhörnan.se' });
  assert.equal(k.kind, 'domain'); assert.match(k.key, /^xn--/);
  const gate = S.asGate([k]);
  assert.ok(S.suppressedBy({ email: 'boka@frisörhörnan.se' }, [k]), 'unicode address');
  assert.ok(S.suppressedBy({ email: 'boka@' + k.key }, [k]), 'punycode address');
  assert.ok(O.blocked({ email: 'boka@frisörhörnan.se' }, gate), 'the send gate matches it too');
  assert.ok(O.blocked({ email: 'info@shop.beta.se' }, S.asGate([{ kind: 'domain', key: 'beta.se' }])), 'subdomain');
  assert.equal(O.blocked({ email: 'info@notbeta.se' }, S.asGate([{ kind: 'domain', key: 'beta.se' }])), null, 'not a suffix match on the name');
  // org.nr with and without dash and century prefix
  assert.deepEqual(S.suppressKeys({ orgnr: '559100-1001' }), [{ kind: 'org', key: '5591001001' }]);
  assert.deepEqual(S.suppressKeys({ orgnr: '165591001001' }), [{ kind: 'org', key: '5591001001' }]);
  assert.ok(O.blocked({ email: 'a@gmail.com', org_nr: '5591001001' }, S.asGate([{ kind: 'org', key: '5591001001' }])));
});

// Was a test of the old nightly engine's FOLLOWUP_SQL; that engine is gone (EW-NIGHTLY-RETIRE, 2026-12-24), so the same
// finding is held on the 5-minute queue, the only send path: a reminder to a gmail company kept by its org.nr only.
test('a queue reminder sees the org.nr (a gmail company kept by org.nr only is not reminded; the control is)', async () => {
  clean();
  const Q = await import('../src/sequence.js'), SC = await import('../src/sendcal.js');
  const reset = () => db.exec("DELETE FROM outreach_queue; DELETE FROM outreach_events; DELETE FROM outreach_settings; DELETE FROM meta WHERE k LIKE 'outreach_%';");
  reset();
  db.prepare("INSERT INTO outreach_settings (id, json) VALUES (1, '{\"followUps\":1}')").run();
  const first = '2027-01-04';
  for (const [id, org, name, slug] of [[501, '5591002001', 'Gmail Hår AB', 'gmail-har'], [502, '5591002002', 'Gmail Kontroll AB', 'gmail-kontroll']]) {
    db.prepare("INSERT INTO leads (id, source, source_id, name, norm_name, email, org_nr, kind, city, emailed) VALUES (?, 'scb', ?, ?, ?, ?, ?, 'salon', 'Gävle', ?)")
      .run(id, org, name, name.toLowerCase(), slug.replace('-', '') + '@gmail.com', org, first);
    db.prepare("INSERT INTO demos (slug, lead_id, name, city) VALUES (?, ?, ?, 'Gävle')").run(slug, id, name);
    db.prepare("INSERT INTO outreach_queue (lead_id, step, day, planned_at, status) VALUES (?, 0, ?, ?, 'sent')").run(id, first, first + 'T08:00:00.000Z');
  }
  db.prepare("INSERT INTO suppress (kind, key, reason) VALUES ('org', '5591002001', 'optout')").run();
  const due = Q.nextStep([{ step: 0, day: first }], SC.settingsWith({ followUps: 1 })).due;
  await worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Date.parse(due + 'T05:00:00Z') }, env);   // plans the day
  const fu = db.prepare('SELECT lead_id FROM outreach_queue WHERE day = ? AND step = 1').all(due).map(r => r.lead_id);
  assert.deepEqual(fu, [502], 'only the control company gets its reminder planned');
  const skip = db.prepare("SELECT detail FROM outreach_events WHERE lead_id = 501 AND kind = 'skip' AND step = 1").get();
  assert.match(skip?.detail || '', /nej tack sparat \(org\.nr\)/, 'held by its org.nr key, with the reason');
  reset(); clean();
});

test('release day: leads that already said nej tack are copied into the list once', async () => {
  clean();
  db.exec("DELETE FROM meta WHERE k = 'suppress_backfill'");
  const ins = db.prepare('INSERT INTO leads (source, source_id, name, norm_name, email, org_nr, do_not_call, outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run('scb', '5591003001', 'Nej AB', 'nej', 'info@nej.se', '5591003001', 1, 'no_contact');            // Nej tack button
  ins.run('scb', '5591003002', 'Ointresserad AB', 'oint', 'oint@gmail.com', '5591003002', 0, 'not_interested'); // gmail: org only
  ins.run('scb', '5591003003', 'Reklamspärr AB', 'rs', 'info@rs.se', '5591003003', 1, null);             // SCB block, not a wish
  ins.run('scb', '5591003004', 'Vanlig AB', 'vanlig', 'info@vanlig.se', '5591003004', 0, null);
  ins.run('scb', '5591003005', 'Gallrad AB', 'gallrad', null, '5591003005', 1, 'no_contact');           // retention left only the org.nr
  assert.equal(await S.backfillSuppress(env.DB), 4);
  assert.deepEqual(keys(), [
    { kind: 'domain', key: 'nej.se', reason: 'optout' },
    { kind: 'org', key: '5591003001', reason: 'optout' }, { kind: 'org', key: '5591003002', reason: 'optout' }, { kind: 'org', key: '5591003005', reason: 'optout' }]);
  db.exec('DELETE FROM suppress');
  assert.equal(await S.backfillSuppress(env.DB), 0, 'only once (an undo is not redone by the next start)');
  assert.deepEqual(keys(), []);
});

test('the demo page closes when the company is on the list, also if its lead row was never marked', async () => {
  clean();
  db.prepare("INSERT INTO leads (id, source, source_id, name, norm_name, email, org_nr, kind, city) VALUES (601, 'scb', '5591004001', 'Kvar Hår AB', 'kvar har', 'info@kvar.se', '5591004001', 'salon', 'Gävle')").run();
  db.prepare("INSERT INTO demos (slug, lead_id, name, city) VALUES ('kvar-har', 601, 'Kvar Hår AB', 'Gävle')").run();
  assert.equal((await worker.fetch(new Request(SITE + '/demo/kvar-har'), env, {})).status, 200, 'open before');
  await admin('suppress/add', { rows: [{ orgnr: '5591004001', email: '', domain: '', reason: 'nej tack', note: 'svar' }] });
  assert.equal((await worker.fetch(new Request(SITE + '/demo/kvar-har'), env, {})).status, 404, 'closed by org.nr');
  db.exec('DELETE FROM suppress');
  await admin('suppress/add', { rows: [{ orgnr: '', email: 'info@kvar.se', domain: 'kvar.se', reason: 'nej tack', note: 'svar' }] });
  assert.equal((await worker.fetch(new Request(SITE + '/demo/kvar-har'), env, {})).status, 404, 'closed by domain');
});

test('OSM, manual and Google imports respect the list by domain (e-mail or website) and org.nr', async () => {
  clean();
  await admin('suppress/add', { rows: [{ orgnr: '', email: 'info@beta.se', domain: 'beta.se', reason: 'nej tack', note: '' },
    { orgnr: '5591005001', email: '', domain: '', reason: 'nej tack', note: '' }] });
  const osm = await admin('import', { area: 'Gävle', leads: [
    { source_id: 'n1', name: 'Beta Frisör', email: 'kontakt@beta.se' },
    { source_id: 'n2', name: 'Beta Barber', website: 'https://www.beta.se/barber' },
    { source_id: 'n3', name: 'Beta Shop', website: 'shop.beta.se' },
    { source_id: 'n4', name: 'Gamma Salong', website: 'https://gamma.se', email: 'info@gamma.se' },
    { source_id: 'n5', name: 'Org Salong', org_nr: '559100-5001' }] });
  assert.equal(osm.status, 200);
  assert.equal(osm.body.added, 1, 'only Gamma imported');
  assert.equal(osm.body.suppressed, 4, 'three by domain (e-mail, www website, subdomain website), one by the org.nr the row carried');
  assert.deepEqual(db.prepare("SELECT source_id FROM leads WHERE source = 'osm' ORDER BY source_id").all().map(r => r.source_id), ['n4']);

  const man = await admin('leads', { name: 'Beta Hand', website: 'beta.se', city: 'Gävle' });
  assert.equal(man.status, 409, 'manual add of a suppressed company is refused with the reason');

  const g = await admin('google/import', { area: 'Gävle', places: [
    { id: 'ChIJbetaBETAbeta01', name: 'Beta Google', website: 'https://beta.se', phone: '026-555 01 01' },
    { id: 'ChIJdeltaDELTAd01', name: 'Delta Google', website: 'https://delta.se', phone: '026-555 01 02' }] });
  assert.equal(g.status, 200);
  assert.equal(g.body.added, 1); assert.equal(g.body.suppressed, 1);

  // Empty list: the same answers as before (no 'suppressed' counter).
  db.exec('DELETE FROM suppress');
  const again = await admin('import', { area: 'Gävle', leads: [{ source_id: 'n9', name: 'Ny Salong', website: 'https://ny.se' }] });
  assert.equal(again.body.suppressed, undefined);
  const g2 = await admin('google/import', { area: 'Gävle', places: [{ id: 'ChIJnyNYny0000001', name: 'Ny Google', website: 'https://ny2.se' }] });
  assert.equal(g2.body.suppressed, undefined);
});

test('the admin demo button refuses a non-SCB lead whose website domain is on the list', async () => {
  clean();
  db.prepare("INSERT INTO leads (id, source, source_id, name, norm_name, website, kind, city) VALUES (701, 'osm', 'w701', 'Webb Salong', 'webb salong', 'https://www.webbsalong.se/', 'salon', 'Gävle')").run();
  await admin('suppress/add', { rows: [{ orgnr: '', email: '', domain: 'webbsalong.se', reason: 'nej tack', note: '' }] });
  assert.equal((await admin('leads/701/demo', {})).status, 409);
  assert.equal(db.prepare('SELECT count(*) n FROM demos').get().n, 0);
});

test('undo and paste are plain data: odd input stores nothing and deletes nothing else', async () => {
  clean();
  await admin('suppress/add', { rows: [{ orgnr: '5591006001', email: 'info@sex.se', domain: '', reason: 'nej tack', note: '' }] });
  const before = keys().length;
  for (const b of [{ kind: "org' OR 1=1 --", key: 'x' }, { kind: 'org', key: "' OR '1'='1" }, { kind: ['org'], key: { a: 1 } }, {}])
    assert.equal((await admin('suppress/delete', b)).status, 200);
  assert.equal(keys().length, before, 'nothing removed by odd input');
  const r = await admin('suppress/add', { rows: [{ orgnr: "5591006002'); DROP TABLE suppress; --", email: '<script>@x.se', domain: '"><img src=x>.se', reason: 'nej', note: '' }, null, 'x', 7] });
  assert.equal(r.status, 200);
  assert.ok(keys().every(k => /^[a-z0-9.-]+$/.test(k.key)), 'keys are only digits, letters, dots and dashes');
});

test('an erasure is never weakened by a later opt-out row, in any order', async () => {
  clean();
  await admin('suppress/add', { rows: [{ orgnr: '5591007001', email: 'info@sju.se', domain: '', reason: 'klagomal', note: 'svar radering' }] });
  await admin('suppress/add', { rows: [{ orgnr: '5591007001', email: 'info@sju.se', domain: '', reason: 'nej tack', note: '' }] });
  db.prepare("INSERT INTO leads (id, source, source_id, name, norm_name, email, org_nr) VALUES (801, 'scb', '5591007001', 'Sju AB', 'sju', 'info@sju.se', '5591007001')").run();
  await admin('leads/801', { outcome: 'no_contact', do_not_call: true });
  assert.deepEqual([...new Set(keys().map(k => k.reason))], ['erasure']);
  await admin('suppress/add', { rows: [{ orgnr: '5591007002', email: '', domain: '', reason: 'nej tack', note: '' }] });
  await admin('suppress/add', { rows: [{ orgnr: '5591007002', email: '', domain: '', reason: 'nej tack', note: 'art. 17' }] });
  assert.equal(keys().find(k => k.key === '5591007002').reason, 'erasure', 'optout upgraded to erasure');
});
