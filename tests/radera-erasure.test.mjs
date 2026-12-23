// EW-RADERA-ERASURE (2026-12-23): the admin's Radera button marks an erasure. EW-SEC-b found that it never sent
// erasure: true, so a company Oliver deleted because it asked to be erased (but was never marked nej tack) kept no key
// in the lasting do-not-contact list and came back with the next SCB refill. Now the Radera panel saves the company's
// org.nr + company domain as 'erasure' unless Oliver unticks the box (a wrong row or a duplicate); a company that said
// nej tack is always saved, whatever the button sends; an erasure is never weakened; a plain Nej tack stays 'optout';
// the undo (remove the row in Varaktig spärr) works as EW-SUPPRESS defined; and only a signed-in admin can do any of it.
// The panel code is taken from src/admin.html and run on a tiny fake DOM; the server is the real Worker on SQLite as D1.
// Run: node tests/radera-erasure.test.mjs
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
console.error = () => {};

const db = new DatabaseSync(':memory:');
function stmt(sql, args = []) {
  return {
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
const SITE = 'https://enkelwebben.se';
const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };
const call = req => worker.fetch(req, env, { waitUntil() {} });

await call(new Request(SITE + '/admin'));   // schema
const login = await call(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }) }));
const cookie = login.headers.get('set-cookie').split(';')[0];
const post = async (path, body, headers = { cookie, 'x-ew': '1' }) => {
  const r = await call(new Request(SITE + '/api/admin/' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const api = async (path, body) => { const r = await post(path, body); if (r.status !== 200) throw new Error(r.body.error || 'HTTP ' + r.status); return r.body; };

let nextId = 1000;
const addLead = (o = {}) => {
  const id = nextId++;
  db.prepare(`INSERT INTO leads (id, source, source_id, name, email, org_nr, do_not_call, outcome) VALUES (?, 'scb', ?, ?, ?, ?, ?, ?)`)
    .run(id, 'scb-' + id, o.name || 'Prov ' + id + ' AB', o.email ?? null, o.org_nr ?? null, o.do_not_call ? 1 : 0, o.outcome ?? null);
  db.prepare("INSERT INTO demos (slug, lead_id, name) VALUES (?, ?, 'Prov')").run('prov-' + id, id);
  return { id, name: o.name || 'Prov ' + id + ' AB', email: o.email ?? null, org_nr: o.org_nr ?? null, do_not_call: o.do_not_call ? 1 : 0, outcome: o.outcome ?? null };
};
const supp = () => db.prepare('SELECT kind, key, reason FROM suppress ORDER BY kind, key').all().map(r => ({ ...r }));
const leadRow = id => db.prepare('SELECT id FROM leads WHERE id = ?').get(id);
const reset = () => db.exec('DELETE FROM suppress; DELETE FROM demos; DELETE FROM leads;');

// --- The admin's Radera panel, taken from src/admin.html, on a fake DOM -------------------------------------------------
const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin Radera code not found (or moved): ' + re); return m[0]; };
class FakeNode {}
class FakeEl extends FakeNode {
  constructor(tag) { super(); this.tag = tag; this.attrs = {}; this.kids = []; this.on = {}; this.hidden = false; this.checked = false; this.disabled = false; }
  setAttribute(k, v) { this.attrs[k] = v; if (k === 'checked') this.checked = true; if (k === 'disabled') this.disabled = true; if (k === 'hidden') this.hidden = true; }
  addEventListener(t, f) { this.on[t] = f; }
  // Like the real DOM: anything that is not a node becomes text (so a stray null shows as "null", as it did in Chrome).
  append(...k) { this.kids.push(...k.map(x => x instanceof FakeNode ? x : String(x))); }
  replaceChildren(...k) { this.kids = k.map(x => x instanceof FakeNode ? x : String(x)); }
  set textContent(v) { this.kids = [String(v)]; }
  get text() { return this.kids.map(k => typeof k === 'string' ? k : k instanceof FakeEl ? k.text : k.data || '').join(''); }
  scrollIntoView() {} focus() {}
  find(pred) { if (pred(this)) return this; for (const k of this.kids) if (k instanceof FakeEl) { const f = k.find(pred); if (f) return f; } return null; }
}
const fakeDoc = { createElement: t => new FakeEl(t), createTextNode: d => Object.assign(new FakeNode(), { data: d }) };
function panelKit(leads) {
  const toasts = [], sent = [];
  const S = { leads, byId: new Map(leads.map(l => [l.id, l])) };
  const make = new Function('document', 'Node', 'S', 'api', 'toast',
    `${grab(/function h\(tag, attrs, \.\.\.kids\) \{[\s\S]*?\r?\n\}\r?\n/)}
     const ICON = { warn: '' };
     const icon = name => h('span', { html: ICON[name] || '', style: 'display:contents' });
     ${grab(/const nm = l => [^\r\n]*/)}
     ${grab(/const saidNo = l => [^\r\n]*/)}
     ${grab(/const deleteBody = \(l, keep\) => [^\r\n]*/)}
     ${grab(/function sameCompany\(l\) \{[\s\S]*?\r?\n\}\r?\n/)}
     ${grab(/function deletePanel\(l, box, done\) \{[\s\S]*?\r?\n\}\r?\n/)}
     return { h, deletePanel, deleteBody };`);
  const kit = make(fakeDoc, FakeNode, S, async (path, body) => { sent.push({ path, body }); return api(path, body); }, (m, err) => toasts.push({ m, err: !!err }));
  // Opens the panel for lead l as the drawer does; answers the controls and the done() message.
  const open = l => {
    const box = new FakeEl('div'); box.hidden = true;
    let doneMsg = null;
    kit.deletePanel(l, box, m => { doneMsg = m; });
    assert.doesNotMatch(box.text, /null|undefined|NaN/, 'no stray null/undefined text in the panel');
    const box_ = box.find(e => e.tag === 'input' && e.attrs.type === 'checkbox');
    const btn = txt => box.find(e => e.tag === 'button' && e.text === txt);
    return { box, keep: box_, go: btn('Radera för gott'), cancel: btn('Avbryt'), done: () => doneMsg };
  };
  return { ...kit, open, sent, toasts };
}
const click = async b => { assert.ok(b, 'button exists'); await b.on.click({ target: b, currentTarget: b }); };

test('admin Radera: the panel saves an erasure by default and the server keeps the minimum', async () => {
  reset();
  // A company that wrote "radera mina uppgifter" but was never marked nej tack (the gap EW-SEC-b found).
  const l = addLead({ email: 'info@raderamig.se', org_nr: '5591002001' });
  const k = panelKit([l]);
  const p = k.open(l);
  assert.equal(p.box.hidden, false, 'Radera opens the panel (nothing deleted yet)');
  assert.ok(leadRow(l.id), 'opening the panel deletes nothing');
  assert.ok(p.keep && p.keep.checked && !p.keep.disabled, 'the "save in the lasting list" box is ticked by default and can be unticked');
  await click(p.go);
  assert.deepEqual(k.sent, [{ path: `leads/${l.id}/delete`, body: { erasure: true } }], 'Radera sends erasure: true');
  assert.equal(leadRow(l.id), undefined, 'the lead row is deleted');
  assert.deepEqual(supp(), [{ kind: 'domain', key: 'raderamig.se', reason: 'erasure' }, { kind: 'org', key: '5591002001', reason: 'erasure' }],
    'org.nr + company domain kept as erasure, nothing else');
  assert.match(p.done(), /spärr/i, 'the toast says the list holds the company');
});

test('admin Radera: unticked (wrong row or duplicate) saves nothing; a nej-tack company is saved whatever the button sends', async () => {
  reset();
  const dup = addLead({ email: 'info@dubblett.se', org_nr: '5591002002' });
  const twin = addLead({ email: 'info@dubblett.se', org_nr: '5591002002' });
  const k = panelKit([dup, twin]);
  const p = k.open(dup);
  assert.match(p.box.text, /1 annan post/, 'the panel warns that another row of the same company would be blocked too');
  p.keep.checked = false;
  await click(p.go);
  assert.deepEqual(k.sent.at(-1).body, { erasure: false });
  assert.deepEqual(supp(), [], 'a duplicate deleted with the box unticked stores nothing');
  assert.ok(leadRow(twin.id), 'the other row stays');

  // A company that said nej tack: the box is ticked and locked, and even a forged erasure: false is saved as erasure.
  const no = addLead({ email: 'kontakt@nejtack.se', org_nr: '5591002003', do_not_call: true, outcome: 'no_contact' });
  const k2 = panelKit([no]);
  const p2 = k2.open(no);
  assert.ok(p2.keep.checked && p2.keep.disabled, 'nej tack: box ticked and locked');
  assert.match(p2.box.text, /sagt nej tack/);
  p2.keep.checked = false;            // even if the browser lets it be unticked
  await click(p2.go);
  assert.deepEqual(k2.sent.at(-1).body, { erasure: true }, 'a nej-tack company is always sent as an erasure');
  assert.deepEqual(supp().filter(r => r.key.includes('nejtack') || r.key === '5591002003').map(r => r.reason), ['erasure', 'erasure']);

  // The server alone (an old admin tab sending {} or erasure: false) still keeps a nej-tack company. outcome no_contact
  // without do_not_call (e.g. after a partial edit) counts too.
  const half = addLead({ email: 'hej@halvnej.se', org_nr: '5591002004', outcome: 'no_contact' });
  const r = await post(`leads/${half.id}/delete`, { erasure: false });
  assert.equal(r.status, 200);
  assert.equal(r.body.kept, 2, 'the answer says how many keys were kept');
  assert.deepEqual(supp().filter(x => x.key.includes('halvnej') || x.key === '5591002004').map(x => x.reason), ['erasure', 'erasure']);
});

test('an erasure is never weakened: later nej tack, re-paste, and a second Radera keep it', async () => {
  reset();
  const l = addLead({ email: 'info@foralltid.se', org_nr: '5591002005' });
  await click(panelKit([l]).open(l).go);
  assert.deepEqual(supp().map(r => r.reason), ['erasure', 'erasure']);
  // The same company comes back as a new row (e.g. a manual add) and is marked nej tack: still erasure.
  const again = addLead({ email: 'bokning@foralltid.se', org_nr: '5591002005' });
  assert.equal((await post(`leads/${again.id}`, { outcome: 'no_contact', do_not_call: true })).status, 200);
  assert.deepEqual(supp().map(r => r.reason), ['erasure', 'erasure'], 'a later Nej tack does not weaken it');
  // optout.csv is pasted again with a plain nej-tack row for it.
  assert.equal((await post('suppress/add', { rows: [{ orgnr: '5591002005', domain: 'foralltid.se', reason: 'nej-tack', note: 'svar' }] })).status, 200);
  assert.deepEqual(supp().map(r => r.reason), ['erasure', 'erasure'], 'a re-paste does not weaken it');
  // A second Radera with the box unticked.
  const k = panelKit([again]); const p = k.open(again); p.keep.checked = false; await click(p.go);
  assert.deepEqual(supp(), [{ kind: 'domain', key: 'foralltid.se', reason: 'erasure' }, { kind: 'org', key: '5591002005', reason: 'erasure' }], 'still erasure');
});

test('a plain Nej tack stays optout; a free mailbox gives no key and the toast says so; Avbryt deletes nothing', async () => {
  reset();
  const l = addLead({ email: 'info@baranej.se', org_nr: '5591002006' });
  assert.equal((await post(`leads/${l.id}`, { outcome: 'no_contact', do_not_call: true })).status, 200);
  assert.deepEqual(supp(), [{ kind: 'domain', key: 'baranej.se', reason: 'optout' }, { kind: 'org', key: '5591002006', reason: 'optout' }], 'Nej tack is an opt-out, not an erasure');
  assert.ok(leadRow(l.id), 'Nej tack deletes nothing');

  const free = addLead({ email: 'salongen@gmail.com', org_nr: null });
  const k = panelKit([free]);
  const p = k.open(free);
  await click(p.cancel);
  assert.equal(p.box.hidden, true, 'Avbryt closes the panel');
  assert.deepEqual(k.sent, [], 'Avbryt sends nothing');
  assert.ok(leadRow(free.id), 'Avbryt deletes nothing');
  const p2 = k.open(free);
  await click(p2.go);
  assert.ok(!supp().some(r => /gmail/.test(r.key)), 'a free mailbox domain is never a key');
  assert.match(p2.done(), /Inget kunde sparas/, 'the toast says nothing could be kept (no org.nr or company domain)');
});

test('undo works as EW-SUPPRESS defined: removing the row in Varaktig spärr lets the company back', async () => {
  reset();
  const l = addLead({ email: 'info@felklick.se', org_nr: '5591002007' });
  await click(panelKit([l]).open(l).go);
  assert.equal(supp().length, 2);
  for (const r of supp()) assert.equal((await post('suppress/delete', { kind: r.kind, key: r.key })).status, 200);
  assert.deepEqual(supp(), [], 'undo removes the keys');
  // The lead row itself stays deleted (Radera already did that before this change, nothing more is deleted).
  assert.equal(leadRow(l.id), undefined);
  const back = addLead({ email: 'info@felklick.se', org_nr: '5591002007' });
  assert.equal((await post(`leads/${back.id}`, { outcome: 'no_contact', do_not_call: true })).status, 200);
  assert.deepEqual(supp().map(r => r.reason), ['optout', 'optout'], 'after the undo a new Nej tack is a fresh opt-out');
});

test('only a signed-in admin can delete or mark an erasure; Radera deletes only its own row', async () => {
  reset();
  const l = addLead({ email: 'info@utanlogin.se', org_nr: '5591002008' });
  const other = addLead({ email: 'info@grannen.se', org_nr: '5591002009' });
  for (const headers of [{ 'x-ew': '1' }, { cookie: 'ew_admin=forged', 'x-ew': '1' }, { cookie }]) {
    const r = await post(`leads/${l.id}/delete`, { erasure: true }, headers);
    assert.ok([401, 403].includes(r.status), `refused (${r.status}) without a valid session and the x-ew header: ` + JSON.stringify(headers));
  }
  assert.ok(leadRow(l.id), 'the lead is still there');
  assert.deepEqual(supp(), [], 'no key written by an unauthenticated call');
  const before = db.prepare('SELECT count(*) n FROM demos').get().n;
  await click(panelKit([l, other]).open(l).go);
  assert.ok(leadRow(other.id), 'other leads untouched');
  assert.equal(db.prepare('SELECT count(*) n FROM demos').get().n, before - 1, 'only the deleted lead\'s demo goes (as before)');
});

test('the drawer Radera button opens the panel; no other admin code deletes a lead', () => {
  const calls = adm.match(/api\(`leads\/\$\{l\.id\}\/delete`/g) || [];
  assert.equal(calls.length, 1, 'exactly one delete call in the admin');
  assert.match(grab(/function deletePanel\(l, box, done\) \{[\s\S]*?\r?\n\}\r?\n/), /api\(`leads\/\$\{l\.id\}\/delete`, body\)/, 'the delete call is the panel\'s, with deleteBody');
  assert.match(adm, /onclick: \(\) => deletePanel\(l, delBox, /, 'the drawer button opens the panel');
  assert.doesNotMatch(adm, /confirm\(`Radera /, 'the old confirm (which sent {}) is gone');
});
