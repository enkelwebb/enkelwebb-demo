// EW-LEADLIST-SLIM (2026-12-23): the admin's lead list (GET /api/admin/leads) sends only the columns the list, its counts,
// filters, search and mail cards read, as rows without keys ({ cols, rows }); the drawer and the call card fetch the whole
// lead (GET leads/<id>). JSON of 5 000 full rows alone was 14.5 ms against Workers Free's 10 ms CPU.
// The danger is a field the page needs that the list no longer sends: a guard that reads it would see undefined. So:
//  1. the list's columns are exactly the agreed ones, and no big field (why, unsure, full web_info ...) is in the answer;
//  2. every lead field admin.html reads outside the drawer and the call card is in the list (read from the page's code);
//  3. slim and full rows give the same answers: firstMail, every list filter, the web badge, hasCallInfo, callable;
//  4. the spärr fails closed: gateListRows refuses a list without any column the gate reads (checked against what
//     staticGate really reads), and a row without a worked-out gate is never mailable;
//  5. a name on the spärrlista holds the company in the admin list too (norm_name; before, the list gate never saw it);
//  6. the drawer gets the whole lead, and openDrawer fetches it before it draws.
// Made-up companies; SQLite as D1; no network. Run: node --test tests/leadlist-slim.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeWorld } from './testgap-world.mjs';
import { listRows } from './lead-list.mjs';
import * as Q from '../src/sequence.js';
import * as SUP from '../src/suppress.js';

const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const script = adm.slice(adm.indexOf('<script>'), adm.lastIndexOf('</script>'));
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };
const fnSrc = name => grab(new RegExp(`\\n(?:async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\r?\\n\\}(?=\\r?\\n)`)).trim();
const line = re => grab(re);
// The page's own rules, taken from admin.html.
const P = new Function(`
  const h = (tag, attrs, ...kids) => ({ tag, cls: attrs && attrs.class, title: attrs && attrs.title, text: kids.flat().join('') });
  ${line(/const WEB_LABEL = [\s\S]*?\};/)}
  ${line(/const WEB_TONE = [^\r\n]*/)}
  ${line(/const EMAIL_RE = [^\r\n]*/)}
  ${line(/const FIRST_WEB = [^\r\n]*/)}
  ${line(/const firstMail = l => [\s\S]*?;\r?\n/)}
  ${line(/const toEmail = [^\r\n]*/)}
  ${line(/const noOutcome = [^\r\n]*/)}
  ${line(/const hasCallInfo = [^\r\n]*/)}
  ${line(/function callable\(l\) [^\r\n]*/)}
  ${line(/function webInfo\(l\) [^\r\n]*/)}
  ${fnSrc('webBadge')}
  ${fnSrc('listFilter')}
  return { firstMail, toEmail, noOutcome, hasCallInfo, callable, webBadge, listFilter };`)();
const FILTERS = [...grab(/function listFilter\(l, f\) \{[\s\S]*?\n\}/).matchAll(/case '(\w+)'/g)].map(m => m[1]).concat('all');

const LIST_COLS = ['id', 'source', 'source_id', 'has_phone', 'name', 'phone', 'phone_display', 'email', 'website', 'street', 'city', 'area',
  'kind', 'chain', 'chain_reason', 'web_status', 'web_url', 'web_info', 'web_checked_at', 'has_bokadirekt', 'score', 'reviewed', 'answered',
  'interested', 'email_ok', 'ordered', 'package', 'do_not_call', 'wrong_reason', 'notes', 'follow_up', 'attempts', 'last_call', 'outcome',
  'emailed', 'org_nr', 'google_checked_at', 'updated_at', 'gate'];

