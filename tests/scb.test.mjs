// Tester för SCB-flödet genom den riktiga Workern: inloggning, /api/admin/scb/page och /api/admin/google/findsite.
// Databasen är en SQLite i minnet (samma SQL som D1), SCB och Google är en låtsasserver på 127.0.0.1
// (SCB_API_BASE och GOOGLE_API_BASE pekar dit). Inga riktiga nycklar och inga anrop ut på nätet.
// Kör: node tests/scb.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

let n = 0;
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const ok = (v, m) => { assert.ok(v, m); n++; };

// Workern importerar admin.html och login.html som text (wrangler "Text"-regeln). Samma sak här.
registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const L = await import('../src/leads.js');
const SCB = await import('../src/scb.js');
const worker = (await import('../src/worker.js')).default;
const logged = [];
console.error = e => logged.push(e); // Workern loggar fel den svarar på; här förväntas de

// ── D1 över node:sqlite ─────────────────────────────────────
const db = new DatabaseSync(':memory:');
function stmt(sql, args = []) {
  return {
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = {
  prepare: sql => stmt(sql),
  batch: async list => {
    db.exec('BEGIN');
    try { const out = list.map(s => s.exec()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
  },
};
const rows = (sql, ...a) => db.prepare(sql).all(...a).map(r => ({ ...r }));
const one = (sql, ...a) => { const r = db.prepare(sql).get(...a); return r && { ...r }; };

// ── Låtsas-SCB och låtsas-Google ───────────────────────────
const isPnr = nr => !L.isLegalEntityNr(nr);
const pnr = i => `${String(60 + (i % 40)).padStart(2, '0')}${String(1 + (i % 12)).padStart(2, '0')}${String(1 + (i % 28)).padStart(2, '0')}-${String(1000 + i).slice(-4)}`;
const orgnr = (pre, i) => `${pre}${String(i % 100).padStart(2, '0')}-${String(i).padStart(4, '0')}`; // 10 siffror, unik per i
const base = (i, over = {}) => ({
  orgNr: orgnr('5591', i), namn: `Salong Nummer ${i} AB`, jurform: '49', kommunSate: '2181', anstKl: '1',
  reklamSparrTyp: 1, epostSparrTyp: 1, telefonSparrTyp: 1, slutDat: null, aeAnt: 1,
  tel: `026-${String(100000 + i)}`, epost: i % 2 ? `info@salong${i}.se` : null,
  postAdress: { gatuAdress: `Storgatan ${i}`, coAdress: null, postNr: '81130', postOrt: 'SANDVIKEN' },
  naringsgrenar: [{ rangordning: 1, naringsgren: '96210', andelProcent: 100 }],
  peOrgNr: null, lanSate: '21', ftgStat: '1', startDat: '2015-01-01', omsAr: 2025, ...over,
});
// Sida 1: 1 000 rader. Var 20:e rad i varje grupp, så att varje filter får exakt 50 rader och "annan kommun" 500.
function page1Row(i, mut = {}) {
  const g = i % 20;
  const over = {
    0: {}, 1: { orgNr: orgnr('9696', i), jurform: '31', namn: `Salong Nummer ${i} HB` },
    2: { orgNr: pnr(i), jurform: '10', namn: `Firma Person ${i}` },
    3: { reklamSparrTyp: 2 }, 4: { epostSparrTyp: 2 }, 5: { telefonSparrTyp: 2 }, 6: { slutDat: '2026-05-01' },
    7: { anstKl: '3' }, 8: { aeAnt: 4 }, 9: { naringsgrenar: [{ rangordning: 1, naringsgren: '47750' }, { rangordning: 2, naringsgren: '96210' }] },
  }[g] || (i % 3 ? { kommunSate: '2180' } : { kommunSate: '0180', orgNr: pnr(i), jurform: '10', namn: `Firma Person ${i}` });
  return base(i, { ...over, ...(mut[i] || {}) });
}
const page2 = () => [
  base(2001, { namn: 'Klippstugan AB', tel: '026-999 001' }),                    // samma nummer som en OSM-post
  base(2002, { namn: 'Frisör Lisa AB', tel: null }),                             // samma namn som en Google-post (hashat)
  base(2003, { namn: 'Hårhuset', tel: null }),                                   // AB ...
  base(2004, { namn: 'Hårhuset', tel: null, orgNr: orgnr('9696', 2004), jurform: '31' }), // ... och HB, samma salong
  base(2005, { namn: 'Ny Salong AB' }),
  base(2006, { orgNr: pnr(2006), jurform: '10', namn: 'Firma Person 2006' }),
];
const stub = { scbCalls: [], scbKeys: new Set(), scbStatus: 200, mut: {}, gCalls: [] };
const GOOGLE = {}; // namn -> { id, site }, fylls i längre ned
const server = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    if (u.pathname.startsWith('/v1/kodtabeller/') || u.pathname.startsWith('/v1/juridiskaenheter/')) {
      stub.scbCalls.push(u.pathname + u.search); stub.scbKeys.add(req.headers['x-api-key']);
      if (stub.scbStatus !== 200) return send(stub.scbStatus, { title: 'fel' });
      if (u.pathname === '/v1/kodtabeller/jurformkoder') return send(200, [{ kod: '10', klartext: 'Fysiska personer' }, { kod: '21', klartext: 'Enkla bolag' },
        { kod: '31', klartext: 'Handelsbolag, kommanditbolag' }, { kod: '49', klartext: 'Övriga aktiebolag' }, { kod: '92', klartext: 'Ömsesidiga försäkringsbolag' }]);
      if (u.pathname === '/v1/kodtabeller/anstklkoder') return send(200, [{ kod: 0, klartext: '0 anställda' }, { kod: 1, klartext: '1-4 anställda' },
        { kod: 2, klartext: '5-9 anställda' }, { kod: 3, klartext: '10-19 anställda' }, { kod: 99, klartext: 'Uppgift saknas' }]);
      if (u.pathname === '/v1/juridiskaenheter/naringsgren/96210/full') {
        const cur = u.searchParams.get('cursorId');
        if (!cur) return send(200, { jes: Array.from({ length: 1000 }, (_, i) => page1Row(i, stub.mut)), pagination: { nextCursorId: 1000, limit: 1000, hasMore: true } });
        return send(200, { jes: page2(), pagination: { nextCursorId: null, limit: 1000, hasMore: false } });
      }
      // EW-DEMO-WALK: the electricians' list (rows without a main SNI are added in the test near the end)
      if (u.pathname === '/v1/juridiskaenheter/naringsgren/43210/full') return send(200, { jes: stub.el || [], pagination: { nextCursorId: null, limit: 1000, hasMore: false } });
      return send(404, { title: 'Not Found' });
    }
    if (u.pathname === '/v1/places:searchText') {
      const body = JSON.parse(raw || '{}');
      stub.gCalls.push({ kind: 'search', mask: req.headers['x-goog-fieldmask'], key: req.headers['x-goog-api-key'], body });
      const hit = Object.entries(GOOGLE).find(([name]) => body.textQuery.startsWith(name + ','));
      return send(200, hit ? { places: [{ id: hit[1].id }] } : {});
    }
    if (u.pathname.startsWith('/v1/places/')) {
      const id = decodeURIComponent(u.pathname.slice('/v1/places/'.length));
      stub.gCalls.push({ kind: 'details', mask: req.headers['x-goog-fieldmask'], id });
      const hit = Object.values(GOOGLE).find(g => g.id === id);
      return send(200, hit && hit.site ? { websiteUri: hit.site } : {});
    }
    send(404, {});
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const STUB = `http://127.0.0.1:${server.address().port}`;

// Allt annat än låtsasservern (hemsidekontrollen) får låtsade sidor; inget går ut på nätet.
const realFetch = globalThis.fetch;
const sites = {
  'https://salong0-sandviken.se/': `<html><head><meta name="viewport" content="width=device-width"><title>Salong 0</title></head><body>${'Välkommen till Salong Nummer 0 i Sandviken. '.repeat(6)} © 2026</body></html>`,
};
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith(STUB)) return realFetch(input, init);
  if (sites[url]) {
    const r = new Response(sites[url], { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    Object.defineProperty(r, 'url', { value: url });
    return r;
  }
  throw new TypeError('fetch failed');
};

// ── Workern ─────────────────────────────────────────────────
const PW = 'test-losenord-123';
const env = { DB: D1, ADMIN_PASSWORD: PW, SCB_API_KEY: 'scb-test-key', SCB_API_BASE: STUB + '/v1', GOOGLE_MAPS_KEY: 'g-test-key', GOOGLE_API_BASE: STUB };
const ctx = { waitUntil() {} };
const SITE = 'https://enkelwebben.se';
const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: PW }) }), env, ctx);
eq(login.status, 303, 'inloggning');
const cookie = login.headers.get('set-cookie').split(';')[0];
async function call(path, body, e = env) {
  const init = body === undefined ? { headers: { cookie } } : { method: 'POST', headers: { cookie, 'x-ew': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) };
  const r = await worker.fetch(new Request(SITE + '/api/admin/' + path, init), e, ctx);
  return { status: r.status, data: await r.json() };
}

