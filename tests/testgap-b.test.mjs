// EW-TESTGAP-b (2026-12-23): the two leftovers of the test hunt (projects/enkelwebben/testgap-2026-12-23.md in the vault).
// 1. A null row (or a null body) sent to the admin import made the whole import answer 500: cleanIncoming(null) threw,
//    and a POST body of plain `null` threw on body.area. Now a null row is skipped and counted in `invalid` like a row
//    without a name, the other rows are imported, and a null body is treated as an empty one.
// 2. summary() (the admin Översikt numbers) had no test: every count, the revenue, the groupings, the 30-day call window
//    and the days parameter are checked here on a known set of companies.
// Run: node --test tests/testgap-b.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, SITE } from './testgap-world.mjs';

const stockholmDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const dayOffset = n => stockholmDay(new Date(Date.now() + n * 86400000));

// ── 1. Import with null rows ──────────────────────────────────
test('import: a null row is skipped and counted invalid, the other rows are still imported', async () => {
  const w = await makeWorld();
  const res = await w.admin('import', { area: 'Gävle', leads: [
    null, { name: 'Salong Före Null', source_id: 'nul1', phone: '026-10 20 30' }, null, 42, 'text', [], true,
    { name: 'Salong Efter Null', source_id: 'nul2' },
  ] });
  assert.equal(res.status, 200, 'the import answers, not 500');
  const r = await res.json();
  assert.equal(r.received, 8);
  assert.equal(r.invalid, 6, 'null, null, 42, text, [] and true are bad rows: ' + JSON.stringify(r));
  assert.equal(r.added, 2, JSON.stringify(r));
  const names = w.db.prepare("SELECT name FROM leads WHERE source_id IN ('nul1', 'nul2') ORDER BY source_id").all().map(x => x.name);
  assert.deepEqual(names, ['Salong Före Null', 'Salong Efter Null']);
  assert.deepEqual(w.errors.filter(e => /TypeError|null/.test(e)), [], 'no crash logged');
});

test('import: a list of only null rows answers 200 with nothing added', async () => {
  const w = await makeWorld();
  const res = await w.admin('import', { area: 'Gävle', leads: [null, null] });
  assert.equal(res.status, 200);
  const r = await res.json();
  assert.deepEqual([r.received, r.added, r.invalid], [2, 0, 2], JSON.stringify(r));
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 0);
});

test('admin POST with a plain null body is treated as an empty body, not a 500', async () => {
  const w = await makeWorld();
  const post = (path, raw) => w.worker.fetch(new Request(SITE + '/api/admin/' + path, { method: 'POST',
    headers: { cookie: w.cookie, 'x-ew': '1', origin: SITE, 'content-type': 'application/json' }, body: raw }), w.env, {});
  const imp = await post('import', 'null');
  assert.equal(imp.status, 200, 'import with body null');
  assert.deepEqual(await imp.json(), { received: 0, added: 0, existing: 0, chains: 0, invalid: 0 });
  const add = await post('leads', 'null');
  assert.equal(add.status, 400, 'manual add with body null is a plain "Namn saknas"');
  assert.match((await add.json()).error, /Namn saknas/);
  // Other shapes that are not an object still behave like an empty body.
  for (const raw of ['42', '"text"', '[]', 'true']) assert.equal((await post('import', raw)).status, 200, raw);
  // Control: a normal import still works after all that.
  const ok = await (await post('import', JSON.stringify({ area: 'Gävle', leads: [{ name: 'Salong Kontroll', source_id: 'ctl1' }] }))).json();
  assert.equal(ok.added, 1);
});

// ── 2. summary() ─────────────────────────────────────────────
// 16 companies chosen so each count has members that must be counted and members that must not.
function seedSummary(db) {
  const today = stockholmDay();
  const cols = ['source_id', 'name', 'area', 'phone', 'has_phone', 'score', 'chain', 'web_checked_at', 'web_status', 'attempts', 'answered',
    'interested', 'email_ok', 'reviewed', 'ordered', 'package', 'wrong_reason', 'do_not_call', 'follow_up'];
  const ins = db.prepare(`INSERT INTO leads (source, ${cols.join(', ')}) VALUES ('scb', ${cols.map(() => '?').join(', ')})`);
  const base = { area: 'Gävle', phone: '+4626102030', has_phone: 0, score: 90, chain: 0, web_checked_at: '2026-12-01 10:00:00', web_status: 'none',
    attempts: 0, answered: 0, interested: 0, email_ok: 0, reviewed: 0, ordered: 0, package: null, wrong_reason: null, do_not_call: 0, follow_up: null };
  const rows = {
    a1: { web_checked_at: null, web_status: 'unchecked' },                          // to call, unchecked
    a2: { chain: 1, web_checked_at: null, web_status: 'unchecked' },                // chain: not to call, not unchecked, not in byWeb
    a3: { attempts: 2, answered: 1, interested: 1, email_ok: 1, reviewed: 1 },       // called
    a4: { area: 'Sandviken', ordered: 1, package: 'premium+pub', reviewed: 1 },
    a5: { area: 'Sandviken', ordered: 1, package: 'grund' },
    a6: { area: 'Sandviken', ordered: 1, package: null },                           // ordered without a package: 0 kr
    a7: { wrong_reason: 'has_site', reviewed: 1, web_status: 'site' },
    a8: { wrong_reason: 'closed', web_status: 'site' },
    a9: { do_not_call: 1 },
    a10: { follow_up: today, attempts: 1 },                                          // follow-up due today
    a11: { follow_up: dayOffset(1), attempts: 1 },                                   // tomorrow: not due
    a12: { follow_up: dayOffset(-1), do_not_call: 1 },                               // due, but nej tack: not due
    a13: { score: 59, web_checked_at: null, web_status: 'unchecked' },               // score too low to call
    a14: { phone: null, web_checked_at: null, web_status: 'unchecked' },             // no phone at all
    a15: { phone: null, has_phone: 1, web_checked_at: null, web_status: 'unchecked' }, // has a phone (SCB flag): to call
    a16: { area: null, wrong_reason: 'has_site', web_status: 'site' },
  };
  for (const [id, over] of Object.entries(rows)) {
    const r = { ...base, ...over, source_id: id, name: 'Salong ' + id };
    ins.run(...cols.map(c => r[c]));
  }
  // Calls (ts in UTC, as the calls table stores them): two today, one 10 days ago, one on the window's first day, one just outside.
  const call = db.prepare(`INSERT INTO calls (lead_id, ts, result) VALUES (1, datetime('now', ?), ?)`);
  call.run('+0 day', 'answered'); call.run('+0 day', 'busy'); call.run('-10 day', 'answered'); call.run('-29 day', 'no_answer'); call.run('-30 day', 'answered');
  call.run('-40 day', 'answered');
  // Visits: two page views today by one visitor, one demo view today, one page view 20 days ago by another visitor.
  const hit = db.prepare(`INSERT INTO hits (ts, day, path, ref, country, device, vid, ev) VALUES (0, ?, ?, '', 'SE', 'mobile', ?, 'pv')`);
  hit.run(today, '/', 'v1'); hit.run(today, '/priser', 'v1'); hit.run(today, '/demo/salong-a1', 'v2'); hit.run(dayOffset(-20), '/', 'v3');
}

