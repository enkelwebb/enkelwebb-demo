// Independent review of EW-SEC-d-b/-c (diff 0fa0af4..60a54b6), 2026-12-23. Reproduction tests for what the review found,
// plus a differential check of the new lookups against the code as it was at 0fa0af4 (not 6d8b00a, which the author's
// matrix compares with). The F1-F4 tests reproduced a finding as { todo }; since the fix round (run 2051) they are normal
// tests and fail if a fix is undone.
// SQLite as D1 (harness as tests/sec-d-b2.test.mjs). Made-up companies; nothing goes to the net.
// Run: node --test tests/review-sec-d-c.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import * as SUP from '../src/suppress.js';
import * as O from '../src/outreach.js';
import { isLegalEntityNr } from '../src/leads.js';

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
    sql,
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => {
  db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; }
} };
const SITE = 'https://enkelwebben.se';
const env = { DB: D1, ADMIN_PASSWORD: 'test-losenord-123', ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };
const call = req => worker.fetch(req, env, { waitUntil() {} });
await call(new Request(SITE + '/admin'));   // schema
const login = await call(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }) }));
const cookie = login.headers.get('set-cookie').split(';')[0];
const admin = async (path, body) => {
  const r = await call(new Request(SITE + '/api/admin/' + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-ew': '1' }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const keys = () => db.prepare('SELECT kind, key, reason FROM suppress ORDER BY kind, key').all().map(r => ({ ...r }));
const addLead = o => Number(db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, city, org_nr, email, website) VALUES (?, ?, ?, ?, 'Gävle', ?, ?, ?)`)
  .run(o.source || 'scb', o.sid || o.org || o.name, o.name, o.norm || o.name.toLowerCase(), o.org || null, o.email || null, o.website || null).lastInsertRowid);

// ── Finding 1 ──────────────────────────────────────────────────────────────────────────────────────────────────────────
// sameFirm compares names exactly when one row has no legal org.nr. SCB names carry the legal form ("Salong Clara AB"),
// OSM/manual names do not ("Salong Clara"), so the company's own second row counts as "another company" and the
// company's own website is not kept. At 0fa0af4 it was kept. Google/OSM imports compare by website only, so the twin
// comes back after a "nej tack".
// Fixed in the EW-SEC-d-c fix round (run 2051): names are compared without the legal form, and a row with no org.nr and
// no e-mail on the same page of the host counts as the same firm.
test('review F1: Nej tack on an SCB AB row whose own OSM twin has the same website (name without "AB") keeps the website key', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  const scb = addLead({ name: 'Salong Clara AB', norm: 'salong clara ab', org: '5591500021', email: 'salongclara@gmail.com', website: 'https://salongclara.se' });
  addLead({ name: 'Salong Clara', norm: 'salong clara', source: 'osm', sid: 'n21', website: 'https://www.salongclara.se/' });
  assert.equal((await admin('leads/' + scb, { do_not_call: true, outcome: 'not_interested' })).status, 200);
  // At 0fa0af4 (suppressKeys without a pool) the website was kept:
  assert.ok(SUP.suppressKeys({ org_nr: '5591500021', email: 'salongclara@gmail.com', website: 'https://salongclara.se' }).some(k => k.key === 'salongclara.se'));
  // Now only the org.nr is kept, so a Google/OSM import of the same salon (website only, what googleImport checks) is not held:
  assert.ok(SUP.suppressedBy({ website: 'https://salongclara.se' }, keys()), 'kept: ' + JSON.stringify(keys()));
});

test('review F1b: the same twin, sole trader with a free-mail address: Nej tack keeps the website key', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  // Enskild firma: a personnummer-shaped org.nr is never a key, a gmail address neither; the website is the only key there is.
  const scb = addLead({ name: 'Frisör Anna Svensson', norm: 'frisor anna svensson', org: '8001011234', email: 'frisoranna@gmail.com', website: 'https://frisoranna.se' });
  addLead({ name: 'Frisör Anna', norm: 'frisor anna', source: 'osm', sid: 'n22', website: 'https://frisoranna.se/' });
  assert.equal((await admin('leads/' + scb, { do_not_call: true, outcome: 'not_interested' })).status, 200);
  assert.notDeepEqual(keys(), [], 'a "nej tack" that keeps nothing: the company comes back from any import with this website');
  assert.deepEqual(keys().map(k => k.key), ['frisoranna.se']);
});

test('review F1: Nej tack keeps no website key that a firm with another name and its own address also uses (the pool reads e-mail)', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  const a = addLead({ name: 'Firma Rot AB', norm: 'firma rot ab', org: '5591500051', email: 'firmarot@gmail.com', website: 'https://delad-rot.se' });
  addLead({ name: 'Annan Salong', norm: 'annan salong', source: 'google', sid: 'g51', email: 'annansalong@gmail.com', website: 'https://www.delad-rot.se/' });
  assert.equal((await admin('leads/' + a, { do_not_call: true, outcome: 'not_interested' })).status, 200);
  assert.deepEqual(keys().map(k => k.key), ['5591500051'], 'org.nr kept, the host another firm also names is not');
});

test('review F1 (unit): legal forms are not part of the name; a shared host with other pages stays shared', () => {
  const own = (src, twin) => SUP.suppressKeys(src, SUP.siteIndex([twin])).some(k => k.key === 'egen-firma.se');
  const me = { id: 1, org_nr: '5591500041', email: 'x@gmail.com', website: 'https://egen-firma.se' };
  for (const [mine, theirs] of [['egen firma ab', 'egen firma'], ['egen firma', 'egen firma aktiebolag'], ['egen firma hb', 'egen firma'],
    ['egen firma kb', 'egen firma'], ['egen firma handelsbolag', 'egen firma'], ['egen firma enskild firma', 'egen firma'], ['egen firma ek for', 'egen firma'],
    ['egen firma ab i likvidation', 'egen firma'], ['ab egen firma', 'egen firma'], ['Egen Firma AB (publ)', 'egen firma']]) {
    assert.ok(own({ ...me, norm_name: mine }, { id: 2, norm_name: theirs, email: 'info@egen-firma.se', website: 'https://www.egen-firma.se/' }), mine + ' / ' + theirs);
  }
  // Another firm (its own org.nr, or another name and an address) on the same host: not this one's own key.
  assert.ok(!own({ ...me, norm_name: 'egen firma ab' }, { id: 2, org_nr: '5591500042', norm_name: 'egen firma', website: 'https://egen-firma.se' }));
  assert.ok(!own({ ...me, norm_name: 'egen firma ab' }, { id: 2, norm_name: 'annan firma', email: 'annan@gmail.com', website: 'https://egen-firma.se' }));
  assert.ok(!own({ ...me, norm_name: 'egen firma ab' }, { id: 2, norm_name: 'abc firma', website: 'https://egen-firma.se/abc' }), 'a row with nothing but another page');
  assert.ok(!own({ ...me, norm_name: 'egen firma ab', website: 'https://egen-firma.se/egen' }, { id: 2, norm_name: 'annan', website: 'https://egen-firma.se/annan/' }));
  // The same page (root, an index page, a trailing slash) with nothing to tell the rows apart: the same firm.
  for (const w of ['https://egen-firma.se/index.html', 'http://www.egen-firma.se', 'egen-firma.se/?utm=x', 'https://egen-firma.se/#top']) {
    assert.ok(own({ ...me, norm_name: 'egen firma ab' }, { id: 2, norm_name: 'annat namn', website: w }), w);
  }
});

// ── Finding 2 ──────────────────────────────────────────────────────────────────────────────────────────────────────────
// The matcher never asks whether a stored key is itself a shared host. Keys written before this branch can be hosts that
// only now became BUILDER_HOSTS (setmore.com, simplybook.me, sumupbookings.com, zoezi.se): such a key holds every
// company with its own subdomain there (salongx.setmore.com is not a platform, so the site check passes).
test('review F2: a stored key on a booking-builder host holds every company with its own subdomain there', () => {
  const live = [{ kind: 'domain', key: 'setmore.com' }];   // written before EW-SEC-d-b made setmore.com a builder host
  assert.equal(SUP.suppressKeys({ website: 'https://setmore.com' }).length, 0, 'no new key of this kind is written now (fine)');
  assert.equal(SUP.suppressedBy({ website: 'https://salongx.setmore.com' }, live), null, 'a company that never said no');
  // Every kind of shared host as an old key: never holds anyone, not by website and not by address, the send gate neither.
  for (const key of ['setmore.com', 'simplybook.me', 'wixsite.com', 'facebook.com', 'linktr.ee', 'bokadirekt.se', 'm.facebook.com', 'enkelwebben.se']) {
    const old = [{ kind: 'domain', key }];
    for (const lead of [{ website: 'https://salongx.' + key }, { email: 'info@salongx.' + key }, { email: 'no-reply@' + key }, { website: 'https://' + key + '/salongx' }]) {
      assert.equal(SUP.suppressedBy(lead, old), null, key + ' ' + JSON.stringify(lead));
      if (lead.email) assert.equal(O.blocked(lead, Object.freeze(SUP.asGate(old))), null, key + ' gate ' + JSON.stringify(lead));
    }
  }
  // A company's own subdomain there, as a key, still holds it.
  assert.equal(SUP.suppressedBy({ website: 'https://salongx.setmore.com/boka' }, [{ kind: 'domain', key: 'salongx.setmore.com' }]), 'site');
  assert.equal(SUP.suppressedBy({ email: 'info@salongx.wixsite.com' }, [{ kind: 'domain', key: 'salongx.wixsite.com' }]), 'domain');
});

// ── Finding 3 (pre-existing, inside the goal) ─────────────────────────────────────────────────────────────────────────
test('review F3: Swedish/Nordic mailbox providers that still become keys', () => {
  for (const d of ['post.utfors.se', 'sverige.nu', 'online.no', 'jubii.dk', 'telia.com', 'bredband.net', 'comhem.se', 'bahnhof.se', 'spray.se',
    'passagen.se', 'tele2.se', 'glocalnet.net', 'home.se', 'swipnet.se', 'post.tele.dk', 'start.no', 'kolumbus.fi']) {
    assert.deepEqual(SUP.suppressKeys({ email: 'x@' + d, domain: d, website: 'https://' + d }), [], d);
  }
  assert.deepEqual(SUP.suppressKeys({ email: 'x@utfors-salong.se' }), [{ kind: 'domain', key: 'utfors-salong.se' }], 'a company whose name only starts the same');
});

// ── Finding 4 (nit) ────────────────────────────────────────────────────────────────────────────────────────────────────
test('review F4: the 413 for over 5 000 rows names the real limit', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  const r = await admin('suppress/add', { rows: Array.from({ length: 5001 }, (_, i) => ({ domain: `rad${i}.se` })) });
  assert.equal(r.status, 413);
  assert.match(r.body.error, /högst 5 000 rader/);
});

// ── Checks that pass (what the review found fine) ─────────────────────────────────────────────────────────────────────
// normDomain as at 0fa0af4, word for word.
function normDomain0(v) {
  let s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return null;
  if (s.includes('@')) s = s.slice(s.lastIndexOf('@') + 1);
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.+$/, '');
  if (!s || /[\s@<>"'`,;()\\]/.test(s)) return null;
  try { s = new URL('http://' + s).hostname; } catch { return null; }
  s = s.replace(/\.+$/, '').replace(/^www\./, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z0-9-]{2,}$/.test(s) ? s : null;
}
let seed = 12345;
const rnd = n => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed >>> 8) % n; };
const pick = a => a[rnd(a.length)];