// Befintliga poster från andra källor (för dubblettkontrollen).
const gkey = s => 'g:' + createHash('sha256').update('ew-g|' + s).digest('hex').slice(0, 24);
db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, phone, phone_display, city, area) VALUES ('osm', 'n1', 'Klippstugan', 'klippstugan', '+4626999001', '026-99 90 01', 'Sandviken', 'Sandviken')`).run();
db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, has_phone, area) VALUES ('google', 'ChIJgoogle_lisa_123', '', ?, 1, 'Sandviken')`).run(gkey(L.normName('Frisör Lisa AB')));

// ── Status och felfall ──────────────────────────────────────
eq((await call('scb/status')).data, { configured: true });
eq((await call('scb/status', undefined, { ...env, SCB_API_KEY: undefined })).data, { configured: false });
let r = await call('scb/page', { sni: '96.210', kommun: '2181' }, { ...env, SCB_API_KEY: undefined });
eq(r.status, 503, 'utan nyckel'); ok(/SCB_API_KEY/.test(r.data.error));
eq((await call('scb/page', { sni: '47.750', kommun: '2181' })).status, 400, 'okänd bransch');
eq((await call('scb/page', { sni: '96.210', kommun: '21' })).status, 400, 'fel kommunkod');
eq((await call('scb/page', { sni: '96.210', kommun: '2181', cursor: 'x' })).status, 400, 'fel sidmarkör');
eq(stub.scbCalls.length, 0, 'felaktiga frågor når aldrig SCB');
const anon = await worker.fetch(new Request(SITE + '/api/admin/scb/page', { method: 'POST', headers: { 'x-ew': '1' }, body: '{}' }), env, ctx);
eq(anon.status, 401, 'inte inloggad');
stub.scbStatus = 401;
r = await call('scb/page', { sni: '96.210', kommun: '2181', area: 'Sandviken' });
eq(r.status, 502); ok(/nyckeln/.test(r.data.error), 'begripligt fel när SCB nekar nyckeln');
stub.scbStatus = 200; stub.scbCalls.length = 0; SCB.resetCodeCache();

