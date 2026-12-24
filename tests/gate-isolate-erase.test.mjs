// EW-GATE-ISOLATE-b (2026-12-24): sequence.js gateListRows keeps each lead's own fields (org_nr, email, website, chain, kind,
// name) and the matcher's readings of them per lead id in the Worker isolate, for the next lead list. After a Radera or an
// erasure request deletes a lead, nothing of it may stay there: each full list drops the kept entries of every id that is
// not in it. What this file checks: a lead that is no longer in the list has no kept entry and none of its values can be
// reached from the cache; leads still in the list keep theirs (and their answers); a list without an id column drops
// nothing (it cannot tell who is gone). Made-up companies; no network. Run: node --test tests/gate-isolate-erase.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Q from '../src/sequence.js';
import * as S from '../src/suppress.js';

const COLS = ['id', ...Q.GATE_FIELDS];
const lead = (id, over = {}) => ({ id, source: 'scb', emailed: null, email_ok: 0, interested: 0, ordered: 0, do_not_call: 0, chain: 0,
  wrong_reason: null, outcome: null, web_status: 'none', org_nr: '55912345' + String(id % 100).padStart(2, '0'),
  email: `info@salong-${id}.se`, website: `https://www.salong-${id}.se/`, kind: 'salon', name: `Salong ${id} AB`,
  norm_name: `salong ${id}`, mail_host: 'mx', mail_host_at: '2026-12-23 10:00:00', ...over });
const row = l => COLS.map(k => l[k]);
// A block list with a domain key, so the matcher really reads (and keeps) the e-mail host and website of every row.
const ctx = { blocklist: Object.freeze(S.asGate([{ kind: 'domain', key: 'held-elsewhere.se' }])), contacted: new Set(), now: new Date('2026-12-24T03:00:00Z') };
// Every text reachable from the kept entries (own fields and readings), to look for an erased company's values.
const reachable = () => JSON.stringify(Q.ownCache.entries());

test('an erased lead leaves no kept values behind after the next list', () => {
  Q.ownCache.clear();
  const gone = lead(41, { org_nr: '5590004141', email: 'kontakt@raderad-firma.se', website: 'https://raderad-firma.se/', name: 'Raderad Firma AB' });
  const stay = [lead(7), lead(9000), lead(3)];
  assert.deepEqual(Q.gateListRows(COLS, [gone, ...stay].map(row), ctx), [null, null, null, null]);
  assert.equal(Q.ownCache.size(), 4);
  assert.ok(Q.ownCache.entry(41), 'kept while it is in the list');
  assert.match(reachable(), /raderad-firma/);
  // Radera: the next list no longer has id 41.
  assert.deepEqual(Q.gateListRows(COLS, stay.map(row), ctx), [null, null, null]);
  assert.equal(Q.ownCache.size(), 3, 'only the listed leads are kept');
  assert.equal(Q.ownCache.entry(41), undefined);
  const all = reachable();
  for (const v of ['5590004141', 'raderad-firma', 'Raderad Firma', '0004141']) assert.ok(!all.includes(v), v + ' still reachable');
  // The ones that stayed are still kept, with their values.
  for (const l of stay) assert.equal(Q.ownCache.entry(l.id).email, l.email);
});

test('dropping entries changes no answer, and a lead that comes back is worked out again', () => {
  Q.ownCache.clear();
  const a = lead(5, { email: 'anna.svensson@salong-5.se' }), b = lead(6), c = lead(8, { website: 'https://held-elsewhere.se/' });
  const want = [Q.staticGate(a, ctx), Q.staticGate(b, ctx), Q.staticGate(c, ctx)];
  assert.deepEqual(Q.gateListRows(COLS, [a, b, c].map(row), ctx), want.map(g => g || null));
  assert.deepEqual(Q.gateListRows(COLS, [b].map(row), ctx), [null]);
  assert.equal(Q.ownCache.size(), 1);
  assert.deepEqual(Q.gateListRows(COLS, [c, a, b].map(row), ctx), [want[2] || null, want[0] || null, null]);
  assert.equal(Q.ownCache.size(), 3);
  // An empty list drops everything.
  assert.deepEqual(Q.gateListRows(COLS, [], ctx), []);
  assert.equal(Q.ownCache.size(), 0);
});

test('rows the gate does not work out still keep their entry while listed; a list without ids drops nothing', () => {
  Q.ownCache.clear();
  Q.gateListRows(COLS, [lead(1), lead(2)].map(row), ctx);
  // Lead 2 was mailed meanwhile (out of 'Nya att mejla'): still in the list, so its entry may stay; lead 1 is listed as before.
  Q.gateListRows(COLS, [lead(1), lead(2, { emailed: '2026-12-24' })].map(row), ctx);
  assert.equal(Q.ownCache.size(), 2);
  // A missing block list holds every row (no gate worked out), but the listed leads are still the listed leads.
  Q.gateListRows(COLS, [lead(1)].map(row), { contacted: new Set(), now: ctx.now });
  assert.equal(Q.ownCache.size(), 1);
  // Without an id column nothing can be matched to a lead, so nothing is dropped.
  Q.gateListRows(Q.GATE_FIELDS, [Q.GATE_FIELDS.map(k => lead(99)[k])], ctx);
  assert.equal(Q.ownCache.size(), 1);
});
