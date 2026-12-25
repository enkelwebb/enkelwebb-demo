// EW-SEC-d-c (2026-12-23): CPU of the spärrlista checks on Workers Free (10 ms CPU per invocation [assumption: the plan;
// wrangler.jsonc sets no limits, vault note projects/enkelwebben/sec-d-2026-12-23.md "EW-SEC-d-c"]).
// Since EW-SEC-d-b the send gate (outreach.js blocked) hands the list to suppressedBy, and suppressedBy built its lookup
// for every company it was asked about. Every loop that asks about many companies therefore cost companies x keys:
//   - the admin's lead list (GET leads: staticGate for up to 5 000 rows): 5 000 leads x 300 keys measured 80 ms,
//     x 20 000 keys about 10 s;
//   - the SCB refill page (1 000 rows), the imports and the nightly demo clean-up (suppressedBy per row).
// Now the lookup is built once per list and the answers stay exactly the same (the matrix below compares every path
// with a plain one-by-one reference). Made-up companies; SQLite as D1 (tests/testgap-world.mjs); no network.
// Run: node --test tests/sec-d-c.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as O from '../src/outreach.js';
import * as S from '../src/suppress.js';
import { isLegalEntityNr } from '../src/leads.js';
import { scbPage } from '../src/scb.js';
import { makeWorld, SITE, TOKEN } from './testgap-world.mjs';
import { listRows } from './lead-list.mjs';   // the admin's own decoder of GET leads (EW-LEADLIST-SLIM)
import { seededRnd } from './seeded-rnd.mjs';

// A valid AB org.nr (5591xxxxxx, Luhn check digit) for any i.
function org(i) {
  const base = '559' + String(100000 + (i % 900000)).padStart(6, '0');
  let s = 0; for (let k = 0; k < 9; k++) { const d = +base[k] * (k % 2 ? 1 : 2); s += d > 9 ? d - 9 : d; }
  return base + ((10 - s % 10) % 10);
}
// Keys that hold none of the companies below: half org.nr, half domains.
const filler = (n, from = 0) => Array.from({ length: n }, (_, i) => i % 2 ? { kind: 'org', key: org(400000 + from + i) } : { kind: 'domain', key: `fyll-${from + i}.se` });

test('the send gate reads its list once for many companies, not once per company', () => {
  const rows = [...S.asGate(filler(1000)), { pattern: 'kedja.se', kind: 'domain' }, { pattern: 'salong kedjan', kind: 'name' }];
  let reads = 0;
  const list = new Proxy(Object.freeze(rows), { get(t, k, r) { if (typeof k === 'string' && /^\d+$/.test(k)) reads++; return Reflect.get(t, k, r); } });
  const leads = Array.from({ length: 200 }, (_, i) => ({ org_nr: org(i), email: `info@salong-${i}.se`, website: `https://salong-${i}.se`, norm_name: 'salong ' + i }));
  for (const l of leads) assert.equal(O.blocked(l, list), null);
  assert.ok(reads <= 3 * rows.length, `${reads} reads of a ${rows.length}-row list for ${leads.length} companies (was about companies x rows x 2)`);
  // Same list object, still the right answers.
  assert.equal(O.blocked({ email: 'info@kedja.se' }, list), 'spärrad domän');
  assert.equal(O.blocked({ email: 'info@x.se', norm_name: 'salong kedjan' }, list), 'spärrat namn');
  assert.equal(O.blocked({ email: 'info@x.se', org_nr: org(400001) }, list), 'nej tack sparat (org.nr)');
});

test('a list changed after use is read again (only a frozen list is remembered)', () => {
  const list = [{ pattern: 'a.se', kind: 'domain' }];
  assert.equal(O.blocked({ email: 'info@b.se' }, list), null);
  list.push({ pattern: 'b.se', kind: 'domain' }, ...S.asGate([{ kind: 'org', key: org(7) }]));
  assert.equal(O.blocked({ email: 'info@b.se' }, list), 'spärrad domän');
  assert.equal(O.blocked({ email: 'info@c.se', org_nr: org(7) }, list), 'nej tack sparat (org.nr)');
});