// ── Sida 1: 1 000 rader, bara rätt salonger sparas ─────────
const t0 = Date.now();
r = await call('scb/page', { sni: '96.210', kommun: '2181', area: 'Sandviken' });
const wall = Date.now() - t0;
eq(r.status, 200, JSON.stringify(r.data));
const p1 = r.data;
eq([p1.received, p1.added, p1.existing, p1.matched], [1000, 100, 0, 0]);
eq(p1.dropped, { form: 50 + 167, closed: 50, kommun: 333, block: 150, size: 50, sni: 50, chain: 50, duplicate: 0, invalid: 0 });
eq(Object.values(p1.dropped).reduce((a, b) => a + b, 0) + p1.added + p1.existing + p1.matched, p1.received, 'antalen går ihop');
eq([p1.hasMore, p1.nextCursor, p1.sizeFilter], [true, 1000, true]);
eq(stub.scbCalls.length, 3, 'två kodtabeller och en sida');
ok(stub.scbCalls.includes('/v1/juridiskaenheter/naringsgren/96210/full?limit=1000'), 'första sidan utan markör');
eq([...stub.scbKeys], ['scb-test-key'], 'nyckeln skickas i X-API-Key');
const scbRows = rows("SELECT * FROM leads WHERE source = 'scb'");
eq(scbRows.length, 100);
ok(scbRows.every(x => L.isLegalEntityNr(x.org_nr) && x.org_nr === x.source_id), 'bara organisationsnummer för juridiska personer');
ok(scbRows.every(x => x.city === 'Sandviken' && x.area === 'Sandviken' && x.kind === 'salon'), 'ort i vanlig form');
ok(scbRows.every(x => x.web_status === 'unchecked' && x.chain === 0), 'väntar på hemsidekontrollen');
const withMail = scbRows.find(x => x.email), noMail = scbRows.find(x => !x.email);
eq(withMail.score - noMail.score, 5, 'e-postbonus'); ok(/e-post utan spärr/.test(withMail.why));
// Ingen enskild firma och inget personnummer någonstans i databasen.
const dump = JSON.stringify(rows('SELECT * FROM leads'));
ok(!/Firma Person/.test(dump), 'inga enskilda firmor sparade');
const pnrs = Array.from({ length: 1000 }, (_, i) => page1Row(i)).filter(x => isPnr(x.orgNr)).map(x => x.orgNr);
eq(pnrs.length, 217); ok(pnrs.every(p => !dump.includes(p) && !dump.includes(p.replace('-', ''))), 'inga personnummer i tabellen');
ok(rows("SELECT * FROM leads WHERE source = 'scb' AND name LIKE '% HB'").length === 50, 'handelsbolag sparas');

