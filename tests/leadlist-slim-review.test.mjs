// Cold review of EW-LEADLIST-SLIM (2026-12-24): its three LOW findings, each red on f7ce6dd and green after the fix.
//  1. the gate on the wire fails closed: only a string or an explicit null leaves leadList, and listRows makes nothing else
//     a gate field (undefined, a hole, true, 0 ... would otherwise read as "nothing stops it");
//  2. a late GET leads/<id> (ensureFull) never puts an older snapshot over a newer row from a save;
//  3. the call card shows a failed full fetch with a way on to the next lead in the queue.
// Made-up companies; no network. Run: node --test tests/leadlist-slim-review.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { listRows } from './lead-list.mjs';

const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };
const fnSrc = name => grab(new RegExp(`\\n(?:async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\r?\\n\\}(?=\\r?\\n)`)).trim();
const line = re => grab(re);

const COLS = ['id', 'source', 'source_id', 'has_phone', 'name', 'phone', 'phone_display', 'email', 'website', 'street', 'city', 'area',
  'kind', 'chain', 'chain_reason', 'web_status', 'web_url', 'web_info', 'web_checked_at', 'has_bokadirekt', 'score', 'reviewed', 'answered',
  'interested', 'email_ok', 'ordered', 'package', 'do_not_call', 'wrong_reason', 'notes', 'follow_up', 'attempts', 'last_call', 'outcome',
  'emailed', 'org_nr', 'google_checked_at', 'updated_at', 'gate'];
const full = { id: 7, source: 'scb', source_id: 's7', has_phone: 0, name: 'Testsalong AB', phone: null, phone_display: null, email: 'info@testsalong.se',
  website: null, street: 'Gatan 1', city: 'Uppsala', area: 'Uppsala', kind: 'salon', chain: 0, chain_reason: null, web_status: 'none', web_url: null,
  web_info: null, web_checked_at: '2026-12-20 10:00:00', has_bokadirekt: null, score: 80, reviewed: 0, answered: 0, interested: 0, email_ok: 0,
  ordered: 0, package: null, do_not_call: 0, wrong_reason: null, notes: null, follow_up: null, attempts: 0, last_call: null, outcome: null,
  emailed: null, org_nr: '5593000007', google_checked_at: null, updated_at: '2026-12-20 10:00:00', why: 'Ingen hemsida', unsure: null, gate: null };

const page = api => new Function('api', `
  const S = { leads: [], byId: new Map(), live: new Map() };
  ${line(/const EMAIL_RE = [^\r\n]*/)}
  ${line(/const FIRST_WEB = [^\r\n]*/)}
  ${line(/const firstMail = l => [\s\S]*?;\r?\n/)}
  ${fnSrc('hydrate')}\n${fnSrc('putLead')}\n${fnSrc('ensureFull')}\n${line(/function setLeads\(list\) [^\r\n]*/)}
  return { S, ensureFull, putLead, setLeads, firstMail };`)(api);

// Finding 2 (LOW): ensureFull puts whatever GET leads/<id> answers, even when a save answered with a newer row while the
// GET was out. Oliver opens the company from "Nya att mejla" and ticks "Skickat" (or the drawer opens after a tick whose
// GET read D1 before the UPDATE): the older snapshot lands last and the company is back in "Nya att mejla" with
// "Skriv mejl", although it was mailed. Base had no per-open fetch, so this race is new.
test('a late full-lead fetch does not overwrite a newer row from a save', async () => {
  let answer;
  const P = page(() => new Promise(r => { answer = r; }));
  P.setLeads(listRows({ cols: COLS, rows: [COLS.map(c => full[c])] }));
  const slim = P.S.byId.get(7);
  assert.equal(P.firstMail(slim), true, 'precondition: listed under Nya att mejla');
  const opening = P.ensureFull(slim);                                    // drawer opens: GET leads/7 is out (D1 read before the tick)
  P.putLead({ ...full, emailed: '2026-12-24', updated_at: '2026-12-24 09:00:00' });   // save() of "Skickat" answers first
  answer({ lead: { ...full } });                                         // the GET answers last, with the snapshot from before the tick
  await opening;
  const now = P.S.byId.get(7);
  assert.equal(now.emailed, '2026-12-24', 'the newer saved row is kept');
  assert.equal(P.firstMail(now), false, 'a mailed company is not offered for a first mail again');
});