function org(i) {
  const base = '559' + String(300000 + i).padStart(6, '0');
  let s = 0; for (let j = 0; j < 9; j++) { const d = +base[j] * (j % 2 ? 1 : 2); s += d > 9 ? d - 9 : d; }
  return base + ((10 - s % 10) % 10);
}
const BIG = { why: 'Ingen egen hemsida hittad; e-post i SCB; aktiebolag WHY-TEXT', unsure: 'Osäker träff UNSURE-TEXT', postcode: '80320',
  bokadirekt_url: 'https://www.bokadirekt.se/places/x-BD-URL', facebook: 'https://facebook.com/FB-URL', instagram: 'https://instagram.com/IG-URL',
  lat: 60.6749, lon: 17.1413, place_id: 'PLACE-ID-X', created_at: '2026-12-01 03:00:00' };
const INFOS = [
  ['ok', { title: 'TITLE-TEXT Salong', builder: 'WordPress', viewport: false, year: 2015, guessed: ['a.se', 'b.se'], guessedFrom: 'a.se' }],
  ['ok', { title: 'Ny sida', viewport: true, year: 2025 }],
  ['ok', { viewport: true }],
  ['ok', 'not json {'],
  ['ok', null],
  ['booking', { platform: 'Timma', tried: ['https://x.se/'] }],
  ['booking', {}],
  ['none', { tried: ['https://www.firma.se/'], status: 0, error: 'fetch failed' }],
  ['bokadirekt', null], ['social', { platform: 'Facebook' }], ['dead', { status: 500 }], ['parked', { title: 'Domänen är parkerad' }],
  ['possible', { title: 'Kanske', viewport: false }], ['unchecked', null],
];
// A varied pool: every web status and web_info shape, every flag the list filters on, held and free companies, other sources.
function seed(w, from = 0) {
  if (!from) {
    w.db.prepare("INSERT INTO blocklist (pattern, kind, note) VALUES ('spärrad-firma.se', 'domain', 't'), ('salong namnspärr', 'name', 't')").run();
    w.db.prepare("INSERT INTO suppress (kind, key, reason) VALUES ('org', ?, 'optout')").run(org(7));
  }
  const add = r => { const k = Object.keys(r); w.db.prepare(`INSERT INTO leads (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`).run(...Object.values(r)); };
  const flags = [{}, { emailed: '2026-12-20' }, { email_ok: 1 }, { interested: 1, email_ok: 1 }, { ordered: 1, interested: 1, package: 'grund' },
    { do_not_call: 1, outcome: 'no_contact' }, { chain: 1, chain_reason: 'Kedja: 3 orter' }, { wrong_reason: 'has_site', outcome: 'has_site' },
    { outcome: 'not_interested', answered: 1 }, { answered: 1 }, { attempts: 2, last_call: '2026-12-20 09:00:00' }, { follow_up: '2026-12-22' },
    { notes: 'Ringer tillbaka NOTE-TEXT' }, { reviewed: 1, has_bokadirekt: 1 }, { has_bokadirekt: 0 }];
  const names = ['Salong Fin AB', 'Elektriker Öberg AB', 'Salong Namnspärr', 'Hårstudio Ängen AB', 'Café Hörnet AB'];
  const mails = (i) => [`info@salong-${i}.se`, `anna.svensson@salong-${i}.se`, 'info@spärrad-firma.se', `salong${i}@gmail.com`, '', `INFO@Salong-${i}.SE `][i % 6];
  const fresh = new Date(Date.now() - 3600000).toISOString().slice(0, 19).replace('T', ' ');
  let i = from;
  for (const src of ['scb', 'scb', 'scb', 'google', 'manual']) for (const [status, info] of INFOS) for (const f of flags) {
    i++;
    const name = names[i % names.length];
    add({ source: src, source_id: 's' + i, name: src === 'google' ? '' : name, norm_name: name.toLowerCase(), email: mails(i),
      website: i % 2 ? `https://www.salong-${i}.se/` : null, street: 'Storgatan ' + i, city: 'Gävle', area: 'Gävle',
      kind: name.startsWith('Elektriker') ? 'trades' : 'salon', web_status: status,
      web_url: status === 'none' || status === 'unchecked' ? null : `https://www.salong-${i}.se/`,
      web_info: info == null ? null : typeof info === 'string' ? info : JSON.stringify(info), web_checked_at: status === 'unchecked' ? null : '2026-12-21 10:00:00',
      score: 40 + i % 60, org_nr: src === 'manual' ? null : org(i % 9 === 0 ? 7 : i), has_phone: 1, phone: '+4626' + (100000 + i), phone_display: '026-' + (100000 + i),
      why: BIG.why, unsure: i % 4 ? null : BIG.unsure, postcode: BIG.postcode, bokadirekt_url: BIG.bokadirekt_url, facebook: BIG.facebook, instagram: BIG.instagram,
      lat: BIG.lat, lon: BIG.lon, place_id: src === 'scb' ? BIG.place_id : null, created_at: BIG.created_at,
      chain: 0, emailed: null, email_ok: 0, interested: 0, ordered: 0, do_not_call: 0, attempts: 0, answered: 0, reviewed: 0, ...f,
      mail_host: i % 7 === 0 ? 'none' : 'mx', mail_host_at: i % 7 === 0 ? fresh : '2026-12-20 10:00:00', google_checked_at: i % 5 === 0 ? '2026-12-21 11:00:00' : null });
  }
  return i;
}
async function lists() {
  const w = await makeWorld();
  const n = seed(w);
  const res = await w.admin('leads');
  assert.equal(res.status, 200);
  const raw = await res.text();
  const d = JSON.parse(raw);
  const slim = listRows(d);
  assert.equal(slim.length, n);
  const full = new Map();
  for (const l of slim) {
    const r = await w.admin('leads/' + l.id);
    assert.equal(r.status, 200);
    full.set(l.id, (await r.json()).lead);
  }
  return { w, d, raw, slim, full };
}