// Tid: filtret för en sida ska ta några millisekunder CPU (Workers gratisplan: 10 ms per anrop).
const pageJson = JSON.stringify({ jes: Array.from({ length: 1000 }, (_, i) => page1Row(i)), pagination: { hasMore: true, nextCursorId: 1000 } });
const cctx = { kommun: '2181', sni: '96.210', okJur: ['31', '49'], okSize: ['1', '2'], blocklist: [] };
for (let k = 0; k < 3; k++) JSON.parse(pageJson).jes.forEach(x => L.scbKeep(x, cctx) && L.scbToLead(x, 'Sandviken')); // uppvärmning
// Synkron kod i en tråd: väggtid = CPU-tid. Snitt av 20 körningar (Windows cpuUsage är för grov).
let kept = 0;
const c0 = performance.now();
for (let k = 0; k < 20; k++) { kept = 0; for (const x of JSON.parse(pageJson).jes) if (L.scbKeep(x, cctx).keep && L.scbToLead(x, 'Sandviken')) kept++; }
const cpuMs = (performance.now() - c0) / 20;
eq(kept, 100);
console.log(`  En sida (${Math.round(pageJson.length / 1024)} kB): JSON + filter ${cpuMs.toFixed(1)} ms CPU, hela anropet inkl. SQLite ${wall} ms.`);
ok(cpuMs < 30, 'filtret för en sida går fort');

// ── Sida 2: dubbletter mot andra källor och på samma sida ───
r = await call('scb/page', { sni: '96.210', kommun: '2181', area: 'Sandviken', cursor: 1000 });
const p2 = r.data;
eq([p2.received, p2.added, p2.matched, p2.dropped.duplicate, p2.dropped.form, p2.hasMore, p2.nextCursor], [6, 2, 2, 1, 1, false, null]);
ok(stub.scbCalls.includes('/v1/juridiskaenheter/naringsgren/96210/full?limit=1000&cursorId=1000'), 'sidmarkören skickas vidare');
eq(stub.scbCalls.filter(c => c.includes('kodtabeller')).length, 2, 'kodtabellerna hämtas en gång');
eq(one("SELECT org_nr FROM leads WHERE source = 'osm'").org_nr, L.scbToLead(page2()[0], 'x').org_nr, 'OSM-posten får org.nr, inget annat ändras');
eq(one("SELECT name, phone FROM leads WHERE source = 'osm'"), { name: 'Klippstugan', phone: '+4626999001' });
eq(one("SELECT org_nr, name FROM leads WHERE source = 'google'"), { org_nr: L.scbToLead(page2()[1], 'x').org_nr, name: '' }, 'Google-posten hittas via hashat namn');
eq(rows("SELECT name FROM leads WHERE source = 'scb' AND name IN ('Hårhuset', 'Ny Salong AB') ORDER BY name").map(x => x.name), ['Hårhuset', 'Ny Salong AB']);