test('review: normDomain differs from 0fa0af4 only for a numeric last label (URL IPv4 rules), which never gives a key', () => {
  const alpha = 'abcx0129.-/:@w%_XöÖé#?\\ ';
  const pre = ['', 'http://', 'https://', 'www.', 'http://www.', 'HTTP://', 'mailto:', 'x@', 'https://www.www.', 'ftp://'];
  const end = ['.se', '.com', '.nu', '.', '..', ':80', ':', '/p', '?q', '#h', '.SE', '.xn--p1ai', '%2e', '.12', '.0x1f'];
  const fixed = ['firma.se', 'FIRMA.SE.', 'www.firma.se', 'https://www.firma.se:443/x', 'frisör.se', 'XN--FRISR-MUA.SE', 'fіrma.se', 'ｆｉｒｍａ.se',
    'firma．se', 'firma%2ese', 'a..b.se', 'info@www.firma.se', 'http://user@firma.se', 'firma.se\\x', 'ftp://firma.se', 'www.se', '1.2.3.44'];
  const inputs = [...fixed];
  for (let i = 0; i < 60000; i++) { let s = pick(pre); for (let k = 1 + rnd(12); k; k--) s += pick(alpha); s += pick(end); if (rnd(2)) s += pick(end); inputs.push(s); }
  let numeric = 0;
  for (const v of inputs) {
    const a = normDomain0(v), b = SUP.normDomain(v);
    if (a === b) continue;
    numeric++;
    const lastA = (a || '').split('.').pop(), lastB = (b || '').split('.').pop();
    assert.ok(!/^[a-z]{2,}$/.test(lastA) && !/^[a-z]{2,}$/.test(lastB), `${JSON.stringify(v)}: 0fa0af4 ${a}, now ${b}`);
    assert.deepEqual(SUP.suppressKeys({ domain: v, website: v, email: 'x@' + v }), [], 'never a key: ' + JSON.stringify(v));
  }
  assert.ok(numeric > 0, 'the generator reaches the numeric-label case');
});

