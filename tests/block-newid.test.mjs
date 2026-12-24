// EW-BLOCK-NEWID (2026-12-24). A salon that said no (or "ring inte", "fel i listan", "har hemsida") is kept as a block row
// (src/leads.js blockRow / KEEP_AS_BLOCK): after 6 months only what blocking needs is left (name, phone, ort). importLeads
// matched only on (source, source_id), so when OpenStreetMap gave the same salon a new node id, or someone added it by hand
// in the admin, a fresh full row (phone, street, links, position) was created next to the block row. The lasting block
// (suppress) only stops by email domain, website or org.nr, not by phone or name + ort. Now incoming rows are checked
// against block rows with findDuplicate (phone, or name + ort; the same rule the SCB refill uses) and skipped.
// Real worker + its own schema (ensureSchema), in-memory SQLite. Made-up companies only.
// Run: node --test tests/block-newid.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { makeWorld } from './testgap-world.mjs';

const w = await makeWorld({ OUTREACH_MODE: 'trial' });
const { db, worker, env } = w;
db.exec("INSERT OR IGNORE INTO meta (k, v) VALUES ('call_list_emptied', '2026-12-19')");

const call = async (path, body) => { const r = await w.admin(path, body); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const night = () => worker.scheduled({ cron: '17 3 * * *' }, env);
const row = id => ({ ...db.prepare('SELECT * FROM leads WHERE id = ?').get(id) });
const count = () => db.prepare('SELECT count(*) n FROM leads').get().n;
const ageMonths = (id, m) => db.prepare(`UPDATE leads SET created_at = datetime('now', '-${m} months'), updated_at = datetime('now', '-${m} months'),
  last_call = datetime('now', '-${m} months') WHERE id = ?`).run(id);
const clean = () => db.exec('DELETE FROM leads; DELETE FROM calls; DELETE FROM suppress');
// The worker's hashed name for Google rows (worker.js gkey).
const gkey = s => 'g:' + createHash('sha256').update('ew-g|' + s).digest('hex').slice(0, 24);

function addLead(extra = {}) {
  const r = { source: 'osm', source_id: 'node/701', name: 'Epsilon Hår AB', norm_name: 'epsilon har ab', phone: '+46263333333', phone_display: '026-333 33 33',
    has_phone: 1, email: 'info@epsilonhar.se', website: 'https://epsilonhar.se', facebook: 'https://facebook.com/epsilonhar',
    street: 'Storgatan 11', postcode: '81130', city: 'Sandviken', area: 'Sandviken', lat: 60.62, lon: 16.77, kind: 'salon', chain: 0,
    web_status: 'ok', web_checked_at: '2026-01-01 00:00:00', score: 40, attempts: 1, reviewed: 1, ...extra };
  const k = Object.keys(r);
  return Number(db.prepare(`INSERT INTO leads (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map(x => r[x])).lastInsertRowid);
}
// A slimmed phone opt-out: "vill inte bli kontaktad", 7 months old, after the night's 6-month job.
async function slimBlock(extra = {}) {
  const id = addLead(extra);
  assert.equal((await call(`leads/${id}`, { outcome: 'no_contact', do_not_call: true })).status, 200);
  ageMonths(id, 7);
  await night();
  const r = row(id);
  assert.equal(r.street, null, 'slimmed (precondition)');
  assert.equal(r.website, null, 'slimmed (precondition)');
  return id;
}
// What OSM says about the salon under a new node id. No website or email: the lasting block would hold those back by domain.
const osm = (extra = {}) => ({ source: 'osm', source_id: 'node/9701', name: 'Epsilon Hår AB', phone: '026-333 33 33', email: null, website: null,
  facebook: 'https://facebook.com/epsilonhar', instagram: 'https://instagram.com/epsilonhar', street: 'Storgatan 11', postcode: '81130',
  city: 'Sandviken', lat: 60.6201, lon: 16.7701, kind: 'salon', ...extra });

test('a new OSM node id with the same phone does not rebuild a slimmed block row', async () => {
  clean();
  const id = await slimBlock();
  const slim = row(id), n = count();
  const imp = await call('import', { area: 'Sandviken', leads: [osm()] });
  assert.equal(imp.status, 200);
  assert.equal(imp.body.added, 0, 'no new row: ' + JSON.stringify(imp.body));
  assert.equal(imp.body.blocked, 1, 'counted as held back by a block row');
  assert.equal(count(), n);
  assert.equal(db.prepare("SELECT count(*) n FROM leads WHERE street IS NOT NULL OR facebook IS NOT NULL").get().n, 0, 'no address or links back');
  assert.deepEqual(row(id), slim, 'the block row is left as it is');
});

test('a new OSM node id with the same name + ort (no phone in OSM) is held back too', async () => {
  clean();
  const id = await slimBlock();
  const n = count();
  const imp = await call('import', { area: 'Sandviken', leads: [osm({ source_id: 'node/9702', phone: null })] });
  assert.equal(imp.body.added, 0, JSON.stringify(imp.body));
  assert.equal(imp.body.blocked, 1);
  assert.equal(count(), n);
  // Another spelling the same name folds to (case, å -> a): still the same salon.
  const imp2 = await call('import', { area: 'Sandviken', leads: [osm({ source_id: 'node/9703', phone: null, name: 'EPSILON HÅR AB' })] });
  assert.equal(imp2.body.added, 0, JSON.stringify(imp2.body));
  assert.equal(count(), n);
  assert.ok(row(id).do_not_call);
});

test('every kind of block row holds a new node id back: "fel i listan", "har hemsida", "ring inte"', async () => {
  for (const [i, extra] of [{ wrong_reason: 'closed' }, { outcome: 'has_site' }, { do_not_call: 1 }, { outcome: 'not_interested' }].entries()) {
    clean();
    addLead({ source_id: 'node/71' + i, ...extra });
    const imp = await call('import', { area: 'Sandviken', leads: [osm({ source_id: 'node/98' + i })] });
    assert.equal(imp.body.added, 0, JSON.stringify(extra) + ' ' + JSON.stringify(imp.body));
    assert.equal(count(), 1);
  }
});

test('a Google block row (hashed name, no phone stored) holds back the same name in its area', async () => {
  clean();
  db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, has_phone, area, kind, chain, do_not_call, outcome)
    VALUES ('google', 'ChIJepsilonEpsilon1', '', ?, 1, 'Sandviken', 'salon', 0, 1, 'no_contact')`).run(gkey('epsilon har ab'));
  const imp = await call('import', { area: 'Sandviken', leads: [osm({ phone: null })] });
  assert.equal(imp.body.added, 0, JSON.stringify(imp.body));
  assert.equal(count(), 1);
});

test('a manual add of a salon that said no is refused (same phone, or same name + ort)', async () => {
  clean();
  const id = await slimBlock();
  const slim = row(id), n = count();
  const r1 = await call('leads', { name: 'Salong Epsilon', phone: '0263333333', city: 'Sandviken', street: 'Storgatan 11' });
  assert.equal(r1.status, 409, JSON.stringify(r1.body));
  assert.match(r1.body.error, /spärr|nej/i);
  const r2 = await call('leads', { name: 'Epsilon Hår AB', city: 'Sandviken' });
  assert.equal(r2.status, 409, JSON.stringify(r2.body));
  assert.equal(count(), n, 'no new row');
  assert.deepEqual(row(id), slim);
});

test('the same node id of a block row still counts as existing and is left as it is', async () => {
  clean();
  const id = await slimBlock();
  const slim = row(id);
  const imp = await call('import', { area: 'Sandviken', leads: [osm({ source_id: 'node/701' })] });
  assert.equal(imp.body.added, 0);
  assert.equal(imp.body.existing, 1, JSON.stringify(imp.body));
  assert.equal(imp.body.blocked, undefined);
  assert.deepEqual(row(id), slim);
});

test('controls: a new salon, the same name in another town, and an ordinary (not blocked) lead are not held back', async () => {
  clean();
  await slimBlock();
  const n = count();
  const imp = await call('import', { area: 'Sandviken', leads: [
    osm({ source_id: 'node/9801', name: 'Zeta Frisör', phone: '026-444 44 44' }),                      // ordinary new salon
    osm({ source_id: 'node/9802', phone: null, city: 'Gävle' }),                                       // same name, other town
  ] });
  assert.equal(imp.body.added, 2, JSON.stringify(imp.body));
  assert.equal(imp.body.blocked, undefined);
  assert.equal(count(), n + 2);
  const z = db.prepare("SELECT * FROM leads WHERE source_id = 'node/9801'").get();
  assert.equal(z.phone, '+46264444444');
  assert.equal(z.street, 'Storgatan 11');
  // Manual add of an ordinary salon still works.
  const m = await call('leads', { name: 'Eta Klipp', phone: '026-555 55 55', city: 'Sandviken' });
  assert.equal(m.status, 200, JSON.stringify(m.body));
  assert.ok(m.body.lead && m.body.lead.id);
  assert.equal(count(), n + 3);
  // An ordinary lead with the same phone is not a block row: the import behaves as before (no new check on it).
  clean();
  addLead({ source_id: 'node/702' });
  const imp2 = await call('import', { area: 'Sandviken', leads: [osm({ source_id: 'node/9803' })] });
  assert.equal(imp2.body.blocked, undefined);
  assert.equal(imp2.body.added, 1, 'unchanged behaviour for non-block rows: ' + JSON.stringify(imp2.body));
});