// ── Om igen: inget dubbleras ────────────────────────────────
r = await call('scb/page', { sni: '96.210', kommun: '2181', area: 'Sandviken' });
eq([r.data.added, r.data.existing, r.data.stopped], [0, 100, 0], 'samma sida en gång till sparar inget nytt');
r = await call('scb/page', { sni: '96.210', kommun: '2181', area: 'Sandviken', cursor: 1000 });
eq([r.data.added, r.data.existing, r.data.matched, r.data.dropped.duplicate], [0, 2, 2, 1], 'HB-tvillingen läggs inte till vid andra körningen');
eq(one("SELECT COUNT(*) AS n FROM leads").n, 104);

// ── Spärr eller nedläggning efter importen ──────────────────
db.prepare("UPDATE leads SET notes = 'ring efter lunch' WHERE source_id = ?").run(L.scbToLead(page1Row(0), 'x').org_nr);
db.prepare("UPDATE leads SET ordered = 1 WHERE source_id = ?").run(L.scbToLead(page1Row(40), 'x').org_nr);
stub.mut = { 0: { reklamSparrTyp: 2 }, 20: { slutDat: '2026-12-01' }, 40: { telefonSparrTyp: 3 } };
r = await call('scb/page', { sni: '96.210', kommun: '2181', area: 'Sandviken' });
eq([r.data.stopped, r.data.existing], [2, 97], 'spärrad och nedlagd tas ur ringlistan, beställd rörs inte');
eq(one('SELECT do_not_call, notes FROM leads WHERE source_id = ?', L.scbToLead(page1Row(0), 'x').org_nr), { do_not_call: 1, notes: 'ring efter lunch' });
eq(one('SELECT wrong_reason FROM leads WHERE source_id = ?', L.scbToLead(page1Row(20), 'x').org_nr).wrong_reason, 'closed');
eq(one('SELECT do_not_call FROM leads WHERE source_id = ?', L.scbToLead(page1Row(40), 'x').org_nr).do_not_call, 0);
stub.mut = {};
// En flagga som är NULL läses annars överallt som "inte satt" (mejlbar): spärren och nedläggningen måste nå de raderna också
// (EW-FAILCLOSED-b, 2026-12-24: "do_not_call = 0 AND ordered = 0" och "wrong_reason IS NULL" hoppade över dem).
const orgOf = i => L.scbToLead(page1Row(i), 'x').org_nr;
db.prepare('UPDATE leads SET do_not_call = NULL WHERE source_id = ?').run(orgOf(220));
db.prepare('UPDATE leads SET ordered = NULL WHERE source_id = ?').run(orgOf(240));
db.prepare("UPDATE leads SET wrong_reason = '', ordered = NULL WHERE source_id = ?").run(orgOf(260));
stub.mut = { 220: { reklamSparrTyp: 2 }, 240: { epostSparrTyp: 2 }, 260: { slutDat: '2026-12-01' } };
r = await call('scb/page', { sni: '96.210', kommun: '2181', area: 'Sandviken' });
eq(r.data.stopped, 3, 'NULL-flaggor spärras också');
eq(one('SELECT do_not_call FROM leads WHERE source_id = ?', orgOf(220)).do_not_call, 1, 'do_not_call NULL blir spärrad');
eq(one('SELECT do_not_call FROM leads WHERE source_id = ?', orgOf(240)).do_not_call, 1, 'ordered NULL (inte beställd) blir spärrad');
eq(one('SELECT wrong_reason FROM leads WHERE source_id = ?', orgOf(260)).wrong_reason, 'closed', "wrong_reason '' blir nedlagd");
stub.mut = {};

