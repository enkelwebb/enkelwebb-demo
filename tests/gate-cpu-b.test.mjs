// EW-GATE-CPU-b (2026-12-23): the admin's lead list runs the send gate (staticGate) only for rows whose own flags let them
// into 'Nya att mejla' (sequence.js gateShown); the drawer asks GET leads/<id>/gate for any other SCB row that was never
// mailed. These tests hold the admin's visible behaviour to what it was at 98705b9:
//  1. every row the list gates gets exactly staticGate's answer; the 'Nya att mejla' set (admin.html firstMail, taken from
//     the page) is the same as with the old loop, over a matrix of every flag combination;
//  2. gateShown is never narrower than firstMail (a row firstMail could list always carries its gate);
//  3. the drawer's own request gives the old loop's answer for every row, and the page asks it and shows it;
//  4. a new spärrlista row wins at once: the next lead list and the next drawer request both hold the company (no cache).
// Made-up companies; SQLite as D1; no network.
// Run: node --test tests/gate-cpu-b.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Q from '../src/sequence.js';
import * as S from '../src/suppress.js';
import { makeWorld } from './testgap-world.mjs';
import { listRows } from './lead-list.mjs';   // the admin's own decoder of GET leads (EW-LEADLIST-SLIM)

const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };
const firstMail = new Function(`${grab(/const EMAIL_RE = [^\r\n]*/)}\n${grab(/const FIRST_WEB = [^\r\n]*/)}\n${grab(/const firstMail = l => [\s\S]*?;\r?\n/)}\nreturn firstMail;`)();
const oldLoop = (rows, ctx) => { for (const r of rows) r.gate = r.source === 'scb' && !r.emailed ? Q.staticGate(r, ctx) : null; return rows; };

function org(i, pre = '559') {
  const base = pre + String(100000 + i).padStart(6, '0');
  let s = 0; for (let j = 0; j < 9; j++) { const d = +base[j] * (j % 2 ? 1 : 2); s += d > 9 ? d - 9 : d; }
  return base + ((10 - s % 10) % 10);
}
// Every lead flag the admin's firstMail or the gate reads, crossed with addresses and names that pass or stop the gate.
const FLAGS = { emailed: [null, '', '2026-12-20'], email_ok: [0, 1, null], interested: [0, 1], ordered: [0, 1], do_not_call: [0, 1, null],
  chain: [0, 1], wrong_reason: [null, '', 'has_site'], outcome: [null, '', 'not_interested'],
  web_status: ['none', 'bokadirekt', 'booking', 'social', 'dead', 'parked', 'own', 'possible', 'unchecked', null], source: ['scb', 'google', 'manual'] };
const MAILS = ['info@firma-{i}.se', 'anna.svensson@firma-{i}.se', 'salong{i}@gmail.com', '', null, 'info@nej-dom.se', 'bad address', 'info@sent-{i}.se'];
const NAMES = ['Salong {i} AB', 'TNT Säkerhet {i} AB', 'Aurora Event {i} AB'];
function matrix() {
  const rows = []; let i = 0;
  const keys = Object.keys(FLAGS);
  // One flag at a time off the clean row (all values), plus pairs on a stride, times every address and name.
  const clean = { emailed: null, email_ok: 0, interested: 0, ordered: 0, do_not_call: 0, chain: 0, wrong_reason: null, outcome: null, web_status: 'none', source: 'scb' };
  const variants = [clean];
  for (const k of keys) for (const v of FLAGS[k]) variants.push({ ...clean, [k]: v });
  for (let a = 0; a < keys.length; a++) for (let b = a + 1; b < keys.length; b++)
    for (const va of FLAGS[keys[a]]) for (const vb of FLAGS[keys[b]]) variants.push({ ...clean, [keys[a]]: va, [keys[b]]: vb });
  for (const v of variants) for (const m of MAILS) for (const nm of NAMES) {
    i++;
    rows.push({ id: i, ...v, org_nr: i % 17 ? org(i) : org(i, '850'), name: nm.replace('{i}', i), norm_name: 'salong ' + i,
      kind: nm.startsWith('TNT') ? 'trades' : 'salon', email: m && m.replace('{i}', i), website: i % 3 ? '' : `https://www.firma-${i}.se/`,
      mail_host: i % 29 ? 'mx' : 'none', mail_host_at: '2026-12-20 10:00:00' });
  }
  return rows;
}
const ctxOf = rows => ({
  blocklist: Object.freeze([{ kind: 'domain', pattern: 'nej-dom.se' }, ...S.asGate([{ kind: 'org', key: org(40) }, { kind: 'domain', key: 'firma-90.se' }])]),
  contacted: new Set(rows.filter(r => r.email && r.email.startsWith('info@sent-')).map(r => r.email)), now: new Date('2026-12-23T21:00:00Z') });

