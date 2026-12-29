// Tester för src/leads.js (hur salonger bedöms). Kör: node tests/leads.test.mjs
import assert from 'node:assert/strict';
import * as L from '../src/leads.js';

let n = 0;
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const ok = (v, m) => { assert.ok(v, m); n++; };

// Telefonnummer
eq(L.normPhone('054-12 34 56'), '+4654123456');
eq(L.normPhone('+46 (0)70 123 45 67'), '+46701234567');
eq(L.normPhone('0046 8 123 456 78'), '+46812345678');
eq(L.normPhone('+46 054 12 34 56'), '+4654123456');
eq(L.normPhone('070-123 45 67; 054-11 22 33'), '+46701234567');
eq(L.normPhone('hej'), null);
eq(L.normPhone(''), null);
eq(L.fmtPhone('+46701234567'), '070-123 45 67');
eq(L.fmtPhone('+46812345678'), '08-123 456 78');
eq(L.fmtPhone('+4654123456'), '054-12 34 56');

// Länkar
eq(L.classifyUrl('https://www.bokadirekt.se/places/salong-x-123').kind, 'bokadirekt');
eq(L.classifyUrl('https://m.facebook.com/salongx').kind, 'social');
eq(L.classifyUrl('https://www.instagram.com/salongx').kind, 'social');
eq(L.classifyUrl('https://www.timma.se/salongx').platform, 'Timma');
eq(L.classifyUrl('https://salongx.se').kind, 'site');
eq(L.fixUrl('salongx.se'), 'https://salongx.se/');
eq(L.fixUrl('localhost'), null);

// Kedjor och osäkra
eq(L.judgeLead({ name: 'Nikita Hair Karlstad' }).chain, 1);
eq(L.judgeLead({ name: 'Cutters' }).chain, 1);
eq(L.judgeLead({ name: 'Salong Björn Axén' }).chain, 1);
eq(L.judgeLead({ name: 'Salong Strand' }).chain, 0);
eq(L.judgeLead({ name: 'Hårfin', brand: 'Q123' }).chain, 1);
eq(L.judgeLead({ name: 'Klipp & Stil' }, [{ kind: 'name', pattern: 'klipp och stil' }]).chain, 1);
eq(L.judgeLead({ name: 'X', website: 'https://www.kedja.se' }, [{ kind: 'domain', pattern: 'kedja.se' }]).chain, 1);
ok(L.judgeLead({ name: 'Nagelstudio Lisa' }).unsure);
eq(L.judgeLead({ name: 'Hår & Naglar Lisa' }).unsure, null);
// W46b: hantverkare med namn från en annan bransch (6 av 7 fel bransch i handkollen 2026-12-22)
for (const [name, kind] of [['KELOMEC-Underentreprenaden AB', 'trades'], ['TNT Säkerhet AB', 'trades'], ['BERGHOGENS MASKIN AKTIEBOLAG', 'painting'],
  ['EKA Solceller AB', 'plumbing'], ['Gävle Kylarservice AB', 'plumbing'], ['LL EL O LINJEENTREPRENAD AKTIEBOLAG', 'trades']]) {
  ok(L.wrongTrade({ name, kind }), name);
  ok(/annan bransch/.test(L.judgeLead({ name, kind }).unsure), name + ' unsure');
}
// ... men inte riktiga hantverkare (samma handkoll) eller salonger
for (const [name, kind] of [['ANDERS EDH VVS OCH KYLA AKTIEBOLAG', 'plumbing'], ['Stockholms El & Kyla AB', 'trades'], ['Olsen Energi i Trollhättan AB', 'trades'],
  ['Lövblad Montage och Service AB', 'trades'], ['Regnsäters Elkraft & Fastighetsservice AB', 'trades'], ['Målerimästarna AB', 'painting']]) {
  eq(L.wrongTrade({ name, kind }), null, name);
  eq(L.judgeLead({ name, kind }).unsure, null, name + ' unsure');
}
eq(L.wrongTrade({ name: 'Säkerhetsfrisören', kind: 'salon' }), null, 'only trade kinds');
// EW-DEMO-SWEEP 2026-12-23: real pool names that got a demo for the wrong trade
for (const [name, kind] of [['Mariebergs Brasvärme & Solenergi i Kungens Kurva AB', 'plumbing'], ['Breids Kaminer AB', 'plumbing'], ['7H Kamincenter AB', 'plumbing'],
  ['FIREPROTECTION SWEDEN AB', 'plumbing'], ['LIDKÖPINGS BRANDSERVICE AB', 'trades'], ['SÖRÄNGETS BLÄSTERSERVICE AKTIEBOLAG', 'painting'],
  ['Svenska takmontage AB', 'trades'], ['Adams Cistern & Rörisolering AB', 'painting'], ['J.R Kabel-TV AB', 'trades'], ['Östjim Invest Holding AB', 'trades'],
  ['Aurora Event & Produktion AB', 'salon'], ['Little italy barbersupplier AB', 'salon']]) {
  ok(L.wrongTrade({ name, kind }), name);
  ok(/annan bransch/.test(L.judgeLead({ name, kind }).unsure), name + ' unsure');
}
// ... and the real firms next to them in the same pool stay
for (const [name, kind] of [['Kyl & VVS-teknik i Gävle AB', 'plumbing'], ['Brandt El AB', 'trades'], ['El - Tele & Dataservice M S i Gävle AB', 'trades'],
  ['Koppla El & Larm i Uppland AB', 'trades'], ['Investera Måleri AB', 'painting'], ['Hair & Health Investment i Gävle AB', 'salon'],
  ['Klinik Pangea Hud & Spa i Uddevalla AB', 'beauty'], ['Johnsson\'s Herrfrisering AB', 'salon'], ['Eventyr Frisör AB', 'salon'], ['Takt El AB', 'trades']]) {
  eq(L.wrongTrade({ name, kind }), null, name);
}
eq(L.wrongTrade({ name: 'Maskin AB' }), null, 'no kind = not a trade');