// Finding 1 (LOW, hardening): the wire format can no longer say "no gate". In the old object rows an undefined gate was
// dropped by JSON and read as "missing" (blocked); in array rows JSON writes undefined as null, which the page reads as
// "nothing stops it". Today gateListRows never yields undefined, so this is not reachable, but any future gate path that
// returns undefined (or a hole in the gates array) would fail open in the admin list. leadList should send only a string,
// null or false (anything else -> false). This runs worker.js's own leadList with a gate answer of undefined.
const wsrc = readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8');
const wfn = name => { const m = wsrc.match(new RegExp(`\\n(?:async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\r?\\n\\}(?=\\r?\\n)`)); assert.ok(m, 'worker code moved: ' + name); return m[0].trim(); };
test('an undefined gate answer never reaches the page as clear', async () => {
  const P = page(async () => ({}));
  const LIST_FIELDS = COLS.slice(0, -1), LIST_READ = [...LIST_FIELDS, 'norm_name', 'mail_host', 'mail_host_at'];
  const row = () => [...LIST_FIELDS.map(c => full[c]), null, null, null];
  const env = { DB: { prepare: () => ({ raw: async () => [row(), row()] }) } };
  const Q = { gateListRows: () => [undefined, , ] };                     // a gate path that answers undefined, and a hole
  const leadList = new Function('Q', 'LIST_SQL', 'LIST_FIELDS', 'LIST_READ', 'gateList', 'contactedSet', wfn('leadList') + '\nreturn leadList;')(
    Q, 'SELECT', LIST_FIELDS, LIST_READ, async () => [], async () => new Set());
  const wire = JSON.parse(JSON.stringify(await leadList(env)));          // what the Worker's json() sends
  for (const l of listRows(wire)) assert.equal(P.firstMail(l), false, 'a row without a worked-out gate is never mailable');
});

// Finding 1, the page's side: listRows keeps only a string or an explicit null as the gate; anything else gives no field.
test('listRows makes only a string or an explicit null a gate field', () => {
  const P = page(async () => ({}));
  const odd = [false, true, 0, 1, '', {}, [], undefined];
  const rows = [null, 'kedja', ...odd].map(g => [...COLS.slice(0, -1).map(c => full[c]), g]);
  rows.push(COLS.slice(0, -1).map(c => full[c]));                       // a short row: no gate at all
  const got = listRows({ cols: COLS, rows });
  assert.equal(got[0].gate, null); assert.equal(P.firstMail(got[0]), true, 'an explicit null is the only clear');
  assert.equal(got[1].gate, 'kedja'); assert.equal(P.firstMail(got[1]), false);
  for (const l of got.slice(2)) {
    assert.ok(!('gate' in l) || typeof l.gate === 'string', 'no odd gate value is kept: ' + JSON.stringify(l.gate));
    assert.equal(P.firstMail(l), false, 'never mailable without a worked-out gate');
  }
});