// ── Google bara för dem utan hemsida, bara plats-ID ─────────
const idOf = i => one('SELECT id FROM leads WHERE source_id = ?', L.scbToLead(page1Row(i), 'x').org_nr).id;
const [a, b, c, d] = [idOf(60), idOf(80), idOf(100), idOf(120)];
// Låtsas att den gratis kontrollen är klar: a, b, c utan hemsida, d har en.
db.prepare("UPDATE leads SET web_status = 'none', web_checked_at = datetime('now') WHERE id IN (?, ?, ?)").run(a, b, c);
db.prepare("UPDATE leads SET web_status = 'ok', web_checked_at = datetime('now') WHERE id = ?").run(d);
GOOGLE[`Salong Nummer 60 AB`] = { id: 'ChIJ_place_with_site_00', site: 'https://salong0-sandviken.se/' };
GOOGLE[`Salong Nummer 80 AB`] = { id: 'ChIJ_place_without_site', site: null };
sites['https://salong0-sandviken.se/'] = sites['https://salong0-sandviken.se/'].replaceAll('Salong Nummer 0', 'Salong Nummer 60');
const before = one(`SELECT name, phone, email, street FROM leads WHERE id = ?`, a);
r = await call('google/findsite', { ids: [a, b, c, d, idOf(140), 999999] });
eq(r.status, 200, JSON.stringify(r.data));
eq([r.data.checked, r.data.found, r.data.noSite, r.data.noPlace, r.data.stopped], [3, 1, 1, 1, null]);
const searches = stub.gCalls.filter(g => g.kind === 'search'), details = stub.gCalls.filter(g => g.kind === 'details');
eq(searches.length, 3, 'en ID-sökning per salong utan hemsida, ingen för den som har en');
ok(searches.every(g => g.mask === 'places.id'), 'fältmasken är exakt places.id (gratis-SKU:n)');
ok(searches.every(g => g.key === 'g-test-key' && g.body.regionCode === 'SE' && /, Storgatan \d+, Sandviken$/.test(g.body.textQuery)), 'namn, gata, ort');
eq(details.length, 2, 'salongsuppslag bara för dem som fick ett ID');
ok(details.every(g => g.mask === 'websiteUri'), 'uppslaget hämtar bara hemsidan');
const ra = one('SELECT * FROM leads WHERE id = ?', a);
eq([ra.place_id, ra.web_status, ra.web_url, ra.web_host], ['ChIJ_place_with_site_00', 'ok', null, gkey('salong0-sandviken.se')], 'Googles länk sparas inte, värden hashas');
ok(ra.google_checked_at && JSON.parse(ra.web_info).viaGoogle, 'markerad som kontrollerad via Google');
eq({ name: ra.name, phone: ra.phone, email: ra.email, street: ra.street }, before, 'inget annat från Google sparas');
const rb = one('SELECT * FROM leads WHERE id = ?', b), rc = one('SELECT * FROM leads WHERE id = ?', c);
eq([rb.place_id, rb.web_status, !!rb.google_checked_at], ['ChIJ_place_without_site', 'none', true]);
eq([rc.place_id, rc.web_status, !!rc.google_checked_at], [null, 'none', true]);
eq(r.data.usage.idsearch.day, 3); eq(r.data.usage.details.day, 2);
eq(r.data.leads.map(l => l.id).sort((x, y) => x - y), [a, b, c].sort((x, y) => x - y));
// Inget Google-anrop för den som redan är kontrollerad.
const callsBefore = stub.gCalls.length;
r = await call('google/findsite', { ids: [a, b, c] });
eq([r.data.checked, stub.gCalls.length], [0, callsBefore], 'redan kontrollerade frågas inte igen');
eq((await call('google/findsite', { ids: [one("SELECT id FROM leads WHERE source = 'osm'").id] })).data.checked, 0, 'bara SCB-poster');

// Taken: dagens salongsuppslag slut -> ID sparas, uppslaget görs inte, resten väntar.
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const e1 = idOf(160), e2 = idOf(180);
db.prepare("UPDATE leads SET web_status = 'possible', web_checked_at = datetime('now') WHERE id IN (?, ?)").run(e1, e2);
GOOGLE['Salong Nummer 160 AB'] = { id: 'ChIJ_place_capped_160', site: 'https://x.se/' };
db.prepare("UPDATE google_usage SET n = 32 WHERE period = ? AND sku = 'details'").run(day);
let g0 = stub.gCalls.length;
r = await call('google/findsite', { ids: [e1, e2] });
ok(/Dagens gräns för Google-salongsuppslag/.test(r.data.stopped), 'stannar vid dagens gräns');
eq(stub.gCalls.slice(g0).map(g => g.kind), ['search'], 'inget uppslag efter gränsen');
eq([one('SELECT place_id, google_checked_at FROM leads WHERE id = ?', e1)], [{ place_id: 'ChIJ_place_capped_160', google_checked_at: null }], 'ID sparat, uppslaget görs i morgon');
eq(one("SELECT n FROM google_usage WHERE period = ? AND sku = 'details'", day).n, 32, 'räknaren går inte över taket');
// Nästa dag (taket nollställt): ingen ny ID-sökning, bara uppslaget.
db.prepare("UPDATE google_usage SET n = 2 WHERE period = ? AND sku = 'details'").run(day);
g0 = stub.gCalls.length;
await call('google/findsite', { ids: [e1] });
eq(stub.gCalls.slice(g0).map(g => g.kind), ['details'], 'sparat ID återanvänds');
// ID-sökningarnas skyddsnät: vid taket anropas Google inte alls.
db.prepare("UPDATE google_usage SET n = 200 WHERE period = ? AND sku = 'idsearch'").run(day);
g0 = stub.gCalls.length;
r = await call('google/findsite', { ids: [e2] });
ok(/ID-sökningar/.test(r.data.stopped)); eq(stub.gCalls.length, g0, 'ingen fråga till Google vid taket');