// Domängissningar
ok(L.guessDomains('Salong Hårfin').includes('salongharfin.se'));
ok(L.guessDomains('Salong Hårfin').includes('harfin.se'));
ok(L.guessDomains('Frisör Anna & Co').length <= 10);
ok(L.guessDomains('Creative Cuts Sweden AB').includes('creativecuts.se'), 'landet i namnet utelämnas ofta');
ok(L.guessDomains('STIL Frisör Gävle AB', { city: 'Gävle' }).includes('stilgavle.com'));
ok(!L.guessDomains('Lekri Aktiebolag').some(d => d.includes('aktiebolag')), 'bolagsformen hör inte till domänen');
ok(L.guessDomains('Salong Popp i Topp AB').includes('poppitopp.se'), 'småord räknas i domänen');
ok(L.guessDomains('Studio Trend Gävle AB', { city: 'Gävle' }).includes('studiotrend.se'), 'orten i namnet utelämnas ofta');
ok(L.guessDomains('Sakhorns Salong AB').includes('sakhornssalong.com'));
ok(L.guessDomains('Freddes VVS AB', { email: 'freddes.vvs.gavle@gmail.com' }).includes('freddesvvsgavle.se'), 'namnet i gratisadressen');
ok(!L.guessDomains('Freddes VVS AB', { email: 'kalle77@gmail.com' }).some(d => d.includes('kalle77')), 'en adress utan firmanamnet är ingen gissning');

// Hemsidekontroll v2 (Atlas W1, 2026-12-21): sidor som den gamla kontrollen missade på riktiga företag
{
  const page = (title, text) => `<html><head><title>${title}</title></head><body>${text}</body></html>`;
  const web = {
    'https://www.barawww.se/': page('Bara WWW', 'Vi hjälper dig med allt inom VVS. '.repeat(6)),
    'https://skript.se/': page('Skript Måleri i Gävle', ''),
    'https://tomhotell.se/': page('Hosted By One.com | Webhosting made simple', 'Welcome to one.com, a web host. '.repeat(10)),
    'https://norrbo.com/': page('Welcome', 'Norrbo in Canada sells things to people. '.repeat(6)),
    'https://sakrahus.com/': page('Säkrahus', 'Säkrahus finns i Gävle och hjälper dig. '.repeat(6)),
  };
  web['https://poppitopp.se/'] = page('Salong Poppitopp', 'Popp i Topp, välkommen till oss. '.repeat(6));
  web['https://berglofelochror.se/'] = page('Hem - Berglöf El &amp; Rör AB', 'Berglöf El och Rör hjälper dig. '.repeat(6));
  web['https://dhfasad.se/'] = page('DH Fasad i Stockholm', 'DH Fasad i Stockholm hjälper dig. '.repeat(6));
  const f = async u => {
    if (u.includes('seg.se')) throw Object.assign(new Error('t'), { name: 'TimeoutError' });
    if (u.includes('trasig.se')) return { ok: false, status: 503, url: u, headers: new Headers({ 'content-type': 'text/html' }), text: async () => 'fel' };
    if (u.includes('finnsinte.se')) return { ok: false, status: 530, url: u, headers: new Headers({ 'content-type': 'text/html' }), text: async () => 'error code: 1016' };
    if (!web[u]) throw new TypeError('fetch failed');
    return { ok: true, status: 200, url: u, headers: new Headers({ 'content-type': 'text/html' }), text: async () => web[u] };
  };
  const st = async l => { const x = await L.checkLead({ city: 'Gävle', ...l }, f); return x.web_status; };
  eq(await st({ name: 'Annat Namn AB', email: 'info@barawww.se' }), 'possible', 'sidan svarar bara med www');
  eq(await st({ name: 'Skript Måleri AB', email: 'info@skript.se' }), 'possible', 'sida byggd av skript: titeln räcker');
  eq(await st({ name: 'Tomhotell AB', email: 'info@tomhotell.se' }), 'none', 'webbhotellets tomma sida är ingen hemsida');
  eq(await st({ name: 'Seg AB', email: 'info@seg.se' }), 'possible', 'servern hann inte svara: aldrig "ingen hemsida"');
  eq(await st({ name: 'Trasig AB', email: 'info@trasig.se' }), 'possible', 'tillfälligt fel på egna domänen: aldrig "ingen hemsida"');
  eq(await st({ name: 'Borta AB', email: 'info@finnsinte.se' }), 'none', 'Cloudflares 530 = domänen finns inte');
  eq(await st({ name: 'Norrbo Trollhättan AB', city: 'Trollhättan' }), 'none', '.com utan orten och utan namnet som titel');
  eq(await st({ name: 'Salong Popp i Topp AB' }), 'possible', 'hela namnet som domän och titel räcker utan ort');
  eq(await st({ name: 'Salong Popp i Topp AB', email: 'poppitopp@gmail.com' }), 'possible');
  eq(await st({ name: 'Berglöf El & Rör AB' }), 'possible', '&amp; i titeln');
  eq(await st({ name: 'DH Fasad Gävle AB' }), 'none', 'namne i en annan stad är inte företagets sida');
  eq(await st({ name: 'Norrbo AB' }), 'none', '.com-gissning utan rätt ort räknas inte');
  eq(await st({ name: 'Säkrahus AB' }), 'ok', '.com-gissning med namn och ort');
  const none = await L.checkLead({ name: 'Finns Ej AB', city: 'Gävle' }, f);
  eq([none.web_status, none.info.v], ['none', L.CHECK_V], '"ingen hemsida" sparar kontrollens version');
}