// Plain one-by-one reference of the rule (as at 6d8b00a), to prove the faster lookups give the same answers.
const refOrg = v => { const t = S.orgTen(v); return t.length === 10 && isLegalEntityNr(t) ? t : null; };
const refMail = v => { const s = String(v == null ? '' : v).trim().toLowerCase(); return S.normDomain(s) || (s.includes('@') ? s.slice(s.lastIndexOf('@') + 1).replace(/\.+$/, '') || null : null); };
const under = (keys, d) => !!d && keys.some(k => d === k || d.endsWith('.' + k));
function refSuppressed(lead, list) {
  // A shared-host key holds nobody (review F2, fix round run 2051).
  const orgs = list.filter(r => r.kind === 'org').map(r => r.key), doms = list.filter(r => r.kind === 'domain' && !S.isPlatformHost(r.key)).map(r => r.key);
  if (!orgs.length && !doms.length) return null;
  const o = refOrg(lead.org_nr ?? lead.orgNr ?? lead.orgnr);
  if (o && orgs.includes(o)) return 'org';
  if (under(doms, refMail(lead.email ?? lead.epost))) return 'domain';
  if (under(doms, S.siteHostOf(lead.website))) return 'site';
  return null;
}
const WHY = { org: 'nej tack sparat (org.nr)', domain: 'nej tack sparat (domän)', site: 'nej tack sparat (hemsida)' };
function refBlocked(lead, list) {
  const email = String(lead.email || '').trim().toLowerCase();
  if (!/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i.test(email)) return 'ogiltig e-post';
  const dom = email.split('@')[1];
  for (const b of list) {
    if (b.kind === 'domain' && (dom === b.pattern || dom.endsWith('.' + b.pattern))) return 'spärrad domän';
    if (b.kind === 'name' && lead.norm_name && lead.norm_name === b.pattern) return 'spärrat namn';
  }
  const supp = list.filter(b => b.kind === 'supp_org' || b.kind === 'supp_domain').map(b => ({ kind: b.kind === 'supp_org' ? 'org' : 'domain', key: b.pattern }));
  const w = refSuppressed({ org_nr: lead.org_nr, email, website: lead.website }, supp);
  return w ? WHY[w] : null;
}

test('same answers as the one-by-one rule: gate, suppressedBy and the matcher, over a mixed matrix', () => {
  const keys = [{ kind: 'org', key: '5591234567' }, { kind: 'org', key: org(3) }, { kind: 'domain', key: 'firma.se' }, { kind: 'domain', key: 'xn--frisr-mua.se' },
    { kind: 'domain', key: 'salongx.wixsite.com' }, { kind: 'domain', key: 'linktr.ee' }, { kind: 'domain', key: 'gmail.com' }, { kind: 'domain', key: 'nej.firma2.se' },
    { kind: 'domain', key: 'shop_x.firma3.se' }, { kind: 'domain', key: 'se' }, { kind: 'other', key: 'firma4.se' }];
  const block = [{ pattern: 'kedja.se', kind: 'domain' }, { pattern: 'salong kedjan', kind: 'name' }, { pattern: 'firma.se', kind: 'domain' }, { pattern: 'salong a', kind: 'name' },
    { pattern: 'sub.kedja2.se', kind: 'domain' }];
  const orgs = [null, '', '5591234567', '559123-4567', '16559123-4567', 'SE559123456701', org(3), org(4), '8001011234', '5591234567x'];
  const mails = [null, '', 'info@firma.se', 'INFO@Firma.SE', 'info@www.firma.se', 'a@sub.firma.se', 'info@frisör.se', 'info@xn--frisr-mua.se', 'salong@gmail.com',
    'info@kedja.se', 'x@a.kedja.se', 'x@kedja2.se', 'x@b.sub.kedja2.se', 'x@shop_x.firma3.se', 'x@nej.firma2.se', 'x@firma2.se', 'bad address', 'x@firma4.se', 'x@y.se'];
  const sites = [null, '', 'https://www.firma.se/x', 'http://salongx.wixsite.com/salong', 'https://wixsite.com/', 'https://linktr.ee/anna', 'frisör.se', 'https://nej.firma2.se',
    'https://firma2.se', 'https://www.google.com/maps', 'https://x.y.se/'];
  const names = [null, 'salong a', 'salong kedjan', 'annan'];
  const lists = [[], keys, keys.slice(0, 2), keys.slice(2)];
  let n = 0;
  for (const L of lists) {
    const gate = [...block, ...S.asGate(L)], frozen = Object.freeze([...gate]), m = S.suppressMatcher(L);
    for (const o of orgs) for (const e of mails) for (const w of sites) {
      const lead = { org_nr: o, email: e, website: w, norm_name: names[n % names.length] };
      const want = refSuppressed(lead, L);
      assert.equal(S.suppressedBy(lead, L), want, JSON.stringify({ lead, L: L.length }));
      assert.equal(m(lead), want, JSON.stringify(lead));
      const g = refBlocked(lead, gate);
      assert.equal(O.blocked(lead, gate), g, JSON.stringify(lead));
      assert.equal(O.blocked(lead, frozen), g, JSON.stringify(lead));
      n++;
    }
  }
  assert.ok(n > 2000, `${n} cases`);
  // siteIndex: a host another company uses is not this one's own key, a platform is never one, same firm twice is fine.
  const pool = [{ id: 1, org_nr: org(1), norm_name: 'a', website: 'https://www.delad.se/a' }, { id: 2, org_nr: org(2), norm_name: 'b', website: 'http://delad.se/b' },
    { id: 3, org_nr: org(3), norm_name: 'c', website: 'https://egen.se' }, { id: 4, org_nr: org(3), norm_name: 'c2', website: 'https://www.egen.se/' }];
  const idx = S.siteIndex(pool);
  assert.deepEqual(S.suppressKeys(pool[0], idx).map(k => k.key), [org(1)]);
  assert.deepEqual(S.suppressKeys(pool[2], idx).map(k => k.key), [org(3), 'egen.se']);
  assert.deepEqual(S.suppressKeys({ website: 'https://linktr.ee/x' }, S.siteIndex([{ id: 9, website: 'https://linktr.ee/y' }])), []);
});