test('the list sends only the list columns, as rows without keys, and none of the big fields', async () => {
  const { d, raw, slim } = await lists();
  assert.deepEqual(d.cols, LIST_COLS);
  assert.ok(Array.isArray(d.rows) && d.rows.every(a => Array.isArray(a) && a.length === LIST_COLS.length), 'every row an array of cols.length');
  assert.equal(d.leads, undefined, 'no keyed rows');
  for (const s of ['WHY-TEXT', 'UNSURE-TEXT', 'BD-URL', 'FB-URL', 'IG-URL', 'PLACE-ID-X', 'TITLE-TEXT', 'guessed', 'fetch failed', '80320', '60.6749',
    '2026-12-01 03:00:00', '"mx"', 'salong namnspärr']) assert.ok(!raw.includes(s), 'not in the list: ' + s);
  // web_info: only platform/viewport/year, only for 'booking' and 'ok' (the only badges that read it).
  for (const l of slim) {
    if (l.web_status !== 'booking' && l.web_status !== 'ok') assert.equal(l.web_info, null, 'no web_info for ' + l.web_status);
    else if (l.web_info != null) assert.deepEqual(Object.keys(JSON.parse(l.web_info)), ['platform', 'viewport', 'year']);
  }
  assert.ok(slim.every(l => l._slim === true), 'rows marked _slim (the drawer fetches the whole lead)');
});