// suppressedBy and the send gate as at 0fa0af4 (one by one), on 0fa0af4's normDomain.
const siteHost0 = v => { const d = normDomain0(v); return d && SUP.siteHostOf(d) ? d : null; };
function suppressedBy0(lead, list) {
  if (!list || !list.length) return null;
  const t = SUP.orgTen(lead.org_nr ?? lead.orgNr ?? lead.orgnr), org = t.length === 10 && isLegalEntityNr(t) ? t : null;
  const doms = [normDomain0(lead.email ?? lead.epost), siteHost0(lead.website)].filter(Boolean);
  for (const r of list) {
    if (r.kind === 'org' && org && r.key === org) return 'org';
    if (r.kind === 'domain' && doms.some(d => d === r.key || d.endsWith('.' + r.key))) return 'domain';
  }
  return null;
}
function blocked0(lead, blocklist) {
  const email = String(lead.email || '').trim().toLowerCase();
  if (!/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i.test(email)) return 'ogiltig e-post';
  const dom = email.split('@')[1], org = String(lead.org_nr || '').replace(/\D/g, '').slice(-10);
  for (const b of blocklist) {
    if (b.kind === 'domain' && (dom === b.pattern || dom.endsWith('.' + b.pattern))) return 'spärrad domän';
    if (b.kind === 'supp_org' && org && org === b.pattern) return 'nej tack sparat (org.nr)';
    if (b.kind === 'supp_domain') { const nd = normDomain0(dom) || dom; if (nd === b.pattern || nd.endsWith('.' + b.pattern)) return 'nej tack sparat (domän)'; }
    if (b.kind === 'name' && lead.norm_name && lead.norm_name === b.pattern) return 'spärrat namn';
  }
  return null;
}