// Worker paths with a big list. Time on this PC; the bounds are far above the time after the fix and far below the time
// before it (pure JS in one thread: wall time = CPU time; SQLite's own time is in the number too).
async function bigWorld(nLeads, nKeys) {
  const w = await makeWorld();
  const ins = w.db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, website, city, kind, web_status, score, org_nr) VALUES ('scb', ?, ?, ?, ?, ?, 'Gävle', 'salon', 'none', 50, ?)`);
  const sup = w.db.prepare("INSERT INTO suppress (kind, key, reason) VALUES (?, ?, 'optout')");
  w.db.exec('BEGIN');
  for (let i = 0; i < nLeads; i++) ins.run(org(i), `Salong ${i} AB`, `salong ${i}`, i % 3 ? `info@salong-${i}.se` : `salong${i}@gmail.com`, i % 2 ? `https://www.salong-${i}.se/` : null, org(i));
  for (const r of filler(nKeys)) sup.run(r.kind, r.key);
  // Three companies held: by org.nr, by e-mail domain, by website only.
  sup.run('org', org(10)); sup.run('domain', 'salong-11.se'); sup.run('domain', 'salong-13.se');
  w.db.exec('COMMIT');
  w.db.prepare("UPDATE leads SET email = 'salong13@gmail.com' WHERE org_nr = ?").run(org(13));
  return w;
}
const ms = async f => { const t = performance.now(); const r = await f(); return [performance.now() - t, r]; };

test("the admin's lead list with 3 000 leads and 20 000 keys answers fast and still holds the right companies", async () => {
  const w = await bigWorld(3000, 20000);
  const [t, res] = await ms(() => w.admin('leads'));
  assert.equal(res.status, 200);
  const leads = listRows(await res.json()), by = Object.fromEntries(leads.map(l => [l.org_nr, l.gate]));
  assert.equal(by[org(10)], 'nej tack sparat (org.nr)');
  assert.equal(by[org(11)], 'nej tack sparat (domän)');
  assert.equal(by[org(13)], 'nej tack sparat (hemsida)');
  assert.equal(leads.filter(l => /^nej tack/.test(l.gate || '')).length, 3);
  console.log(`  GET leads, 3 000 leads x 20 003 keys: ${t.toFixed(0)} ms (SQLite included)`);
  assert.ok(t < 1500, `${t.toFixed(0)} ms (was about 6 s)`);
});