// Finding 2, more cases: a list reload during the fetch (newer row still slim: fetched again, not the old answer), the row
// gone meanwhile (an error, nothing put back), and two fetches of the same row at once (the second does not put again).
test('ensureFull: reload, delete and a double open during the fetch', async () => {
  const waits = [];
  const P = page(path => new Promise(r => waits.push({ path, r })));
  const rowsOf = over => listRows({ cols: COLS, rows: [COLS.map(c => (c in over ? over : full)[c])] });
  P.setLeads(rowsOf({}));
  let opening = P.ensureFull(P.S.byId.get(7));
  P.setLeads(rowsOf({ ...full, emailed: '2026-12-24' }));                // the list reloads while the GET is out
  waits.shift().r({ lead: { ...full } });                                // the old answer
  await new Promise(r => setTimeout(r, 0));
  assert.equal(waits.length, 1, 'the newer slim row is fetched again');
  waits.shift().r({ lead: { ...full, emailed: '2026-12-24' } });
  let got = await opening;
  assert.equal(got.emailed, '2026-12-24'); assert.equal(got._slim, undefined); assert.equal(P.S.byId.get(7), got);

  P.setLeads(rowsOf({}));
  opening = P.ensureFull(P.S.byId.get(7));
  P.S.leads = []; P.S.byId.delete(7);                                    // deleted in the drawer meanwhile
  waits.shift().r({ lead: { ...full } });
  await assert.rejects(opening, /Posten finns inte/);
  assert.equal(P.S.byId.has(7), false, 'a deleted row is not put back');

  P.setLeads(rowsOf({}));
  const slim = P.S.byId.get(7);
  const a = P.ensureFull(slim), b = P.ensureFull(slim);                  // the ring and the drawer at once
  waits.shift().r({ lead: { ...full, notes: 'first' } });
  const ga = await a;
  waits.shift().r({ lead: { ...full, notes: 'second, older read' } });
  assert.equal(await b, ga, 'the second fetch returns the row already there');
  assert.equal(P.S.byId.get(7).notes, 'first');
});

// Finding 3: renderRing with a failing full fetch (a 404 after the nightly cleanup deleted the row). The page's own
// renderRing, fullFailCard and nextLead run on a small fake DOM.
const RING = names => names.map(fnSrc).join('\n');
function el(tag, attrs, ...kids) {
  const e = { tag, attrs: attrs || {}, kids: [], parent: null,
    get isConnected() { let p = this; while (p.parent) p = p.parent; return p.root === true; },
    get text() { return this.kids.map(k => typeof k === 'string' ? k : k.text).join(''); },
    set textContent(v) { this.kids = [String(v)]; },
    replaceChildren(...ks) { this.kids = []; for (const k of ks.flat()) if (k != null && k !== false) { if (typeof k === 'object') k.parent = this; this.kids.push(k); } },
    replaceWith(n) { const i = this.parent.kids.indexOf(this); n.parent = this.parent; this.parent.kids[i] = n; this.parent = null; },
    all(pred, out = []) { if (pred(this)) out.push(this); for (const k of this.kids) if (typeof k === 'object') k.all(pred, out); return out; } };
  e.replaceChildren(...kids.map(k => typeof k === 'number' ? String(k) : k));
  return e;
}
test('a call card whose full fetch fails shows the error and a way on to the next lead', async () => {
  const body = el('div'); body.root = true;
  const leads = [{ id: 1, name: 'Borta AB', area: 'Uppsala', _slim: true, phone: '1' }, { id: 2, name: 'Nästa AB', area: 'Uppsala', _slim: true, phone: '2' }];
  const fetched = [];
  const S = { view: 'ring', ringId: null, skipped: new Set(), keepRing: false, leads, byId: new Map(leads.map(l => [l.id, l])) };
  const R = new Function('S', 'body', 'h', 'fetched', `
    const $ = () => body, window = { scrollTo() {} }, nm = l => l.name, icon = () => h('span', {}), callable = () => true;
    const queue = () => S.leads, gAreaBar = () => null, updateRingCount = () => {}, queueSide = () => null, callCard = () => h('article', {}, 'call card');
    const ensureFull = l => { fetched.push(l.id); return l.id === 1 ? Promise.reject(new Error('Posten finns inte.')) : new Promise(() => {}); };
    ${RING(['renderRing', 'fullFailCard', 'nextLead'])}
    return { renderRing };`)(S, body, el, fetched);
  R.renderRing();
  assert.match(body.text, /Hämtar posten/);
  await new Promise(r => setTimeout(r, 0));
  assert.match(body.text, /Kunde inte hämta posten: Posten finns inte\./, 'the error is shown');
  const next = body.all(n => n.tag === 'button' && /Nästa i kön/.test(n.text))[0];
  assert.ok(next, 'a button on to the next lead');
  next.attrs.onclick();
  assert.equal(S.ringId, 2, 'the next lead in the queue is up');
  assert.ok(S.skipped.has(1), 'the failed one is skipped (it can be shown again from the empty card)');
  assert.deepEqual(fetched, [1, 2], 'and its full lead is being fetched');
  assert.match(body.text, /Hämtar posten/);
});