// Falsklarm från W41 (2026-12-22): webbhotellens tomma sidor, LinkedIn och fortnox.se gav "möjlig hemsida"
{
  const page = (title, text) => `<html><head><title>${title}</title></head><body>${text}</body></html>`;
  const ad = 'Registrera en ny domän hos oss. Webbhotell, e-post och hemsidebyggare till bra priser. '.repeat(4);
  const salon = page('Salong Exempel', 'Salong Exempel i Gävle, ring 026-12 34 56. Klippning och färg. '.repeat(4));
  const web = {
    'https://tomwebsupport.se/': page('Websupport | En av Europas största leverantörer av Webbhotell och Domännamn!',
      '<h1>Det finns inget <br> på den här<br> domänen än</h1><p>Det kan finnas flera anledningar till att inget innehåll visas.</p>' + ad),
    'https://tomdoman.se/': page('Domänen tomdoman.se är parkerad', '<h1>Domänen tomdoman.se är parkerad</h1>Den här domänen är aktiv, men har ännu inget innehåll. ' + ad),
    'https://salongexempel.se/': salon,
    'https://flyttat.se/': page('Flyttat Måleri', 'Domänen flyttat.se är vår nya adress. Flyttat Måleri i Gävle målar hus. '.repeat(3)),
    'https://magnuslinde.se/': page('Magnus Linde | LinkedIn', 'Magnus Linde, målare i Gävle. Se hela profilen på LinkedIn. '.repeat(3)),
    'https://fortnox.se/': page('Fortnox – bokföring', 'Bokföring och fakturering för företag i hela Sverige. '.repeat(6)),
    'https://exempelbygg.se/': page('Exempelbygg', 'Exempelbygg bygger hus. '.repeat(6)),
  };
  const f = async u => {
    if (!web[u]) throw new TypeError('fetch failed');
    const final = u === 'https://magnuslinde.se/' ? 'https://se.linkedin.com/in/magnuslinde' : u;
    return { ok: true, status: 200, url: final, headers: new Headers({ 'content-type': 'text/html' }), text: async () => web[u] };
  };
  const st = async l => (await L.checkLead({ city: 'Gävle', ...l }, f)).web_status;
  // 1. Webbhotellens tomma sidor räknas som parkerade, både som angiven hemsida och som egen e-postdomän
  ok(L.analyzeHtml(web['https://tomwebsupport.se/']).parked, 'Websupports tomma sida känns igen på rubriken');
  eq(await st({ name: 'Tom AB', website: 'tomwebsupport.se' }), 'parked');
  eq(await st({ name: 'Tom AB', email: 'info@tomwebsupport.se' }), 'none', 'Websupports tomma sida är ingen hemsida');
  eq(await st({ name: 'Tom AB', website: 'tomdoman.se' }), 'parked', '"Domänen x.se är parkerad"');
  eq(await st({ name: 'Tom AB', email: 'info@tomdoman.se' }), 'none');
  ok(L.analyzeHtml(page('Domanen tomdoman.se ar parkerad', ad)).parked, 'utan å/ä/ö');
  eq(await st({ name: 'Salong Exempel AB', website: 'salongexempel.se' }), 'ok', 'en vanlig salongssida är fortfarande en hemsida');
  eq(await st({ name: 'Flyttat Måleri AB', website: 'flyttat.se' }), 'ok', '"Domänen x.se är" utan "parkerad" är en vanlig sida');
  // 2. LinkedIn räknas som sociala medier
  eq(L.classifyUrl('https://se.linkedin.com/in/x').kind, 'social');
  eq(L.classifyUrl('https://www.linkedin.com/company/x').kind, 'social');
  eq(L.classifyUrl('https://linkedinfo.se/').kind, 'site', 'bara linkedin.com, inte namnar');
  eq(await st({ name: 'Magnus Linde AB' }), 'none', 'en gissad domän som leder till LinkedIn är ingen hemsida');
  // 3. fortnox.se räknas som gratis e-post
  eq(L.emailDomain('kund123@fortnox.se'), null);
  eq(L.emailDomain('info@exempelbygg.se'), 'exempelbygg.se', 'ett vanligt företags domän är inte gratis e-post');
  eq(await st({ name: 'Nagelstudio Exempel AB', email: 'kund123@fortnox.se' }), 'none', 'Fortnox sida är inte företagets');
  eq(await st({ name: 'Annat AB', email: 'info@exempelbygg.se' }), 'possible', 'egen domän provas som förut');
}