test('review: the new lookups block everything 0fa0af4 blocked, by the same blocklist row; only the intended extra holds are new', () => {
  const orgs = ['5591234567', '5560000001', '9690000002', '5591230000'];
  const orgForm = o => pick([o, o.slice(0, 6) + '-' + o.slice(6), '16' + o, 'SE' + o + '01', ' ' + o + ' ', o.slice(0, 6) + ' ' + o.slice(6)]);
  const doms = ['firma.se', 'shop.firma.se', 'annan.se', 'frisör.se', 'xn--frisr-mua.se', 'salong.wixsite.com', 'wixsite.com', 'gmail.com', 'linktr.ee', 'firma.nu', 'a.b.firma.se'];
  const keyDoms = ['firma.se', 'shop.firma.se', 'annan.se', 'xn--frisr-mua.se', 'salong.wixsite.com', 'firma.nu'];
  const mail = d => pick(['info@' + d, 'INFO@' + d.toUpperCase(), 'x@www.' + d, ' a@' + d + ' ', 'a@' + d + '.', 'shop_x@' + d, 'a@sub.' + d]);
  const site = d => pick(['https://' + d, 'http://www.' + d + '/x', d, 'www.' + d.toUpperCase(), 'https://' + d + ':8080/', d + '.', '', null, 'https://facebook.com/' + d]);
  const reasonWas = { org: 'nej tack sparat (org.nr)', domain: 'nej tack sparat (domän)' };
  for (let i = 0; i < 40000; i++) {
    const supp = Array.from({ length: 1 + rnd(5) }, () => rnd(2) ? { kind: 'org', key: pick(orgs) } : { kind: 'domain', key: pick(keyDoms) });
    const block = rnd(3) ? [] : [{ kind: pick(['domain', 'name']), pattern: pick(['firma.se', 'annan.se', 'salong x']) }, { kind: 'domain', pattern: pick(['se', 'firma.nu']) }].slice(0, 1 + rnd(2));
    const lead = { org_nr: rnd(3) ? orgForm(pick(orgs)) : null, email: rnd(6) ? mail(pick(doms)) : null, website: site(pick(doms)), norm_name: pick(['salong x', 'y']) };
    const what = JSON.stringify({ lead, supp, block });
    const a = suppressedBy0(lead, supp), b = SUP.suppressedBy(lead, supp);
    if (a) assert.ok(b, 'held at 0fa0af4, not now: ' + what);
    if (!a && b) assert.ok(b === 'org' && /^se/i.test(String(lead.org_nr).trim()) || b === 'domain' && /shop_x@/.test(lead.email), 'new hold: ' + b + ' ' + what);
    const gate = Object.freeze([...block, ...SUP.asGate(supp)]);
    const ga = blocked0(lead, gate), gb = O.blocked(lead, gate);
    if (ga === 'ogiltig e-post' || ga === 'spärrad domän' || ga === 'spärrat namn') { assert.equal(gb, ga, 'blocklist row decides as before: ' + what); continue; }
    if (ga) assert.ok(gb && gb.startsWith('nej tack sparat'), 'held at 0fa0af4, not now: ' + what);
    if (!ga && gb) {
      const why = SUP.suppressedBy(lead, supp);
      assert.ok(why === 'site' || why === 'org' && /^se/i.test(String(lead.org_nr).trim()), 'new gate hold: ' + gb + ' ' + what);
    }
    if (gb && gb.startsWith('nej tack')) assert.ok(gb === reasonWas[SUP.suppressedBy(lead, supp)] || gb === 'nej tack sparat (hemsida)', what);
  }
});