test('the SCB refill page (1 000 rows) against 20 000 keys is fast and still drops the held company', async () => {
  const w = await bigWorld(0, 20000);
  const row = i => ({ orgNr: org(100000 + i), namn: `Ny Salong ${i} AB`, jurform: '49', kommunSate: '2181', anstKl: '1', reklamSparrTyp: 1, epostSparrTyp: 1, telefonSparrTyp: 1,
    slutDat: null, aeAnt: 1, tel: null, epost: `info@ny-${i}.se`, postAdress: { gatuAdress: 'Storgatan 1', postNr: '81130', postOrt: 'SANDVIKEN' },
    naringsgrenar: [{ rangordning: 1, naringsgren: '96210', andelProcent: 100 }] });
  const page = Array.from({ length: 1000 }, (_, i) => row(i));
  page[5].orgNr = org(10);   // held by org.nr
  const fetch = async url => {
    const u = new URL(url);
    if (u.pathname.endsWith('/jurformkoder')) return Response.json([{ kod: '49', klartext: 'Övriga aktiebolag' }]);
    if (u.pathname.endsWith('/anstklkoder')) return Response.json([{ kod: 1, klartext: '1-4 anställda' }]);
    return Response.json({ jes: page, pagination: { hasMore: false } });
  };
  const [t, out] = await ms(() => scbPage(w.env, { sni: '96.210', kommun: '2181', area: 'Sandviken' }, { fetch }));
  assert.equal(out.dropped.suppressed, 1, JSON.stringify(out.dropped));
  console.log(`  SCB page, 1 000 rows x 20 003 keys: ${t.toFixed(0)} ms (SQLite included)`);
  assert.ok(t < 800, `${t.toFixed(0)} ms (was over 1.6 s for the check alone)`);
});

test('the nightly demo clean-up with 1 000 demos and 20 000 keys is fast and removes exactly the held demos', async () => {
  const w = await bigWorld(1000, 20000);
  w.db.exec("INSERT INTO demos (slug, lead_id, name, city) SELECT 'd' || id, id, name, city FROM leads");
  const [t] = await ms(() => w.worker.scheduled({ cron: '17 3 * * *', scheduledTime: Date.now() }, w.env));
  const left = new Set(w.db.prepare('SELECT l.org_nr FROM demos d JOIN leads l ON l.id = d.lead_id').all().map(r => r.org_nr));
  for (const i of [10, 11, 13]) assert.ok(!left.has(org(i)), `demo of company ${i} removed`);
  assert.equal(left.size, 997);
  console.log(`  nightly, 1 000 demos x 20 003 keys: ${t.toFixed(0)} ms (SQLite included)`);
  assert.ok(t < 800, `${t.toFixed(0)} ms (was over 1.6 s for the check alone)`);
});