// Låtsade hemsidor
const sites = {
  'https://modern.se/': { status: 200, html: `<html><head><title>Modern Hår</title><meta name="viewport" content="width=device-width"></head><body>${'Välkommen till Modern Hår i Karlstad. '.repeat(10)} © 2026</body></html>` },
  'https://gammal.se/': { status: 200, html: `<html><head><title>Gammal</title></head><body><table>${'Klippning och färg. '.repeat(10)}</table>Copyright 2014 Gammal Salong</body></html>` },
  'https://medbd.se/': { status: 200, html: `<html><head><meta name="viewport" content="x"></head><body>${'Boka tid hos oss. '.repeat(10)} <a href="https://www.bokadirekt.se/places/medbd-555">Boka</a> © 2025</body></html>` },
  'https://parkerad.se/': { status: 200, html: '<html><body>Denna domän är parkerad hos Loopia. Domänen är till salu.</body></html>' },
  'https://omdirigerad.se/': { status: 200, url: 'https://www.bokadirekt.se/places/omdir-1', html: '<html>Bokadirekt</html>' },
  'https://salongharfin.se/': { status: 200, html: `<html><head><meta name="viewport" content="x"></head><body>${'Salong Hårfin – din frisör i Kristinehamn. '.repeat(5)} Ring 0550-123 45</body></html>` },
  'https://harfin.se/': { status: 200, html: `<html><body>${'Hårfin i Malmö, annan salong. '.repeat(10)}</body></html>` },
};
const fakeFetch = async (url) => {
  const s = sites[url];
  if (!s) throw new TypeError('fetch failed');
  const res = new Response(s.html, { status: s.status, headers: { 'content-type': 'text/html; charset=utf-8' } });
  Object.defineProperty(res, 'url', { value: s.url || url });
  return res;
};
const now = new Date('2026-12-06T12:00:00Z');

let r = await L.checkLead({ name: 'Modern Hår', website: 'modern.se', city: 'Karlstad' }, fakeFetch, now);
eq(r.web_status, 'ok'); eq(r.info.viewport, true); eq(r.info.year, 2026);
let s = L.scoreLead({ ...r, web_info: r.info, phone: '+4654123456' }, now);
ok(s.score < 30, 'modern hemsida ska få låg poäng: ' + s.score);

r = await L.checkLead({ name: 'Gammal', website: 'https://gammal.se' }, fakeFetch, now);
eq(r.web_status, 'ok'); eq(r.info.viewport, false); eq(r.info.year, 2014);
s = L.scoreLead({ ...r, web_info: r.info, phone: '+4654123456' }, now);
ok(s.score >= 70 && /mobilanpassad/.test(s.why) && /gammal/.test(s.why), JSON.stringify(s));

r = await L.checkLead({ name: 'Med BD', website: 'https://medbd.se' }, fakeFetch, now);
eq(r.bokadirekt_url, 'https://www.bokadirekt.se/places/medbd-555');

r = await L.checkLead({ name: 'Parkerad', website: 'https://parkerad.se' }, fakeFetch, now);
eq(r.web_status, 'parked');

r = await L.checkLead({ name: 'Omdirigerad', website: 'https://omdirigerad.se' }, fakeFetch, now);
eq(r.web_status, 'bokadirekt');

r = await L.checkLead({ name: 'Död', website: 'https://finnsinte.se' }, fakeFetch, now);
eq(r.web_status, 'dead');

r = await L.checkLead({ name: 'Bara BD', website: 'https://www.bokadirekt.se/places/x-1' }, fakeFetch, now);
eq(r.web_status, 'bokadirekt');
s = L.scoreLead({ ...r, phone: '+4654123456' }, now);
eq(s.score, 95);

// Ingen hemsida angiven: gissning hittar rätt salong (namn + ort), inte en namne i annan stad
r = await L.checkLead({ name: 'Salong Hårfin', city: 'Kristinehamn', phone: '+4655012345' }, fakeFetch, now);
eq(r.web_status, 'ok'); eq(r.info.guessedFrom, 'salongharfin.se');
r = await L.checkLead({ name: 'Hårfin', city: 'Karlstad' }, fakeFetch, now);
eq(r.web_status, 'possible', 'namne i annan stad ska bara bli "möjlig"');
r = await L.checkLead({ name: 'Ingen Sajt Alls', city: 'Arvika' }, fakeFetch, now);
eq(r.web_status, 'none');
s = L.scoreLead({ ...r, phone: '+4657012345' }, now);
eq(s.score, 85);
s = L.scoreLead({ ...r, phone: null }, now);
eq(s.score, 45);
r = await L.checkLead({ name: 'Ingen Sajt', facebook: 'https://facebook.com/x' }, fakeFetch, now);
eq(r.web_status, 'social');