test('review: a frozen gate list is never stale across requests: a paste, then the next demo-again/send gate holds the company', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  const lead = { email: 'info@salong-ny.se', org_nr: '5591500031', website: 'https://salong-ny.se' };
  const before = Object.freeze([...SUP.asGate([])]);
  assert.equal(O.blocked(lead, before), null);
  assert.equal((await admin('suppress/add', { rows: [{ domain: 'salong-ny.se', reason: 'nej tack' }] })).status, 200);
  assert.equal(O.blocked(lead, before), null, 'the old frozen list is what it was (each gateList call builds a new one)');
  assert.equal(O.blocked(lead, Object.freeze(SUP.asGate(keys()))), 'nej tack sparat (domän)');
  assert.equal(O.blocked({ ...lead, email: 'salongny@gmail.com' }, Object.freeze(SUP.asGate(keys()))), 'nej tack sparat (hemsida)');
});

test('review: the paste refuses >5 000 rows before any write, and an erasure row wins over the same key as nej tack', async () => {
  db.exec('DELETE FROM suppress; DELETE FROM leads');
  assert.equal((await admin('suppress/add', { rows: Array.from({ length: 5001 }, (_, i) => ({ domain: `r${i}.se`, note: 'radering' })) })).status, 413);
  assert.deepEqual(keys(), []);
  const r = await admin('suppress/add', { rows: [{ domain: 'dubbel.se', reason: 'nej tack' }, { domain: 'dubbel.se', reason: 'nej tack', note: 'radering' }, { domain: 'dubbel.se', reason: 'nej tack' }] });
  assert.equal(r.status, 200);
  assert.deepEqual(keys(), [{ kind: 'domain', key: 'dubbel.se', reason: 'erasure' }]);
  await admin('suppress/add', { rows: [{ domain: 'dubbel.se', reason: 'nej tack' }] });
  assert.equal(keys()[0].reason, 'erasure', 'a later nej tack never weakens an erasure');
});

