// Review of EW-D1-BUDGET (commit 04f0e9b, 2026-12-24): reproduction tests for what the cold review found.
// R1: a company whose own website check can never fit in one invocation (Workers counts every redirect hop as a
// subrequest, the Worker only counts its fetch() calls) hit the platform's "Too many subrequests." on every tick. The
// check stopped without a verdict, so the refill's verify step took the same company first on every tick and never got
// to the ones after it: the night refill stalled on one company. Made-up companies only.
// Run: node --test tests/d1budget-review.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './testgap-world.mjs';

const w = await makeWorld();
const { db } = w;

// The platform: 50 subrequests per invocation. Hosts with 'omdir' in the name redirect 4 times before they answer
// (5 subrequests per fetch() call); the rest cost 1. Every website guess breaks the connection (and is tried again).
let used = 0;
const base = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url && url.url || url));
  const site = /\.(se|nu|com)$/.test(u.host) && !/enkelwebben\.se$/.test(u.host);
  used += site && /omdir/.test(u.host) ? 5 : 1;
  if (used > 50) throw new Error('Too many subrequests.');
  if (site) throw new TypeError('connection reset (test)');
  return base(url, init);
};
const tick = iso => { used = 0; return w.tick(iso); };

test('R1: a check that never fits one invocation does not stall the night refill on that company', async () => {
  db.prepare('INSERT OR REPLACE INTO outreach_settings (id, json) VALUES (1, ?)').run('{}');
  const day = '2027-01-19';
  db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES (?, '0')").run('outreach_plan_' + day);   // the day is planned: no sends
  const a = w.addLead('5591000001', 'Salong Omdirigering AB', 'info@omdirigering.se', 'salon', 99);   // checked first (score)
  const b = w.addLead('5591000002', 'Salong Bravo AB', 'info@bravo-test.se', 'salon', 50);
  for (let i = 0; i < 6; i++) await tick(`${day}T00:${String(30 + 5 * i).padStart(2, '0')}:00Z`);   // 01:30-01:55 Stockholm
  const rows = db.prepare('SELECT id, web_checked_at, web_status, web_info FROM leads WHERE id IN (?, ?)').all(a, b);
  const A = rows.find(r => r.id === a), B = rows.find(r => r.id === b);
  assert.ok(B.web_checked_at, 'the company after it was checked: ' + JSON.stringify(rows));
  assert.ok(A.web_checked_at, 'the company that never fits gets set aside');
  assert.equal(A.web_status, 'unchecked', 'set aside as unchecked (a human looks), never "none" = no website');
  assert.ok(!/subrequests/i.test(A.web_info || ''), 'the platform text is not stored as a verdict');
});