eq(L.scoreLead({ chain: 1, chain_reason: 'x', web_status: 'none' }).score, 0);

// Rensning av inkommande poster
const c = L.cleanIncoming({ name: '  Salong <b>X</b>\n', phone: '054-11 22 33', website: 'x.se', lat: '59.4', lon: 'abc' }, 'Karlstad');
eq(c.city, 'Karlstad'); eq(c.phone, '+4654112233'); eq(c.lon, null); eq(c.website, 'https://x.se/');
eq(L.cleanIncoming({ name: '' }, 'X'), null);

// Google-svar: omvandling, typkontroll och poäng utan sparat nummer
const gp = L.normPlace({ id: 'ChIJabcdefghij12', displayName: { text: ' Salong Test ' }, internationalPhoneNumber: '+46 54-12 34 56',
  websiteUri: 'salongtest.se', googleMapsUri: 'javascript:alert(1)', primaryType: 'hair_salon', businessStatus: 'OPERATIONAL',
  addressComponents: [{ longText: 'Storgatan', types: ['route'] }, { longText: '3', types: ['street_number'] }, { longText: 'Karlstad', types: ['postal_town'] }],
  location: { latitude: 59.4, longitude: 13.5 } });
eq(gp.name, 'Salong Test'); eq(gp.phone, '+4654123456'); eq(gp.street, 'Storgatan 3'); eq(gp.city, 'Karlstad');
eq(gp.website, 'https://salongtest.se/'); eq(gp.maps_url, null, 'bara riktiga Google Maps-länkar');
eq(L.normPlace({ id: 'kort' }), null, 'ogiltigt plats-ID');
eq(L.googleTypeNote({ primary: 'hair_salon' }), null);
eq(L.googleTypeNote({ primary: 'barber_shop' }), null);
ok(/nagelsalong/.test(L.googleTypeNote({ primary: 'nail_salon' })));
eq(L.scoreLead({ web_status: 'none', phone: null, has_phone: 1 }, now).score, 85, 'nummer finns hos Google men sparas inte');
eq(L.scoreLead({ web_status: 'none', phone: null, has_phone: 0 }, now).score, 45);
ok(!L.GOOGLE_FIELDS.some(f => /review|rating|photo|editorial/i.test(f)), 'inga dyrare fält');