test('review: the changed admin routes refuse a request without the x-ew header, another Origin or no session', async () => {
  const post = (h, path = 'suppress/add') => call(new Request(SITE + '/api/admin/' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify({ rows: [{ domain: 'x-test.se' }] }) }));
  db.exec('DELETE FROM suppress');
  assert.equal((await post({ cookie })).status, 403, 'no x-ew');
  assert.equal((await post({ cookie, 'x-ew': '1', origin: 'https://evil.example' })).status, 403, 'other origin');
  assert.equal((await post({ 'x-ew': '1' })).status, 401, 'no session');
  assert.equal((await post({ 'x-ew': '1' }, 'leads/1')).status, 401, 'no session (Nej tack)');
  assert.deepEqual(keys(), []);
});

// ── Slow regex (redos-scan, fix round run 2051) ───────────────────────────────────────────────────────────────────────
// mailboxOf dropped "+tag" with /\+.*$/, which is quadratic on many '+' followed by a line break (988 ms on 40 000).
// The paste runs it on every pasted address and every lead's address.
test('mailboxOf: 40 000 "+" signs before a line break take under 50 ms (linear "+tag" cut)', () => {
  const hostile = '+'.repeat(39998) + '\n+@x.se';
  const t = performance.now();
  SUP.mailboxOf(hostile);
  assert.ok(performance.now() - t < 50, `took ${(performance.now() - t).toFixed(0)} ms`);
});
test('mailboxOf: the same answers as the regex form, for normal and odd addresses', () => {
  const old = v => {
    const s = String(v == null ? '' : v).trim().toLowerCase(), at = s.lastIndexOf('@');
    if (at <= 0) return '';
    let name = s.slice(0, at).replace(/\+.*$/, ''), dom = s.slice(at + 1);
    if (dom === 'googlemail.com') dom = 'gmail.com';
    if (dom === 'gmail.com') name = name.replace(/\./g, '');
    return name + '@' + dom;
  };
  const fixed = ['info@firma.se', 'Info+nej@Firma.SE', ' salong.prick+x@gmail.com ', 's.a.l@googlemail.com', '+@x.se', 'a++b@x.se', 'a+b+c@x.se',
    'a+b\nc@x.se', 'a\n+b@x.se', 'a+b\rc+d@x.se', 'a+b c@x.se', 'a +b@x.se', '@x.se', 'x', '', null, 'a@b@c.se', 'a+@gmail.com', 'é+ö@x.se'];
  for (const v of fixed) assert.equal(SUP.mailboxOf(v), old(v), JSON.stringify(v));
  // Math.imul: a plain * loses low bits past 2^53, so the sequence looped after a few hundred to 10 466 steps; high bits (>>> 16), the low ones repeat fast (S-TEST-RNG-LOWBITS).
  let seed = 7; const r = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % n; };
  const ch = ['a', '.', '+', '\n', '\r', ' ', '@', 'B', ' ', '-'];
  for (let i = 0; i < 20000; i++) {
    let s = ''; for (let k = r(10); k; k--) s += ch[r(ch.length)];
    const v = s + ['@x.se', '@gmail.com', '@googlemail.com', ''][r(4)];
    assert.equal(SUP.mailboxOf(v), old(v), JSON.stringify(v));
  }
});