// normDomain as at 6d8b00a, word for word: the fast path for plain hosts and http(s) addresses (EW-SEC-d-c) must give
// the same answer for every input.
function oldNormDomain(v) {
  let s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return null;
  if (s.includes('@')) s = s.slice(s.lastIndexOf('@') + 1);
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.+$/, '');
  if (!s || /[\s@<>"'`,;()\\]/.test(s)) return null;
  if (!/^[a-z0-9.-]+$/.test(s) || s.includes('xn--')) { try { s = new URL('http://' + s).hostname; } catch { return null; } }
  s = s.replace(/\.+$/, '').replace(/^www\./, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z0-9-]{2,}$/.test(s) ? s : null;
}
test('normDomain gives the same answer as before for every input (fixed cases and 60 000 random ones)', () => {
  const fixed = [null, undefined, '', ' ', 'firma.se', 'FIRMA.SE', ' www.firma.se ', 'www.www.firma.se', 'www.se', 'www.', 'https://www.firma.se/x?y#z', 'http://firma.se:8080/',
    'https://firma.se.', 'firma.se..', 'ftp://firma.se', 'HTTPS://Firma.se', 'https://', 'http://https://x.se', 'info@firma.se', 'a@b@firma.se', 'https://user@firma.se/',
    'https://x.se/@anna', 'frisör.se', 'https://www.frisör.se/', 'xn--frisr-mua.se', 'www.xn--frisr-mua.se', 'shop_x.firma.se', 'firma', '-firma.se', 'firma-.se', 'a..b.se',
    '.firma.se', 'firma.s', 'firma.se/', 'firma.se?x', 'firma.se#x', '//firma.se', 'https:/firma.se', 'https//firma.se', 'firma.se:80', '[::1]', '127.0.0.1', '1.2.3.45',
    'linktr.ee/anna', 'mailto:info@firma.se', 'https://www.facebook.com/salongx', 'firma.se\t', 'fir ma.se', 'firma.se,', 'xn--.se', 'https://www.xn--', 'ÅÄÖ.SE', 'é.fr'];
  for (const v of fixed) assert.equal(S.normDomain(v), oldNormDomain(v), JSON.stringify(v));
  const parts = ['a', 'b', 'z9', '-', '.', '..', 'www.', 'www', 'xn--', 'se', '.se', '.com', 'ö', 'É', '_', '@', ':', ':80', '/', '//', '?', '#', 'http://', 'https://', 'ftp://',
    'HTTP://', ' ', '\t', ',', ';', '(', '"', "'", '`', '\\', '<', '%', '+', '[', ']', '1', '0'];
  // Math.imul: a plain * loses low bits past 2^53, so the sequence looped after a few hundred to 10 466 steps; high bits (>>> 16), the low ones repeat fast (S-TEST-RNG-LOWBITS).
  const rnd = seededRnd(12345);   // tests/seeded-rnd.mjs: same draws as before for n up to 32768, 30 bits above
  for (let k = 0; k < 60000; k++) {
    let v = ''; const len = 1 + rnd(8);
    for (let j = 0; j < len; j++) v += parts[rnd(parts.length)];
    if (k % 3 === 0) v = ['', 'https://', 'http://', 'x@', 'https://www.'][rnd(5)] + v + ['.se', '.com', '/x', '', '.'][rnd(5)];
    assert.equal(S.normDomain(v), oldNormDomain(v), JSON.stringify(v));
  }
});

// A paste that runs out of CPU while it works out which leads it holds (Markera matchande, the dearest part: every lead
// in the table) must already have kept its keys: otherwise the companies that said nej stay mailable (the EW-SEC-b fail
// open). Simulated with lead rows whose do_not_call throws: only that step reads it.
test('a paste keeps its keys even when the matched-leads step dies (keys are written before it)', async () => {
  const w = await makeWorld();
  w.addLead(org(20), 'Salong Tjugo AB', 'salongtjugo@gmail.com');
  w.addLead(org(21), 'Salong Tjugoett AB', 'info@salong-21.se');
  const dying = { ...w.env, DB: { ...w.env.DB, prepare: sql => {
    const s = w.env.DB.prepare(sql);
    if (!/^SELECT id, org_nr, norm_name, email, website, do_not_call FROM leads$/.test(sql.trim())) return s;
    return { ...s, all: async () => ({ results: (await s.all()).results.map(r => Object.defineProperty({ ...r }, 'do_not_call', { get() { throw new Error('CPU limit (test)'); } })) }) };
  } } };
  const res = await w.admin('suppress/add', { rows: [{ email: 'salong.tjugo@gmail.com', reason: 'nej tack' }, { domain: 'annan-firma.se', reason: 'nej tack', note: 'radering' }] }, dying);
  assert.equal(res.status, 500, 'the step did die');
  const kept = w.db.prepare('SELECT kind, key, reason FROM suppress ORDER BY kind, key').all().map(r => `${r.kind}:${r.key}:${r.reason}`);
  assert.deepEqual(kept, ['domain:annan-firma.se:erasure', `org:${org(20)}:optout`], 'both keys were written before the matched step');
  // And with a healthy table the answer is the same as before: keys written, matched = the held leads.
  w.db.exec('DELETE FROM suppress');
  const ok = await (await w.admin('suppress/add', { rows: [{ email: 'salong.tjugo@gmail.com', reason: 'nej tack' }, { email: 'x@salong-21.se', reason: 'nej tack' }] })).json();
  assert.equal(ok.ok, true);
  assert.equal(ok.keys, 2);
  assert.equal(ok.matched.length, 2);
});

// The vault's optout.csv check (ew-handsend optedOut) holds a company by its own website too, like the site's gate; for
// that the hand picks and the demo look-up must say the website (EW-SEC-d-c; before, they carried none).
test('hand picks and the demo look-up carry the website, for the vault optout.csv check', async () => {
  const w = await makeWorld();
  const id = w.addLead(org(30), 'Salong Webbplats AB', 'salongwebbplats@gmail.com');
  w.db.prepare("UPDATE leads SET website = 'https://www.salong-webbplats.se/' WHERE id = ?").run(id);
  const r = await w.worker.fetch(new Request(SITE + '/api/stats/handsend?n=5', { headers: { authorization: 'Bearer ' + TOKEN } }), w.env, {});
  const p = ((await r.json()).picks || []).find(q => q.id === id);
  assert.ok(p, 'picked');
  assert.equal(p.website, 'https://www.salong-webbplats.se/');
  w.db.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, subject, body, demo_slug, day) VALUES (?, 'first', 'sent', ?, 's', 'b', ?, '2026-12-28')").run(id, 'salongwebbplats@gmail.com', p.demo_url.split('/').pop());
  const d = await w.worker.fetch(new Request(SITE + '/api/stats/handsend/demo', { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN }, body: JSON.stringify({ who: String(id), dry: true }) }), w.env, {});
  const c = await d.json();
  assert.equal(d.status, 200, JSON.stringify(c));
  assert.equal(c.website, 'https://www.salong-webbplats.se/');
});