test('summary: every Översikt number on a known set of companies', async () => {
  const w = await makeWorld();
  seedSummary(w.db);
  const res = await w.admin('summary?days=30');
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.equal(d.today, stockholmDay(), 'today is the Stockholm day');
  assert.deepEqual({ ...d.counts }, {
    total: 16, chains: 1, to_call: 2, unchecked: 4, called: 3, answered: 1, interested: 1, email_ok: 1, ordered: 3, wrong: 3, dnc: 2,
    follow_due: 1, reviewed: 3,
  });
  const byPkg = Object.fromEntries(d.orders.map(o => [String(o.package), o.n]));
  assert.deepEqual(byPkg, { null: 1, grund: 1, 'premium+pub': 1 });
  assert.equal(d.revenue, 8500, 'premium+pub 5500 + grund 3000 + no package 0');
  const web = Object.fromEntries(d.byWeb.map(r => [r.web_status, { n: r.n, judged: r.judged, wrong: r.wrong, had_site: r.had_site }]));
  // had_site is SQL NULL (not 0) for a group with no wrong reason at all (NULL = 'has_site' sums to NULL); the admin page does not
  // show had_site, so that is left as it is.
  assert.deepEqual(web, {
    unchecked: { n: 4, judged: 0, wrong: 0, had_site: null },   // a2 (chain) left out
    none: { n: 8, judged: 4, wrong: 0, had_site: null },        // judged: a3 reviewed, a4 reviewed, a10 and a11 called
    site: { n: 3, judged: 3, wrong: 3, had_site: 2 },
  });
  assert.deepEqual(d.wrongBy, [{ wrong_reason: 'has_site', n: 2 }, { wrong_reason: 'closed', n: 1 }], 'most common reason first');
  assert.deepEqual(d.byArea, [
    { area: 'Gävle', n: 12, chains: 1, called: 3, ordered: 0, unchecked: 4 },
    { area: 'Sandviken', n: 3, chains: 0, called: 0, ordered: 3, unchecked: 0 },
    { area: null, n: 1, chains: 0, called: 0, ordered: 0, unchecked: 0 },
  ]);
  const utc = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const calls = Object.fromEntries(d.callsDaily.map(r => [r.day, [r.calls, r.answered]]));
  assert.deepEqual(calls, { [utc(0)]: [2, 1], [utc(-10)]: [1, 1], [utc(-29)]: [1, 0] }, 'last 30 days only (29 back and today)');
  assert.equal(d.visitors.days, 30);
  assert.equal(d.visitors.series.length, 30);
  assert.deepEqual(d.visitors.totals, { pv: 3, uv: 2 }, 'demo views are not site visits');
  assert.deepEqual(d.visitors.demos, { pages: 1, pv: 1 });
});

test('summary: the days choice reaches the visitor numbers; anything else is 30', async () => {
  const w = await makeWorld();
  seedSummary(w.db);
  const get = async q => (await (await w.admin('summary' + q)).json()).visitors;
  const v7 = await get('?days=7');
  assert.equal(v7.days, 7);
  assert.equal(v7.series.length, 7);
  assert.deepEqual(v7.totals, { pv: 2, uv: 1 }, 'the visit 20 days ago is outside 7 days');
  assert.equal((await get('?days=90')).series.length, 90);
  for (const q of ['', '?days=365', '?days=abc', '?days=-1', '?days=7.5']) assert.equal((await get(q)).days, 30, 'summary' + q);
});

test('summary: an empty database answers 200 with zero companies and no revenue', async () => {
  const w = await makeWorld();
  const res = await w.admin('summary');
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.equal(d.counts.total, 0);
  assert.equal(d.revenue, 0);
  assert.deepEqual([d.orders, d.byWeb, d.wrongBy, d.byArea, d.callsDaily], [[], [], [], [], []]);
  assert.ok(!d.visitors.totals.pv, 'no visits (0 or empty, the admin shows both as 0)');
});

test('summary: needs the admin cookie and is GET only', async () => {
  const w = await makeWorld();
  const res = await w.worker.fetch(new Request(SITE + '/api/admin/summary'), w.env, {});
  assert.equal(res.status, 401);
  assert.equal((await w.admin('summary', {})).status, 404, 'POST summary is not a route');
});