test('every lead field the page reads outside the drawer and the call card is in the list', async () => {
  const { full } = await lists();
  const leadCols = new Set(Object.keys(full.values().next().value));
  // The drawer and the call cards work on the whole lead (openDrawer / renderRing fetch it first); links() is only theirs.
  let code = script;
  for (const name of ['drawDrawer', 'callCard', 'gFailCard', 'links']) code = code.replace(fnSrc(name), '');
  assert.deepEqual([...code.matchAll(/\blinks\(/g)].length, 0, 'links() is called only from the drawer and the call card');
  // The page's names for a lead row. The others that read a field with a lead column's name are not lead rows: places from
  // Google/OSM (p, e, t), outcome patches (p, patch, st), API answers and summary rows (d, r, c, o, v, rec, prev).
  const LEAD_VARS = ['l', 'x', 'a', 'b', 'cur', 'lead', 'l0'], NOT_LEAD = ['p', 'v', 'r', 'c', 'rec', 'st', 'patch', 'd', 't', 'e', 'prev', 'o'];
  const reads = [...code.matchAll(/\b([A-Za-z_]\w*)\.([a-z_][a-z0-9_]*)\b/g)].filter(m => leadCols.has(m[2]));
  const unknown = [...new Set(reads.map(m => m[1]).filter(v => !LEAD_VARS.includes(v) && !NOT_LEAD.includes(v)))];
  assert.deepEqual(unknown, [], 'new names read lead fields: add them to LEAD_VARS (lead rows) or NOT_LEAD');
  const read = new Set(reads.filter(m => LEAD_VARS.includes(m[1])).map(m => m[2]));
  const missing = [...read].filter(k => !LIST_COLS.includes(k));
  assert.deepEqual(missing, [], 'lead fields read on list rows but not sent in the list');
  assert.ok(read.size >= 30, `the check sees the list code (${read.size} fields)`);
  // Fields read as l[key]: the list's toggles.
  const toggles = [...grab(/const TOGGLES = [^\r\n]*/).matchAll(/\['(\w+)'/g)].map(m => m[1]);
  assert.ok(toggles.length === 5 && toggles.every(k => LIST_COLS.includes(k)), 'TOGGLES ' + toggles);
  // web_info on list rows: the page reads only platform, viewport and year from it outside the drawer.
  const infoKeys = new Set([...code.matchAll(/\binfo\.([a-zA-Z_]+)/g)].map(m => m[1]));
  assert.deepEqual([...infoKeys].sort(), ['platform', 'viewport', 'year']);
  // And the fields the page reads anywhere are all in the whole lead the drawer gets.
  const everywhere = [...script.matchAll(/\bl\.([a-z_][a-z0-9_]*)\b/g)].map(m => m[1]);
  for (const k of ['why', 'unsure', 'bokadirekt_url', 'place_id', 'created_at', 'postcode', 'web_info']) assert.ok(everywhere.includes(k) && leadCols.has(k), k);
});

test('slim and full rows give the same answers: Nya att mejla, every filter, the web badge, the call info', async () => {
  const { slim, full } = await lists();
  let mailable = 0, held = 0;
  for (const s of slim) {
    const f = full.get(s.id);
    for (const k of Object.keys(s)) if (!['_slim', 'gate', 'web_info'].includes(k)) assert.deepEqual(s[k], f[k], `lead ${s.id} ${k}`);
    if (s.gate !== undefined) assert.equal(s.gate, f.gate, `lead ${s.id} gate`);
    else assert.ok(f.source === 'scb' && !f.emailed && !Q.gateShown(f), `lead ${s.id}: no gate only where the list leaves it out`);
    assert.equal(P.firstMail(s), P.firstMail(f), `lead ${s.id} firstMail`);
    if (P.firstMail(s)) mailable++; else if (f.gate) held++;
    for (const k of FILTERS) assert.equal(P.listFilter(s, k), P.listFilter(f, k), `lead ${s.id} filter ${k}`);
    assert.deepEqual(P.webBadge(s), P.webBadge(f), `lead ${s.id} web badge (${s.web_status})`);
    assert.equal(P.hasCallInfo(s), P.hasCallInfo(f));
    assert.equal(P.callable(s), P.callable(f));
  }
  assert.ok(mailable > 5 && held > 20, `the pool has both kinds (${mailable} mailable, ${held} held)`);
  assert.ok(FILTERS.length >= 15, 'all filters read from admin.html');
});

test('the spärr fails closed: a list without a gate column is refused, a row without a worked-out gate is never mailable', () => {
  const cols = [...Q.GATE_FIELDS, 'id'];
  const row = cols.map(k => ({ source: 'scb', email: 'info@salong.se', org_nr: '5593000004', web_status: 'none', name: 'Salong AB', kind: 'salon' })[k] ?? null);
  const ctx = { blocklist: Object.freeze([]), contacted: new Set(), now: new Date() };
  assert.equal(Q.gateListRows(cols, [row], ctx)[0], null, 'a complete row passes');
  for (const k of Q.GATE_FIELDS) {
    const i = cols.indexOf(k);
    assert.throws(() => Q.gateListRows(cols.filter(c => c !== k), [row.filter((_, j) => j !== i)], ctx), /lacks/, 'refused without ' + k);
  }
  // GATE_FIELDS = every field gateShown and staticGate read, on rows that go through every check.
  const seen = new Set();
  const spy = r => new Proxy(r, { get(t, k) { if (typeof k === 'string') seen.add(k); return t[k]; } });
  const list = Object.freeze([{ kind: 'domain', pattern: 'held.se' }, { kind: 'name', pattern: 'salong held' }, ...SUP.asGate([{ kind: 'org', key: '5593000012' }])]);
  const now = new Date();
  const base = { source: 'scb', org_nr: '5593000004', email: 'info@salong-a.se', website: 'https://salong-a.se/', kind: 'salon', name: 'Salong A AB', norm_name: 'salong a',
    chain: 0, emailed: null, email_ok: 0, interested: 0, ordered: 0, do_not_call: 0, wrong_reason: null, outcome: null, web_status: 'none',
    mail_host: 'none', mail_host_at: now.toISOString().slice(0, 19).replace('T', ' ') };
  for (const over of [{}, { mail_host: 'mx' }, { mail_host: null }, { name: 'Elektriker AB', kind: 'trades' }, { name: 'Café AB' }, { norm_name: 'salong held' },
    { email: 'info@held.se' }, { org_nr: '5593000012' }, { email: 'anna.svensson@x.se' }, { chain: 1 }, { email: '' }, { org_nr: '8001010000' }]) {
    const r = { ...base, ...over };
    Q.gateShown(spy(r)); Q.staticGate(spy(r), { blocklist: list, contacted: new Set(['x']), now });
  }
  const extra = [...seen].filter(k => !Q.GATE_FIELDS.includes(k));
  assert.deepEqual(extra, [], 'staticGate/gateShown read fields GATE_FIELDS lacks');
  // The page: false (not worked out) becomes no gate field; neither a missing field nor a missing gate column makes a row mailable.
  const free = ['scb', 'info@salong.se', null, 0, 0, 0, 0, 0, null, null, 'none'];
  const c = ['source', 'email', 'emailed', 'email_ok', 'interested', 'ordered', 'do_not_call', 'chain', 'wrong_reason', 'outcome', 'web_status'];
  const [open, notWorked, held] = listRows({ cols: [...c, 'gate'], rows: [[...free, null], [...free, false], [...free, 'spärrad domän']] });
  assert.equal(P.firstMail(open), true);
  assert.ok(!('gate' in notWorked) && P.firstMail(notWorked) === false, 'false: no gate field, not mailable');
  assert.equal(P.firstMail(held), false);
  assert.equal(P.firstMail(listRows({ cols: c, rows: [free] })[0]), false, 'a list without the gate column mails nobody');
});

test('a name on the spärrlista holds the company in the admin list and in the single-lead routes (norm_name)', async () => {
  const w = await makeWorld();
  const held = w.addLead(org(501), 'Salong Namnspärr', 'info@salong-501.se');
  const free = w.addLead(org(502), 'Salong Fri AB', 'info@salong-502.se');
  w.db.prepare("INSERT INTO blocklist (pattern, kind, note) VALUES ('salong namnspärr', 'name', 't')").run();
  const list = new Map(listRows(await (await w.admin('leads')).json()).map(l => [l.id, l]));
  assert.equal(list.get(held).gate, 'spärrat namn');
  assert.equal(P.firstMail(list.get(held)), false, 'not in Nya att mejla');
  assert.equal(list.get(free).gate, null);
  assert.equal((await (await w.admin('leads/' + held)).json()).lead.gate, 'spärrat namn', 'drawer row');
  assert.equal((await (await w.admin(`leads/${held}`, { notes: 'x' })).json()).lead.gate, 'spärrat namn', 'saved row');
  assert.equal((await (await w.admin(`leads/${held}/gate`)).json()).gate, 'spärrat namn', 'gate route');
});

test('the drawer gets the whole lead, and openDrawer and the call card fetch it before they draw', async () => {
  const { w, slim, full } = await lists();
  const l = slim.find(x => x.web_status === 'ok' && x.source === 'scb');
  const f = full.get(l.id);
  for (const k of ['why', 'unsure', 'postcode', 'bokadirekt_url', 'place_id', 'created_at', 'lat', 'lon', 'facebook', 'instagram', 'mail_host', 'norm_name', 'gate']) assert.ok(k in f, k);
  assert.equal(f.why, BIG.why);
  assert.ok(String(f.web_info || '').length >= String(l.web_info || '').length);
  assert.equal((await w.admin('leads/999999')).status, 404);
  // openDrawer: the whole lead first (or no drawer), then drawDrawer.
  const calls = [];
  const openWith = full => new Function('S', 'ensureFull', 'drawDrawer', 'toast', 'ensureLive', fnSrc('openDrawer') + '\nreturn openDrawer;')(
    { byId: new Map([[1, { id: 1, source: 'scb', _slim: true }], [2, { id: 2, source: 'scb' }]]), g: {}, gFail: new Map() },
    full, id => calls.push('draw ' + id), () => calls.push('toast'), async () => calls.push('live'));
  await openWith(async l => { calls.push('full ' + l.id); return { id: l.id, source: 'scb' }; })(1);
  assert.deepEqual(calls.splice(0), ['full 1', 'draw 1'], 'a list row: the whole lead first, then the drawer');
  await openWith(async () => { throw new Error('nät'); })(1);
  assert.deepEqual(calls.splice(0), ['toast'], 'a failed fetch opens no drawer');
  await openWith(async () => { calls.push('full'); })(2);
  assert.deepEqual(calls.splice(0), ['draw 2'], 'a whole lead is drawn at once');
  const rr = fnSrc('renderRing');
  assert.ok(rr.indexOf('lead._slim') > 0 && rr.indexOf('lead._slim') < rr.indexOf('callCard('), 'the call card waits for the whole lead');
  // ensureFull itself, on the page's own putLead/hydrate with a fake api: the row is replaced by the whole lead, _demo kept.
  const E = new Function('api', `const S = { leads: [], byId: new Map(), live: new Map() };
    ${fnSrc('hydrate')}\n${fnSrc('putLead')}\n${fnSrc('ensureFull')}\n${line(/function setLeads\(list\) [^\r\n]*/)}
    return { S, ensureFull, setLeads };`)(async path => ({ lead: { ...f, id: Number(path.split('/')[1]) } }));
  const row = { ...l, _demo: 'https://enkelwebben.se/demo/x' };
  E.setLeads([row]);
  const got = await E.ensureFull(row);
  assert.equal(got._slim, undefined);
  assert.equal(got.why, BIG.why);
  assert.equal(got._demo, 'https://enkelwebben.se/demo/x', 'the made demo link is kept');
  assert.equal(E.S.leads[0], got, 'the list holds the whole lead now');
  assert.equal(await E.ensureFull(got), got, 'a whole lead is not fetched again');
});

test('the list answer is much smaller than the full rows', async () => {
  const w = await makeWorld();
  seed(w); seed(w, 5000);
  const raw = await (await w.admin('leads')).text();
  const fullJson = JSON.stringify(w.db.prepare('SELECT * FROM leads').all());
  console.log(`  list ${raw.length} bytes, full rows ${fullJson.length} bytes (${(100 * raw.length / fullJson.length).toFixed(0)} %)`);
  assert.ok(raw.length < 0.5 * fullJson.length, 'at most half');
});
