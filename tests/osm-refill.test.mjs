// EW-OSM-REFILL (2026-12-24). A phone opt-out block row (OSM, manual or SCB) keeps only what blocking needs after 6 months
// (EW-BLOCKROW-SLIM; /integritet says the rest is gone). Before this change an OpenStreetMap re-import (importLeads, ON
// CONFLICT(source, source_id) DO UPDATE) wrote phone, website, facebook, instagram, street, postcode and lat/lon from OSM back
// onto that row, and the night refill's Google step (googleTodo -> googleFindSite) and the free website check (verifyLeads)
// still took blocked SCB rows and wrote place_id / web_url / web_host / web_info onto them. flagSharedNames put 'unsure'
// back too. Now block rows are left as they are by all of them; ordinary leads are updated as before.
// Real worker + its own schema (ensureSchema), in-memory SQLite. Made-up companies only.
// Run: node --test tests/osm-refill.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, TOKEN, SITE } from './testgap-world.mjs';

const w = await makeWorld({ OUTREACH_MODE: 'trial', GOOGLE_API_BASE: 'https://google.test', GOOGLE_MAPS_KEY: 'gk' });
const { db, worker, env } = w;
db.exec("INSERT OR IGNORE INTO meta (k, v) VALUES ('call_list_emptied', '2026-12-19')");   // as live: the one-time call-list clean-up has run

// Fake SCB list pages and Google on top of the world's network (which answers SCB's spärr lookups, DNS and sites).
const co = (org, namn, epost, tel = null) => ({ orgNr: org, namn, jurform: '49', kommunSate: '2181', anstKl: '1', reklamSparrTyp: 1, epostSparrTyp: 1, telefonSparrTyp: 1,
  slutDat: null, aeAnt: 1, tel, epost, postAdress: { gatuAdress: 'Storgatan 1', postNr: '81130', postOrt: 'SANDVIKEN' },
  naringsgrenar: [{ rangordning: 1, naringsgren: '96210', andelProcent: 100 }] });
let PAGE = [];
const google = [];
const worldFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url && url.url || url));
  if (u.host === 'scb.test' && u.pathname.endsWith('/jurformkoder')) return Response.json([{ kod: '49', klartext: 'Övriga aktiebolag' }]);
  if (u.host === 'scb.test' && u.pathname.endsWith('/anstklkoder')) return Response.json([{ kod: 1, klartext: '1-4 anställda' }]);
  if (u.host === 'scb.test' && /naringsgren\/\d+\/full/.test(u.pathname)) return Response.json({ jes: PAGE, pagination: { hasMore: false, nextCursorId: null } });
  if (u.host === 'google.test') {
    const body = init.body ? JSON.parse(init.body) : null;
    google.push(body ? body.textQuery : u.pathname);
    if (u.pathname.endsWith(':searchText')) return Response.json({ places: [{ id: 'ChIJtest' + Math.random().toString(36).slice(2, 12) }] });
    return Response.json({});   // details: no website listed
  }
  return worldFetch(url, init);
};