// CSV-exporten har org.nr och kartlänk för SCB-salonger med plats-ID.
const csv = await (await worker.fetch(new Request(SITE + '/api/admin/export.csv', { headers: { cookie } }), env, ctx)).text();
ok(csv.split('\r\n')[0].includes(';org_nr;google_maps;'), 'org_nr i exporten');
ok(csv.includes('place_id:ChIJ_place_with_site_00'), 'kartlänk från plats-ID');

// EW-DEMO-WALK (2026-12-23): a row from the electricians' list that has no main SNI (naringsgrenar missing or empty)
// was saved as kind 'salon', so the electrician would get a hair-salon demo ('Professionell hårvård'). It now gets the
// kind of the list it came from.
stub.el = [base(3001, { namn: 'Strömbrytarn El AB', naringsgrenar: undefined }), base(3002, { namn: 'Kabelkungen El AB', naringsgrenar: [] })];
r = await call('scb/page', { sni: '43.210', kommun: '2181', area: 'Sandviken' });
eq([r.status, r.data.added], [200, 2], JSON.stringify(r.data));
eq(rows("SELECT kind FROM leads WHERE name IN ('Strömbrytarn El AB', 'Kabelkungen El AB')").map(x => x.kind), ['trades', 'trades'], 'elfirma utan huvudbransch blir trades, inte salong');
eq(L.scbToLead(base(3003, { naringsgrenar: undefined }), 'Gävle', '43.221').kind, 'plumbing', 'listans bransch när raden saknar huvudbransch');
eq(L.scbToLead(base(3003, { naringsgrenar: undefined }), 'Gävle').kind, 'salon', 'utan lista: som förut');
eq(L.scbToLead(base(3003), 'Gävle', '43.210').kind, 'salon', 'radens egen huvudbransch går före listan');
server.close();
console.log(`${n} kontroller av SCB-flödet gick igenom.`);

// Elfirmor (SNI 43.210, 2026-12-17): accepted as a niche and saved as kind 'trades' (they get the mall3 demo).
{
  const r = JSON.parse(JSON.stringify(page1Row(0)));
  r.naringsgrenar = [{ naringsgren: '43.210', rangordning: 1 }];
  eq(L.scbToLead(r, 'Gävle').kind, 'trades', 'elfirma blir kind trades');
  r.naringsgrenar = [{ naringsgren: '96.220', rangordning: 1 }];
  eq(L.scbToLead(r, 'Gävle').kind, 'beauty', 'skönhetsvård är kvar beauty');
  eq(SCB.SCB_NICHES['43210'], 'Elinstallationer', 'elinstallationer finns som bransch');
}
// VVS-firmor (SNI 43.221, plan C4): kind 'plumbing' (mall3-vvs demo).
{
  const r = JSON.parse(JSON.stringify(page1Row(0)));
  r.naringsgrenar = [{ naringsgren: '43.221', rangordning: 1 }];
  eq(L.scbToLead(r, 'Gävle').kind, 'plumbing', 'VVS-firma blir kind plumbing');
  eq(SCB.SCB_NICHES['43221'], 'VVS-arbeten', 'VVS-arbeten finns som bransch');
  r.naringsgrenar = [{ naringsgren: '43.341', rangordning: 1 }];
  eq(L.scbToLead(r, 'Gävle').kind, 'painting', 'målerifirma blir kind painting');
  eq(SCB.SCB_NICHES['43341'], 'Måleriarbeten', 'måleriarbeten finns som bransch');
}