// Engångsrensning av samtalslistan (STOP_CALLS_SQL), körd mot en riktig SQLite i minnet
{
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE leads (id INTEGER PRIMARY KEY, source TEXT, name TEXT, ordered INTEGER DEFAULT 0, interested INTEGER DEFAULT 0,
    email_ok INTEGER DEFAULT 0, outcome TEXT, do_not_call INTEGER DEFAULT 0);
    CREATE TABLE calls (id INTEGER PRIMARY KEY, lead_id INTEGER, ts TEXT, result TEXT);
    CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT);`);
  const add = (id, extra = {}) => {
    const e = { source: "'osm'", ...extra }, cols = ['id', 'name', ...Object.keys(e)], vals = [id, `'Salong ${id}'`, ...Object.values(e)];
    db.exec(`INSERT INTO leads (${cols.join(',')}) VALUES (${vals.join(',')}); INSERT INTO calls (lead_id, result) VALUES (${id}, 'answered');`);
  };
  add(1);                                   // aldrig uppringd: raderas
  add(2, { outcome: "'not_interested'" }); // nej tack: behålls som spärr, utan samtal (EW-CALLLIST-NEJ)
  add(3, { do_not_call: 1 });              // ring inte: behålls som spärr, utan samtal
  add(4, { outcome: "'no_contact'" });     // kontakta inte: behålls som spärr, utan samtal
  add(5, { ordered: 1 });                  // beställt: behålls
  add(6, { interested: 1 });               // intresserad: behålls
  add(7, { email_ok: 1 });                 // vill ha mejl: behålls
  add(8, { outcome: "'email_info'" });     // vill ha mejl: behålls
  add(9, { outcome: "'callback'" });       // bad själv om samtal: behålls
  add(10, { source: "'scb'" });            // SCB-lead för mejl: rörs inte
  add(11, { source: "'google'" });         // Google-salong: raderas
  add(12, { outcome: 'NULL', interested: 'NULL' }); // tomma kolumner: raderas ändå
  // Beviset i /api/stats/outreach räknar med exakt samma villkor som rensningen (ett delat villkor, kan inte glida isär).
  ok(L.STOP_CALLS_SQL[0].endsWith(L.STOP_CALLS_WHERE) && L.STOP_CALLS_LEFT_SQL.endsWith(L.STOP_CALLS_WHERE), 'samma WHERE i DELETE och räkningen');
  eq(db.prepare(L.STOP_CALLS_LEFT_SQL).get().n, 3, 'före rensningen: 3 salonger träffas (1, 11, 12)');
  L.STOP_CALLS_SQL.forEach(sql => db.exec(sql));
  eq(db.prepare(L.STOP_CALLS_LEFT_SQL).get().n, 0, 'efter rensningen: inga kvar');
  const ids = db.prepare('SELECT id FROM leads ORDER BY id').all().map(r => r.id);
  eq(ids, [2, 3, 4, 5, 6, 7, 8, 9, 10], 'samtalslistan tömd utom de som bett om något och nej tack-spärrarna');
  eq(db.prepare('SELECT lead_id FROM calls ORDER BY lead_id').all().map(r => r.lead_id), [5, 6, 7, 8, 9, 10], 'samtal till raderade salonger och till spärrarna borta');
  ok(db.prepare("SELECT v FROM meta WHERE k = 'call_list_emptied'").get(), 'markerad som gjord');
  ok(L.STOP_CALLS_FROM >= '2026-12-19', 'körs tidigast natten mot 19 dec');
}

// Gallring efter 6 månader (RETENTION_SQL), körd mot en riktig SQLite i minnet
{
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE leads (id INTEGER PRIMARY KEY, name TEXT, phone TEXT, city TEXT, email TEXT, website TEXT, facebook TEXT,
    instagram TEXT, street TEXT, postcode TEXT, lat REAL, lon REAL, web_url TEXT, web_info TEXT, bokadirekt_url TEXT, notes TEXT,
    web_host TEXT, has_bokadirekt INTEGER, place_id TEXT, mail_host TEXT, mail_host_at TEXT, why TEXT, unsure TEXT, chain_reason TEXT, brand TEXT,
    ordered INTEGER DEFAULT 0, interested INTEGER DEFAULT 0, do_not_call INTEGER DEFAULT 0, wrong_reason TEXT, outcome TEXT,
    follow_up TEXT, last_call TEXT, emailed TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE calls (id INTEGER PRIMARY KEY, lead_id INTEGER, ts TEXT, result TEXT);`);
  const old = "datetime('now', '-7 months')", recent = "datetime('now', '-5 months')";
  const add = (id, extra = {}, when = old) => {
    const cols = ['id', 'name', 'phone', 'city', 'email', 'street', 'notes', 'created_at', 'updated_at', ...Object.keys(extra)];
    const vals = [id, `'Salong ${id}'`, "'+46701234567'", "'Karlstad'", "'a@b.se'", "'Storgatan 1'", "'anteckning'", when, when,
      ...Object.values(extra)];
    db.exec(`INSERT INTO leads (${cols.join(',')}) VALUES (${vals.join(',')}); INSERT INTO calls (lead_id, ts, result) VALUES (${id}, ${when}, 'no_answer');`);
  };
  add(1);                                              // inaktiv, ingen kontakt: raderas
  add(2, {}, recent);                                  // nyligen skapad: behålls
  add(3, { ordered: 1 });                              // beställt: behålls
  add(4, { interested: 1 });                           // intresserad: behålls
  add(5, { do_not_call: 1 });                          // ring inte: bantas
  add(6, { outcome: "'not_interested'" });            // nej tack: bantas
  add(7, { wrong_reason: "'has_site'" });              // har hemsida: bantas
  add(8, { follow_up: "date('now', '+10 days')" });    // kommande återkoppling: behålls
  add(9, { last_call: recent });                       // uppringd nyligen: behålls
  add(10, { emailed: "date('now', '-1 month')" });     // mejlad nyligen: behålls
  add(11, { follow_up: "date('now', '-30 days')" });   // gammal återkoppling: raderas
  const run = () => L.RETENTION_SQL.forEach(sql => db.exec(sql));
  run();
  const ids = db.prepare('SELECT id FROM leads ORDER BY id').all().map(r => r.id);
  eq(ids, [2, 3, 4, 5, 6, 7, 8, 9, 10], 'rätt salonger raderade');
  eq(db.prepare('SELECT lead_id FROM calls ORDER BY lead_id').all().map(r => r.lead_id), ids, 'samtal till raderade salonger borta');
  for (const id of [5, 6, 7]) {
    const r = db.prepare('SELECT name, phone, city, email, street, notes FROM leads WHERE id = ?').get(id);
    eq([r.email, r.street, r.notes], [null, null, null], `salong ${id}: kontaktuppgifter borttagna`);
    ok(r.name && r.phone && r.city, `salong ${id}: namn, telefon och ort kvar så att den inte rings igen`);
  }
  eq(db.prepare('SELECT email FROM leads WHERE id = 3').get().email, 'a@b.se', 'beställd salong orörd');
  run();
  eq(db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 9, 'en andra körning ändrar inget');
}