const call = async (path, body) => { const r = await w.admin(path, body); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const night = () => worker.scheduled({ cron: '17 3 * * *' }, env);
const picks = async n => (await (await worker.fetch(new Request(SITE + '/api/stats/handsend?n=' + n, { headers: { authorization: 'Bearer ' + TOKEN } }), env, {})).json());
const row = id => ({ ...db.prepare('SELECT * FROM leads WHERE id = ?').get(id) });
const count = () => db.prepare('SELECT count(*) n FROM leads').get().n;
const ageMonths = (id, m) => db.prepare(`UPDATE leads SET created_at = datetime('now', '-${m} months'), updated_at = datetime('now', '-${m} months'),
  last_call = datetime('now', '-${m} months') WHERE id = ?`).run(id);
const clean = () => { db.exec('DELETE FROM leads; DELETE FROM calls; DELETE FROM suppress'); google.length = 0; PAGE = []; };

function addFull(extra = {}) {
  const r = { source: 'osm', source_id: 'node/501', name: 'Delta Hår AB', norm_name: 'delta har ab', phone: '+46262222222', phone_display: '026-222 22 22',
    has_phone: 1, email: 'info@deltahar.se', website: 'https://deltahar.se', facebook: 'https://facebook.com/deltahar', instagram: 'https://instagram.com/deltahar',
    street: 'Storgatan 9', postcode: '81130', city: 'Sandviken', area: 'Sandviken', lat: 60.62, lon: 16.77, kind: 'salon', brand: 'Delta', chain: 0,
    unsure: 'Namnet tyder på annan verksamhet än frisör', web_status: 'ok', web_url: 'https://deltahar.se/', web_host: 'deltahar.se', web_info: '{"v":3}',
    web_checked_at: '2026-01-01 00:00:00', has_bokadirekt: 1, bokadirekt_url: 'https://www.bokadirekt.se/places/delta-1', score: 40, why: 'har hemsida',
    notes: 'Ägaren heter Kim', place_id: 'ChIJdeltaDeltaDelta123', google_checked_at: '2026-01-01 00:00:00', attempts: 2, reviewed: 1, answered: 1, ...extra };
  const k = Object.keys(r);
  return Number(db.prepare(`INSERT INTO leads (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map(x => r[x])).lastInsertRowid);
}
// What OpenStreetMap still says about the salon when it is imported again (Overpass in the admin -> POST /api/admin/import).
const osm = (extra = {}) => ({ source: 'osm', source_id: 'node/501', name: 'Delta Hår AB', phone: '026-222 22 22', email: 'kontakt@deltahar.se',
  website: 'https://deltahar.se', facebook: 'https://facebook.com/deltahar', instagram: 'https://instagram.com/deltahar',
  street: 'Storgatan 9', postcode: '81130', city: 'Sandviken', lat: 60.6201, lon: 16.7701, kind: 'salon', ...extra });
// Same salon name elsewhere, without the domain the nej put on the lasting block (that would hold it back: suppressed).
const nodomain = extra => osm({ phone: null, email: null, website: null, facebook: null, instagram: null, ...extra });
const CLEARED = ['email', 'website', 'facebook', 'instagram', 'street', 'postcode', 'lat', 'lon', 'web_url', 'web_host', 'web_info', 'bokadirekt_url',
  'has_bokadirekt', 'notes', 'place_id', 'why', 'unsure', 'chain_reason', 'brand'];

test('a slimmed phone opt-out row stays slimmed and blocking after an OSM re-import', async () => {
  clean();
  const id = addFull();
  assert.equal((await call(`leads/${id}`, { outcome: 'no_contact', do_not_call: true })).status, 200);
  ageMonths(id, 7);
  await night();
  const slim = row(id);
  for (const c of CLEARED) assert.equal(slim[c], null, `${c} cleared after 6 months (precondition)`);

  // OSM lists no website or email for it (else the lasting nej block holds the import back by domain): phone, social links,
  // address and position only. This is what came back before the fix.
  const n = count();
  const imp = await call('import', { area: 'Sandviken', leads: [osm({ website: null, email: null })] });
  assert.equal(imp.status, 200);
  assert.equal(imp.body.added, 0, 'no new row: ' + JSON.stringify(imp.body));
  assert.equal(count(), n, 'still one row for the salon');
  assert.deepEqual(row(id), slim, 'the block row is exactly as the 6-month job left it (nothing from OSM written back)');

  // It still blocks: the same salon from SCB (same phone, then same name + ort) is not added, and nobody is picked.
  PAGE = [co('559200-3001', 'Delta Frisering AB', 'deltahar@gmail.com', '026-222 22 22')];
  assert.equal((await call('scb/page', { sni: '96210', kommun: '2181' })).body.added, 0, 'same phone: not added from SCB');
  PAGE = [co('559200-3002', 'Delta Hår AB', 'delta.har@gmail.com')];
  assert.equal((await call('scb/page', { sni: '96210', kommun: '2181' })).body.added, 0, 'same name + ort: not added from SCB');
  assert.equal(db.prepare("SELECT count(*) n FROM leads WHERE source = 'scb'").get().n, 0);
  const p = await picks(5);
  assert.ok(!(p.picks || []).some(x => /delta/i.test(x.name || '')), 'never picked for a first mail');

  // The SCB step may put the company's org.nr on the block row (scb.js, by design: the lasting block matches on it).
  const after = row(id);
  assert.deepEqual({ ...after, org_nr: null }, slim, 'nothing else changed on the block row');
  // A second night after the re-import changes nothing either (the row was not touched, so it is still stale and slim).
  await night();
  assert.deepEqual(row(id), after);
});

test('a recent block row ("fel i listan", no phone yet) is not filled in by a re-import either', async () => {
  clean();
  const id = addFull({ source_id: 'node/502', phone: null, phone_display: null, has_phone: 0, website: null, lat: 60.1, lon: 16.1, wrong_reason: 'closed' });
  const before = row(id);
  await call('import', { area: 'Sandviken', leads: [osm({ source_id: 'node/502' })] });
  assert.deepEqual(row(id), before, 'phone, website and position stay as they were on a blocked row');
});

test('an ordinary lead is still updated by a re-import (control)', async () => {
  clean();
  const id = addFull({ source_id: 'node/503', phone: null, phone_display: null, website: null, facebook: null, street: null, lat: 60.1, lon: 16.1, email: null });
  const before = row(id);
  const imp = await call('import', { area: 'Sandviken', leads: [osm({ source_id: 'node/503', instagram: 'https://instagram.com/annan' })] });
  assert.equal(imp.body.added, 0);
  assert.equal(imp.body.existing, 1);
  const r = row(id);
  assert.equal(r.phone, '+46262222222', 'missing phone filled from OSM');
  assert.equal(r.phone_display, '026-222 22 22');
  assert.equal(r.website, 'https://deltahar.se/', 'missing website filled');
  assert.equal(r.facebook, 'https://facebook.com/deltahar');
  assert.equal(r.street, 'Storgatan 9');
  assert.equal(r.instagram, before.instagram, 'a value already there is kept (COALESCE)');
  assert.equal(r.lat, 60.6201, 'position follows OSM');
  assert.equal(r.lon, 16.7701);
  assert.equal(r.email, null, 'email is never taken from a re-import (as before)');
});

test('a slimmed block row does not get "unsure" back from the shared-name check on an import', async () => {
  clean();
  const id = addFull({ source_id: 'node/504' });
  await call(`leads/${id}`, { outcome: 'no_contact', do_not_call: true });
  ageMonths(id, 7);
  await night();
  assert.equal(row(id).unsure, null);
  await call('import', { area: 'Gävle', leads: [nodomain({ source_id: 'node/601', city: 'Gävle' }), nodomain({ source_id: 'node/602', city: 'Falun' })] });
  assert.equal(row(id).unsure, null, 'the block row keeps no computed text');
  assert.equal(db.prepare("SELECT count(*) n FROM leads WHERE source_id IN ('node/601', 'node/602') AND unsure LIKE 'Samma namn%'").get().n, 2,
    'the new rows (same name in 3 orter) are flagged as before');
});

// The SCB side: a company on the SCB block (do_not_call) that the free check called "no website".
function addScb(org, name, extra = {}) {
  const r = { source: 'scb', source_id: org, org_nr: org, name, norm_name: name.toLowerCase(), email: 'info@' + org + '.se', city: 'Gävle', area: 'Gävle', kind: 'salon',
    chain: 0, web_status: 'none', web_checked_at: '2026-12-01 00:00:00', web_info: '{"v":3}', score: 80, ...extra };
  const k = Object.keys(r);
  return Number(db.prepare(`INSERT INTO leads (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map(x => r[x])).lastInsertRowid);
}

test('the night refill\'s Google step skips SCB block rows (googleTodo) and still takes ordinary ones', async () => {
  clean();
  const blocked = addScb('5592004001', 'Salong Spärrad AB', { do_not_call: 1, score: 99 });
  const ordinary = addScb('5592004002', 'Salong Vanlig AB', { score: 50 });
  const before = row(blocked);
  await w.tick('2026-12-28T00:30:00Z');   // 01:30 Stockholm: inside the refill window
  assert.ok(row(ordinary).google_checked_at, 'the ordinary company was Google-checked: ' + JSON.stringify(google));
  assert.ok(!google.some(q => /Spärrad/.test(q || '')), 'no Google search for the blocked company: ' + JSON.stringify(google));
  assert.deepEqual(row(blocked), before, 'the blocked row is untouched (no place_id, no google_checked_at)');
});

test('the admin "Google" button cannot put Google data on an SCB block row either (googleFindSite)', async () => {
  clean();
  const blocked = addScb('5592004003', 'Salong Spärrad Två AB', { outcome: 'not_interested' });
  const before = row(blocked);
  const r = await call('google/findsite', { ids: [blocked] });
  assert.equal(r.status, 200);
  assert.equal(r.body.checked, 0, JSON.stringify(r.body));
  assert.equal(google.length, 0, 'no Google call spent on it');
  assert.deepEqual(row(blocked), before);
});

test('the free website check does not take a block row that was never checked (refill and admin "Kontrollera")', async () => {
  clean();
  const blocked = addScb('5592004004', 'Salong Spärrad Tre AB', { do_not_call: 1, web_status: 'unchecked', web_checked_at: null, web_info: null });
  const before = row(blocked);
  await w.tick('2026-12-28T00:35:00Z');
  assert.deepEqual(row(blocked), before, 'the night refill leaves it alone');
  const r = await call('verify', {});
  assert.equal(r.body.checked, 0, JSON.stringify(r.body));
  assert.equal(r.body.remaining, 0, 'and it is not counted as waiting, so "Kontrollera resten" does not loop on it');
  assert.deepEqual(row(blocked), before);
  // Control: an ordinary never-checked company is still checked.
  const ordinary = addScb('5592004005', 'Salong Ny AB', { web_status: 'unchecked', web_checked_at: null, web_info: null });
  const r2 = await call('verify', {});
  assert.equal(r2.body.checked, 1, JSON.stringify(r2.body));
  assert.ok(row(ordinary).web_checked_at);
});

test('the admin counts no block rows for the Google button or the free check (else the count never reaches zero)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
  const fn = src.match(/^function blockRow\(l\) \{.*\}$/m), noSite = src.match(/^const scbNoSite = .*;$/m), un = src.match(/^ {2}const un = S\.leads\.filter.*;$/m);
  assert.ok(fn && noSite && un, 'blockRow, scbNoSite and the unchecked count are in admin.html');
  const leads = [
    { id: 1, source: 'scb', chain: 0, web_checked_at: 'x', google_checked_at: null, web_status: 'none', do_not_call: 0, wrong_reason: null, outcome: null },
    { id: 2, source: 'scb', chain: 0, web_checked_at: 'x', google_checked_at: null, web_status: 'none', do_not_call: 1, wrong_reason: null, outcome: null },
    { id: 3, source: 'scb', chain: 0, web_checked_at: 'x', google_checked_at: null, web_status: 'possible', do_not_call: 0, wrong_reason: 'closed', outcome: null },
    { id: 4, source: 'scb', chain: 0, web_checked_at: 'x', google_checked_at: null, web_status: 'none', do_not_call: 0, wrong_reason: null, outcome: 'not_interested' },
    { id: 5, source: 'osm', chain: 0, web_checked_at: null, do_not_call: 0, wrong_reason: null, outcome: null },
    { id: 6, source: 'osm', chain: 0, web_checked_at: null, do_not_call: 1, wrong_reason: null, outcome: 'no_contact' },
    { id: 7, source: 'google', chain: 0, web_checked_at: null, live: true, do_not_call: 1, wrong_reason: null, outcome: null },
  ];
  const run = new Function('S', `${fn[0]}\n${noSite[0]}\n${un[0]}\nreturn { noSite: scbNoSite().map(l => l.id), un };`);
  const r = run({ leads });
  assert.deepEqual(r.noSite, [1], 'only the ordinary SCB company is offered to Google');
  assert.equal(r.un, 2, 'unchecked: the ordinary OSM row and the Google row (Google goes through google/verify as before)');
});

test('a Google Maps import never replaces a block row whose only mark is the outcome (was: deleted as "untouched")', async () => {
  clean();
  // "Inte intresserad" set in the admin without a logged call; 6 months later the notes are gone too.
  const id = addFull({ source_id: 'node/505', attempts: 0, reviewed: 0, answered: 0, notes: null, do_not_call: 0, outcome: 'not_interested' });
  ageMonths(id, 7);
  await night();
  assert.ok(row(id).name, 'kept as a block row by the 6-month job');
  const r = await call('google/import', { area: 'Sandviken', places: [{ id: 'ChIJdeltaGoogle0001', name: 'Delta Hår AB', phone: '026-222 22 22', city: 'Sandviken' }] });
  assert.equal(r.status, 200);
  assert.equal(r.body.replaced, 0, JSON.stringify(r.body));
  assert.equal(r.body.skipped, 1, 'the block row wins, as for any row you have worked with');
  assert.ok(row(id).name, 'the block row is still there (it keeps the salon out of the SCB refill)');
  PAGE = [co('559200-3005', 'Delta Frisering AB', 'deltahar@gmail.com', '026-222 22 22')];
  assert.equal((await call('scb/page', { sni: '96210', kommun: '2181' })).body.added, 0, 'and the salon does not come back from SCB');
});