test('same answers for every row the list gates, and the same Nya att mejla set, over every flag combination', () => {
  const base = matrix(), ctx = ctxOf(base);
  const before = oldLoop(base.map(r => ({ ...r })), ctx), after = Q.gateLeadRows(base.map(r => ({ ...r })), ctx);
  let gated = 0, lazy = 0;
  for (let i = 0; i < base.length; i++) {
    const b = before[i], a = after[i];
    if ('gate' in a) { assert.equal(a.gate, b.gate, `row ${a.id}`); if (Q.gateShown(a)) gated++; }
    else { assert.ok(a.source === 'scb' && !a.emailed && !Q.gateShown(a), `row ${a.id} lost its gate`); lazy++; }
  }
  const ids = rows => rows.filter(firstMail).map(r => r.id);
  assert.deepEqual(ids(after), ids(before), 'Nya att mejla lists the same companies');
  assert.ok(ids(before).length > 50 && ids(before).length < gated, 'the matrix has listed and held candidates');
  assert.ok(gated > 500 && lazy > 2000, `matrix covers both kinds (${gated} gated, ${lazy} for the drawer)`);
  // Not SCB or already mailed: null as before (the drawer asks nothing for them).
  for (const a of after) if (a.source !== 'scb' || a.emailed) assert.equal(a.gate, null);
});

test('gateShown is never narrower than firstMail: any row firstMail could list carries its gate', () => {
  for (const r of matrix()) if (firstMail({ ...r, gate: null })) assert.ok(Q.gateShown(r), `row ${r.id}`);
  // FIRST_WEB in the page and in outreach.js are the same list (gateShown reads outreach.js).
  assert.match(adm, /const FIRST_WEB = \['none', 'bokadirekt', 'booking', 'social', 'dead', 'parked'\];/);
});

test("the drawer's request gives the old answer for every row (leadGate)", () => {
  const base = matrix(), ctx = ctxOf(base), before = oldLoop(base.map(r => ({ ...r })), ctx);
  for (let i = 0; i < base.length; i++) assert.equal(Q.leadGate({ ...base[i] }, ctx), before[i].gate, `row ${base[i].id}`);
});

test('the page asks for the gate of a row the list left out, and shows it in the same notice', () => {
  assert.match(adm, /const gateSlot = l\.gate === undefined && l\.source === 'scb' && !l\.emailed \?/);
  assert.match(adm, /api\('leads\/' \+ l\.id \+ '\/gate'\)/);
  assert.match(adm, /gateSlot\.replaceWith\(h\('div', \{ class: 'notice' \}, icon\('warn'\), h\('span', \{\}, 'Mejlas inte: ' \+ d\.gate\)\)\)/);
  assert.match(adm, /'Mejlas inte: ' \+ l\.gate/);
});

test('through the Worker: list and drawer route agree with the old rule, and a new spärrlista row wins at once', async () => {
  const w = await makeWorld();
  const cand = w.addLead(org(1), 'Salong Ett AB', 'info@salong-ett.se');
  const dnc = w.addLead(org(2), 'Salong Två AB', 'anna.svensson@salong-tva.se');
  w.db.prepare('UPDATE leads SET do_not_call = 1 WHERE id = ?').run(dnc);
  const own = w.addLead(org(3), 'Salong Tre AB', 'info@salong-tre.se');
  w.db.prepare("UPDATE leads SET web_status = 'own' WHERE id = ?").run(own);
  const mailed = w.addLead(org(4), 'Salong Fyra AB', 'info@salong-fyra.se');
  w.db.prepare("UPDATE leads SET emailed = '2026-12-20' WHERE id = ?").run(mailed);
  const list = async () => new Map(listRows(await (await w.admin('leads')).json()).map(l => [l.id, l]));
  const gate = async id => { const r = await w.admin(`leads/${id}/gate`); assert.equal(r.status, 200); return (await r.json()).gate; };

  let L = await list();
  assert.equal(L.get(cand).gate, null, 'candidate passes, gate worked out in the list');
  assert.ok(!('gate' in L.get(dnc)) && !('gate' in L.get(own)), 'rows outside Nya att mejla: left to the drawer');
  assert.equal(L.get(mailed).gate, null);
  assert.equal(await gate(dnc), 'personlig e-postadress (bara allmänna företagsadresser)', 'drawer shows the same line as before');
  assert.equal(await gate(own), null);
  assert.equal(await gate(mailed), null);
  assert.equal(await gate(cand), null);

  // A nej tack on the domain: the very next list and drawer request hold both companies.
  w.db.prepare("INSERT INTO suppress (kind, key, reason) VALUES ('domain', 'salong-ett.se', 'optout'), ('org', ?, 'optout')").run(org(3));
  L = await list();
  assert.equal(L.get(cand).gate, 'nej tack sparat (domän)');
  assert.equal(firstMail(L.get(cand)), false, 'gone from Nya att mejla at once');
  assert.equal(await gate(cand), 'nej tack sparat (domän)');
  assert.equal(await gate(own), 'nej tack sparat (org.nr)');
  // A blocklist row too (same list, other table).
  const four = w.addLead(org(5), 'Salong Fem AB', 'info@salong-fem.se');
  assert.equal((await list()).get(four).gate, null);
  w.db.prepare("INSERT INTO blocklist (pattern, kind, note) VALUES ('salong-fem.se', 'domain', 't')").run();
  assert.equal((await list()).get(four).gate, 'spärrad domän');
  assert.equal(await gate(four), 'spärrad domän');

  assert.equal((await w.admin('leads/999999/gate')).status, 404);
  const anon = await w.worker.fetch(new Request('https://enkelwebben.se/api/admin/leads/' + cand + '/gate'), w.env, {});
  assert.equal(anon.status, 401, 'admin only');
});