// SCB: filtret körs innan något sparas
{
  const ctx = { kommun: '2180', sni: '96.210', okJur: ['49', '31', '21'], okSize: ['1', '2'], blocklist: [{ kind: 'name', pattern: 'klippkedjan' }] };
  const good = {
    orgNr: '559123-4567', namn: 'Lindqvist & Berg Frisör AB', jurform: '49', kommunSate: '2180', anstKl: '1',
    reklamSparrTyp: 1, epostSparrTyp: 1, slutDat: null, aeAnt: 1, tel: '026-12 34 56', epost: 'Info@Klippverket.se',
    postAdress: { gatuAdress: 'Storgatan 1', postNr: '80320', postOrt: 'GÄVLE' },
    naringsgrenar: [{ rangordning: 2, naringsgren: '47750' }, { rangordning: 1, naringsgren: '96210' }],
  };
  eq(L.scbKeep(good, ctx), { keep: true });
  const why = patch => L.scbKeep({ ...good, ...patch }, ctx).reason;
  eq(why({ jurform: '10' }), 'form', 'enskild firma (annan juridisk form) bort');
  eq(why({ orgNr: '850101-1234', jurform: '49' }), 'form', 'personnummer bort även om formen är fel kodad');
  eq(why({ orgNr: '19850101-1234' }), 'form', 'personnummer med sekel bort');
  ok(L.isLegalEntityNr('16559123-4567') && L.isLegalEntityNr('969612-3456'), 'AB och HB med och utan 16-prefix');
  eq(why({ slutDat: '2026-03-01' }), 'closed');
  eq(why({ kommunSate: '2181' }), 'kommun');
  eq(why({ reklamSparrTyp: 2 }), 'block', 'reklamspärr');
  eq(why({ epostSparrTyp: 2 }), 'block', 'e-postspärr');
  eq(why({ telefonSparrTyp: 3 }), 'block', 'telefonspärr');
  eq(why({ reklamSparrTyp: 0 }), 'block', 'okänd kod räknas som spärr');
  eq(why({ anstKl: '5' }), 'size');
  eq(why({ naringsgrenar: [{ rangordning: 1, naringsgren: '47750' }, { rangordning: 2, naringsgren: '96210' }] }), 'sni', 'frisör bara som bisyssla');
  eq(why({ aeAnt: 3 }), 'chain', 'tre arbetsställen = kedja');
  eq(why({ namn: 'Klippkedjan Gävle AB' }), 'chain', 'blocklistan');
  eq(why({ namn: 'Nikita Hair AB' }), 'chain', 'känd kedja');
  eq(L.scbKeep({ ...good, reklamSparrTyp: undefined, epostSparrTyp: undefined }, ctx), { keep: true }, 'saknat spärrvärde räknas som ingen spärr [assumption]');
  eq(L.scbKeep({ ...good, kommunSate: '2181' }, { ...ctx, kommun: null, okSize: null, sni: null }), { keep: true }, 'utan ort, storlek och SNI i ctx');
  eq(L.scbKeep(null, ctx).reason, 'form');

  const l = L.scbToLead(good, 'Gävle');
  eq([l.source, l.source_id, l.org_nr, l.phone, l.email, l.street, l.postcode, l.city, l.area],
    ['scb', '5591234567', '5591234567', '+4626123456', 'info@klippverket.se', 'Storgatan 1', '80320', 'Gävle', 'Gävle'], 'ort i samma form som andra källor');
  eq(l.kind, 'salon');
  eq(L.scbToLead({ ...good, naringsgrenar: [{ rangordning: 1, naringsgren: '96220' }] }, 'Gävle').kind, 'beauty', 'skönhetsvård');
  eq(L.scbToLead({ ...good, postAdress: { postOrt: 'UPPLANDS VÄSBY' } }, 'X').city, 'Upplands Väsby');
  eq(L.scbToLead({ ...good, postAdress: { postOrt: 'ÖSTRA KARUP-HÅLAN' } }, 'X').city, 'Östra Karup-Hålan');
  eq(L.scbToLead({ ...good, orgNr: '850101-1234' }, 'Gävle'), null, 'personnummer blir aldrig en post');
  eq(L.scbToLead({ ...good, epost: 'inte en adress', tel: null, postAdress: null }, 'Gävle').email, null);
  eq(L.scbToLead({ ...good, postAdress: null }, 'Gävle').city, 'Gävle');

  // Dubbletter: samma regel för Google- och SCB-importen
  const cands = [
    { id: 1, phone: '+4626123456', norm_name: 'annat namn', city: 'Sandviken', area: 'Sandviken' },
    { id: 2, phone: null, norm_name: 'salong x', city: 'Gävle', area: 'Gävle' },
    { id: 3, phone: null, norm_name: 'g:abc', city: null, area: 'Gävle' },
  ];
  eq(L.findDuplicate({ phone: '+4626123456', names: ['ny'], city: 'Gävle' }, cands, 'Gävle')?.id, 1, 'samma nummer, annan källa');
  eq(L.findDuplicate({ phone: null, names: ['salong x'], city: 'GÄVLE' }, cands, 'X')?.id, 2, 'samma namn och ort');
  eq(L.findDuplicate({ phone: null, names: ['salong x'], city: 'Sandviken' }, cands, 'Sandviken'), null, 'samma namn, annan ort');
  eq(L.findDuplicate({ phone: null, names: ['salong y', 'g:abc'], city: 'Gävle' }, cands, 'Gävle')?.id, 3, 'hashat Google-namn i samma område');
  eq(L.findDuplicate({ phone: null, names: [], city: 'Gävle' }, cands, 'Gävle'), null);

  // E-postdomän som första hemsidegissning
  eq(L.emailDomain('Info@SalongX.se'), 'salongx.se');
  eq(L.emailDomain('kalle@www.salongx.se'), 'salongx.se');
  eq(L.emailDomain('salong@gmail.com'), null);
  eq(L.emailDomain('salong@mail.telia.com'), null);
  eq(L.emailDomain('hej'), null);
  eq(L.emailDomain('a@b'), null);
  sites['https://klippverket.se/'] = { status: 200, html: `<html><head><meta name="viewport" content="x"></head><body>${'Klippverket – boka tid hos oss. '.repeat(6)}</body></html>` };
  r = await L.checkLead(l, fakeFetch, now);
  eq([r.web_status, r.info.guessedFrom], ['possible', 'klippverket.se'], 'egen e-postdomän hittar sidan även när firmanamnet inte står där');
  r = await L.checkLead({ ...l, email: 'lb@gmail.com' }, fakeFetch, now);
  eq(r.web_status, 'none', 'gratis e-post ger ingen gissning');
  const own = { ...l, email: 'info@robotskydd.example' };
  sites['https://robotskydd.example/'] = { status: 200, html: '<html><head><title>Laddar…</title><script>check()</script></head><body>Vänta</body></html>' };
  eq((await L.checkLead(own, fakeFetch, now)).web_status, 'possible', 'robotskydd på egen domän: titta för hand, inte "ingen hemsida"');
  sites['https://robotskydd.example/'] = { status: 200, html: '<html><head><title></title></head><body></body></html>' };
  eq((await L.checkLead(own, fakeFetch, now)).web_status, 'none', 'helt tom sida på egen domän är ingen hemsida');
  sites['https://robotskydd.example/'] = { status: 200, html: '<html><head><title>Hosted by one.com</title><script>x()</script></head><body>Hej</body></html>' };
  eq((await L.checkLead(own, fakeFetch, now)).web_status, 'none', 'webbhotellets platshållare med skript är ingen hemsida');
  const withMail = L.scoreLead({ ...l, web_status: 'none' }, now), noMail = L.scoreLead({ ...l, email: null, web_status: 'none' }, now);
  eq(withMail.score - noMail.score, 5); ok(/e-post utan spärr/.test(withMail.why));
  eq(L.scoreLead({ source: 'osm', email: 'a@b.se', phone: '+4626123456', web_status: 'none' }, now).score, 85, 'bonusen gäller bara SCB-poster');
}

// W44 (2026-12-22): robotskydd som stänger anslutningen för varje "Mozilla"-agent men svarar en enkel agent.
{
  const calls = [];
  const salon = `<html><head><title>Korp VVS</title></head><body>${'Korp VVS i Ljungskile, rörmokare. Ring oss. '.repeat(4)}</body></html>`;
  const resp = (u, status, h = salon) => { const r = new Response(h, { status, headers: { 'content-type': 'text/html; charset=utf-8' } }); Object.defineProperty(r, 'url', { value: u }); return r; };
  const shield = async (u, o) => {
    const ua = o.headers['user-agent'], moz = /^Mozilla/.test(ua); calls.push(ua);
    if (u === 'https://korpvvs.se/') { if (moz) throw new TypeError('fetch failed'); return resp(u, 200); }
    if (u === 'https://cf520.se/') return moz ? resp(u, 520, '') : resp(u, 200);
    if (u === 'https://finnsinte.se/') return resp(u, 530, '');
    if (u === 'https://seg.se/') { const e = new Error('t'); e.name = 'TimeoutError'; throw e; }
    if (u === 'https://vanlig.se/') return resp(u, 200);
    throw new TypeError('fetch failed');
  };
  const one = async u => { calls.length = 0; const r = await L.fetchSite(u, shield); return [r.ok, r.status, calls.map(c => c === L.UA ? 'ua' : c === L.PLAIN_UA ? 'plain' : c)]; };
  eq(await one('https://korpvvs.se/'), [true, 200, ['ua', 'plain']], 'anslutningen bryts för Mozilla-agenten: nytt försök med enkel agent');
  eq(await one('https://allaagenter.se/'), [false, 0, ['ua', 'plain']], 'bryts för båda: samma svar som förut');
  eq(await one('https://cf520.se/'), [true, 200, ['ua', 'plain']], 'Cloudflares 520 i Workers räknas som bruten anslutning');
  eq(await one('https://finnsinte.se/'), [false, 530, ['ua']], 'domän som inte finns: bara ett försök');
  eq(await one('https://seg.se/'), [false, 0, ['ua']], 'tidsgräns: inget nytt försök');
  eq(await one('https://vanlig.se/'), [true, 200, ['ua']], 'en sida som svarar hämtas en gång');
  ok(!/^Mozilla/.test(L.PLAIN_UA) && /EnkelWebbCheck/.test(L.PLAIN_UA), 'den enkla agenten säger fortfarande vem vi är');
  const korp = { name: 'Korp VVS AB', city: 'Ljungskile', email: 'info@korpvvs.se' };
  eq((await L.checkLead(korp, shield)).web_status, 'ok', 'egen domän bakom robotskyddet hittas');
  eq((await L.checkLead({ ...korp, email: 'korp@gmail.com' }, shield)).web_status, 'ok', 'gissad domän bakom robotskyddet hittas');
  eq((await L.checkLead({ ...korp, name: 'Alla Agenter AB', email: 'info@allaagenter.se' }, shield)).web_status, 'none', 'stängt för alla agenter: fortfarande ingen hemsida');
}

console.log(`${n} kontroller av säljverktyget gick igenom.`);
