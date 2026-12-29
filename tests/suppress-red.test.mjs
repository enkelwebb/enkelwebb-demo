// EW-SUPPRESS-RED (Atlas 2026-12-23): try to slip a company that said no past the lasting do-not-contact list
// (src/suppress.js) with values that differ in FORM from its spärrlista row, through every path that can mail:
//   admin  = GET /api/admin/leads -> gate ('Nya att mejla' lists only gate === null)
//   picks  = GET /api/stats/handsend (the hand-sent picks Atlas drafts from)
//   sent   = the real 5-minute planner + sender for one whole day (fake mail service)
//   refill = scbPage (the nightly SCB refill) and the admin imports.
// The spärrlista rows go in the way they really do: the admin's own parseOptout (taken from admin.html) feeds
// /api/admin/suppress/add, and the 'Nej tack' / Radera buttons call the same routes the admin calls.
// Every world is the real Worker on in-memory SQLite (tests/testgap-world.mjs); made-up companies only, nothing leaves the PC.
// Run: node --test tests/suppress-red.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeWorld, SITE, TOKEN } from './testgap-world.mjs';
import * as S from '../src/suppress.js';
import { scbPage } from '../src/scb.js';
import { listRows } from './lead-list.mjs';   // the admin's own decoder of GET leads (EW-LEADLIST-SLIM)

const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };
const parseOptout = new Function(`${grab(/function parseOptout\(text\) \{[\s\S]*?\r?\n\}\r?\n/)}\nreturn parseOptout;`)();
const csv = lines => ['added,orgnr,email,domain,reason,note', ...lines].join('\n');
const puny = d => new URL('http://' + d).hostname;

// One scenario in two fresh worlds: (1) admin list + hand picks, (2) a whole sending day. setup(w) adds the leads and the
// spärrlista rows and returns { name: { id, email } }. Answer per name: { gate, picked, sent }.
async function probe(setup, day = '2026-12-28') {
  const res = {};
  {
    const w = await makeWorld();
    const who = await setup(w);
    const list = listRows(await (await w.admin('leads')).json());
    const r = await w.worker.fetch(new Request(SITE + '/api/stats/handsend?n=10', { headers: { authorization: 'Bearer ' + TOKEN } }), w.env, {});
    const picks = (await r.json()).picks || [];
    for (const [k, v] of Object.entries(who)) res[k] = { gate: list.find(l => l.id === v.id)?.gate ?? (list.some(l => l.id === v.id) ? null : 'no row'), picked: picks.some(p => p.id === v.id) };
    res._picks = picks;
    res._errors = w.errors;
  }
  {
    const w = await makeWorld();
    const who = await setup(w);
    await w.day(day, w.env);
    const to = new Set(w.net.mails.map(m => String(m.to[0]).toLowerCase()));
    for (const [k, v] of Object.entries(who)) res[k].sent = to.has(String(v.email).toLowerCase());
  }
  return res;
}
const paste = async (w, text) => { const r = await w.admin('suppress/add', { rows: parseOptout(text) }); assert.equal(r.status, 200); return r.json(); };
const lead = (w, org, name, email) => ({ id: w.addLead(org, name, email, 'salon', 90), email });
const blockedEverywhere = (res, k) => {
  assert.ok(res[k].gate, `${k}: 'Nya att mejla' must hold it (gate ${res[k].gate})`);
  assert.equal(res[k].picked, false, `${k}: must not be a hand pick`);
  assert.equal(res[k].sent, false, `${k}: must not be mailed by the sender`);
};
const mailable = (res, k) => {
  assert.equal(res[k].gate, null, `${k}: control must pass the gate`);
  assert.equal(res[k].picked, true, `${k}: control must be picked`);
  assert.equal(res[k].sent, true, `${k}: control must be mailed`);
};

test('org.nr in another form than the lead: dash, spaces, 16-prefix, 12 digits, VAT number (SE...01)', async () => {
  const res = await probe(async w => {
    const who = {
      dash: lead(w, '5591234501', 'Salong Ett AB', 'info@salong-ett.se'),
      p16: lead(w, '5591234502', 'Salong Två AB', 'info@salong-tva.se'),
      spaces: lead(w, '5591234503', 'Salong Tre AB', 'info@salong-tre.se'),
      vat: lead(w, '5591234504', 'Salong Fyra AB', 'info@salong-fyra.se'),
      twelve: lead(w, '5591234505', 'Salong Fem AB', 'info@salong-fem.se'),
      control: lead(w, '5591234599', 'Salong Kontroll AB', 'info@salong-kontroll.se'),
    };
    await paste(w, csv(['2027-01-05,559123-4501,,,nej tack,svar', '2027-01-05,16559123-4502,,,nej tack,svar', '2027-01-05," 559123 4503 ",,,nej tack,svar',
      '2027-01-05,SE559123450401,,,nej tack,telefon', '2027-01-05,165591234505,,,nej tack,svar']));
    return who;
  });
  for (const k of ['dash', 'p16', 'spaces', 'vat', 'twelve']) blockedEverywhere(res, k);
  mailable(res, 'control');
});

test('a VAT number never stores a wrong org.nr key', () => {
  assert.deepEqual(parseOptout(csv(['2027-01-05,SE559123450401,,,nej tack,'])).map(r => S.suppressKeys(r)), [[{ kind: 'org', key: '5591234504' }]]);
  assert.deepEqual(S.suppressKeys({ orgnr: 'SE 559123-4504 01' }), [{ kind: 'org', key: '5591234504' }]);
  assert.deepEqual(S.suppressKeys({ orgnr: '199001011234' }), [], 'a 12-digit personnummer is never a key');
  assert.deepEqual(S.suppressKeys({ orgnr: 'SE199001011234' }), [], 'nor one written like a VAT number');
});

test('company domain in another form: case, www., trailing dot, URL, @domain, address, plus-address, subdomain', async () => {
  const res = await probe(async w => {
    const who = {
      upper: lead(w, '5591234511', 'Klipp Ett AB', 'info@klipp1.se'),
      wwwDot: lead(w, '5591234512', 'Klipp Två AB', 'info@klipp2.se'),
      url: lead(w, '5591234513', 'Klipp Tre AB', 'info@klipp3.se'),
      at: lead(w, '5591234514', 'Klipp Fyra AB', 'info@klipp4.se'),
      otherBox: lead(w, '5591234515', 'Klipp Fem AB', 'kontakt@klipp5.se'),
      plus: lead(w, '5591234516', 'Klipp Sex AB', 'info@klipp6.se'),
      sub: lead(w, '5591234517', 'Klipp Sju AB', 'info@post.klipp7.se'),
      control: lead(w, '5591234598', 'Klipp Kontroll AB', 'info@klipp-kontroll.se'),
    };
    await paste(w, csv(['2027-01-05,,,KLIPP1.SE,nej tack,svar', '2027-01-05,,,www.klipp2.se.,nej tack,svar', '2027-01-05,,,https://www.klipp3.se/kontakt?x=1,nej tack,svar',
      '2027-01-05,,,@klipp4.se,nej tack,svar', '2027-01-05,,Info@Klipp5.SE,,nej tack,svar', '2027-01-05,,info+nej@klipp6.se,,nej tack,svar', '2027-01-05,,,klipp7.se,nej tack,svar']));
    return who;
  });
  for (const k of ['upper', 'wwwDot', 'url', 'at', 'otherBox', 'plus', 'sub']) blockedEverywhere(res, k);
  mailable(res, 'control');
});

test('Swedish letters: frisör.se as punycode, upper case, and the other way round', async () => {
  const res = await probe(async w => {
    const who = {
      toPuny: lead(w, '5591234521', 'Frisör Ett AB', 'info@' + puny('frisörett.se')),
      toUni: lead(w, '5591234522', 'Frisör Två AB', 'info@frisörtvå.se'),
      upper: lead(w, '5591234523', 'Frisör Tre AB', 'info@frisörtre.se'),
      control: lead(w, '5591234597', 'Frisör Kontroll AB', 'info@frisörkontroll.se'),
    };
    await paste(w, csv(['2027-01-05,,,frisörett.se,nej tack,svar', `2027-01-05,,,${puny('frisörtvå.se')},nej tack,svar`, '2027-01-05,,INFO@FRISÖRTRE.SE,,nej tack,svar']));
    return who;
  });
  for (const k of ['toPuny', 'toUni', 'upper']) blockedEverywhere(res, k);
  mailable(res, 'control');
});

test('a free-mail "nej tack" pasted while the lead exists holds that lead even if "Markera matchande" is never confirmed', async () => {
  const res = await probe(async w => {
    const who = {
      same: lead(w, '5591234531', 'Salong Fri AB', 'salongfri@gmail.com'),
      plusDots: lead(w, '5591234532', 'Salong Prick AB', 'salong.prick@gmail.com'),
      control: lead(w, '5591234596', 'Salong Annan AB', 'salongannan@gmail.com'),   // same free mailbox provider
    };
    const r = await paste(w, csv(['2027-01-05,,SalongFri@Gmail.com,,nej tack,svar', '2027-01-05,,salong.prick+svar@gmail.com,,nej tack,svar']));
    assert.equal(r.keys, 2, 'both companies are kept by their org.nr: ' + JSON.stringify(r));
    assert.deepEqual(w.db.prepare("SELECT kind, key FROM suppress ORDER BY key").all().map(x => x.kind + ':' + x.key), ['org:5591234531', 'org:5591234532'], 'no gmail.com key, no e-mail address');
    return who;
  });
  for (const k of ['same', 'plusDots']) blockedEverywhere(res, k);
  mailable(res, 'control');
});

// Fake SCB page for scbPage (refill): code tables + one page of companies.
const scbRow = (orgNr, namn, epost) => ({ orgNr, namn, jurform: '49', kommunSate: '2181', anstKl: '1', reklamSparrTyp: 1, epostSparrTyp: 1, telefonSparrTyp: 1,
  slutDat: null, aeAnt: 1, tel: null, epost, postAdress: { gatuAdress: 'Storgatan 1', postNr: '81130', postOrt: 'SANDVIKEN' },
  naringsgrenar: [{ rangordning: 1, naringsgren: '96210', andelProcent: 100 }] });
const scbFetch = page => async url => {
  const u = new URL(url);
  if (u.pathname.endsWith('/jurformkoder')) return Response.json([{ kod: '10', klartext: 'Fysiska personer' }, { kod: '49', klartext: 'Övriga aktiebolag' }]);
  if (u.pathname.endsWith('/anstklkoder')) return Response.json([{ kod: 1, klartext: '1-4 anställda' }]);
  if (/naringsgren\/\d+\/full/.test(u.pathname)) return Response.json({ jes: page, pagination: { hasMore: false } });
  throw new Error('unexpected ' + url);
};
const refill = (w, page) => scbPage(w.env, { sni: '96.210', kommun: '2181', area: 'Sandviken' }, { fetch: scbFetch(page) });

test('the same firm comes back from the SCB refill under a new name and another mail domain, after Nej tack + Radera', async () => {
  const w = await makeWorld();
  const a = lead(w, '5591234541', 'Gamla Namnet AB', 'info@gamlanamnet.se');
  assert.equal((await w.admin(`leads/${a.id}`, { outcome: 'no_contact', do_not_call: true })).status, 200);   // Nej tack
  assert.equal((await w.admin(`leads/${a.id}/delete`, { erasure: true })).status, 200);                        // Radera
  const out = await refill(w, [scbRow('16559123-4541', 'Helt Nytt Namn AB', 'kontakt@nyttnamn.nu'), scbRow('559123-4542', 'Grannen AB', 'info@grannen.se')]);
  assert.equal(out.dropped.suppressed, 1, JSON.stringify(out));
  assert.equal(out.added, 1, 'the unrelated company still comes in');
  assert.ok(!w.db.prepare("SELECT 1 FROM leads WHERE org_nr = '5591234541'").get(), 'never stored again');
});

test('a lead that slipped in before the block (old import) under a new name and domain is held on every path', async () => {
  const res = await probe(async w => {
    const a = lead(w, '5591234551', 'Före Spärren AB', 'info@forespärren.se');
    assert.equal((await w.admin(`leads/${a.id}`, { outcome: 'no_contact', do_not_call: true })).status, 200);
    assert.equal((await w.admin(`leads/${a.id}/delete`, { erasure: true })).status, 200);
    return { renamed: lead(w, '5591234551', 'Nytt Namn Samma Firma AB', 'hej@annandoman.nu'), control: lead(w, '5591234595', 'Grannsalongen AB', 'info@grannsalongen.se') };
  });
  blockedEverywhere(res, 'renamed');
  mailable(res, 'control');
});

test('a phone "nej tack" on a lead with only a website (no e-mail, no org.nr) keeps the firm out when SCB brings it with that domain', async () => {
  const w = await makeWorld();
  const id = Number(w.db.prepare("INSERT INTO leads (source, source_id, name, norm_name, website, city, kind, phone) VALUES ('osm', 'n1', 'Webbsalongen', 'webbsalongen', 'https://www.webbsalongen.se/', 'Sandviken', 'salon', '0261234567')").run().lastInsertRowid);
  assert.equal((await w.admin(`leads/${id}`, { outcome: 'no_contact', do_not_call: true })).status, 200);
  assert.deepEqual(w.db.prepare('SELECT kind, key FROM suppress').all().map(r => r.kind + ':' + r.key), ['domain:webbsalongen.se'], 'the Nej tack button keeps it at once');
  w.db.exec('DELETE FROM suppress');   // Radera must keep it by itself too
  const del = await (await w.admin(`leads/${id}/delete`, { erasure: true })).json();
  assert.equal(del.kept, 1, 'the own website domain is kept: ' + JSON.stringify(del));
  const out = await refill(w, [scbRow('559123-4561', 'Webbsalongen AB', 'info@webbsalongen.se'), scbRow('559123-4562', 'Annan Salong AB', 'info@annansalong.se')]);
  assert.equal(out.dropped.suppressed, 1, JSON.stringify(out));
  assert.equal(out.added, 1);
});

test('release-day backfill keeps the own website domain of an old phone "nej tack", never a shared or social host', async () => {
  const w = await makeWorld();
  w.db.exec("DELETE FROM suppress; DELETE FROM meta WHERE k = 'suppress_backfill'");
  const ins = w.db.prepare("INSERT INTO leads (source, source_id, name, norm_name, website, outcome, do_not_call) VALUES ('osm', ?, ?, ?, ?, 'no_contact', 1)");
  ins.run('b1', 'Sajt Ett', 'sajt ett', 'http://sajtett.se');
  ins.run('b2', 'Sajt Två', 'sajt tva', 'https://www.facebook.com/sajttva');
  ins.run('b3', 'Sajt Tre', 'sajt tre', 'https://sites.google.com/view/sajttre');
  ins.run('b4', 'Sajt Fyra', 'sajt fyra', 'https://www.bokadirekt.se/places/sajt-fyra-1234');
  await S.backfillSuppress(w.env.DB);
  assert.deepEqual(w.db.prepare('SELECT kind, key FROM suppress').all().map(r => r.kind + ':' + r.key), ['domain:sajtett.se']);
});

test('a mail planned at 06:00 is stopped at its slot by a spärrlista row pasted later in another form', async () => {
  const w = await makeWorld();
  const a = lead(w, '5591234571', 'Planerad Ett AB', 'info@planerad1.se');
  const b = lead(w, '5591234572', 'Planerad Två AB', 'info@planerad2.se');
  const c = lead(w, '5591234573', 'Planerad Tre AB', 'info@planerad3.se');
  await w.tick('2026-12-28T05:00:00Z');
  assert.deepEqual(w.q('2026-12-28').map(r => r.status), ['planned', 'planned', 'planned']);
  await paste(w, csv(['2027-01-05,,,WWW.PLANERAD1.SE.,nej tack,svar', '2027-01-05,SE559123457201,,,nej tack,telefon']));
  await w.day('2026-12-28', w.env, '05:05', '14:00');
  assert.deepEqual(w.net.mails.map(m => m.to[0]), [c.email], 'only the untouched company');
  for (const x of [a, b]) assert.equal(w.q('2026-12-28').find(r => r.lead_id === x.id).status, 'skipped');
});

test('over-blocking: free mail the old list missed, social, booking and site-builder hosts never become keys', async () => {
  const w = await makeWorld();
  const r = await paste(w, csv(['2027-01-05,,salongx@outlook.it,,nej tack,svar', '2027-01-05,,,https://www.facebook.com/salongx,nej tack,svar',
    '2027-01-05,,no-reply@bokadirekt.se,,nej tack,svar', '2027-01-05,,,https://sites.google.com/view/salongx,nej tack,svar',
    '2027-01-05,,,instagram.com/salongx,nej tack,svar', '2027-01-05,,,https://salongx.wixsite.com/hem,nej tack,svar', '2027-01-05,,salong@hotmail.fr,,nej tack,svar',
    '2027-01-05,,kund@yahoo.co.uk,,nej tack,svar', '2027-01-05,,info@enkelwebben.se,,nej tack,svar']));
  assert.deepEqual(w.db.prepare('SELECT kind, key FROM suppress ORDER BY key').all().map(x => x.kind + ':' + x.key), ['domain:salongx.wixsite.com'], JSON.stringify(r));
  // Other companies on those hosts still come in through the imports and pass the gate.
  const imp = await (await w.admin('import', { area: 'Sandviken', leads: [
    { source: 'osm', source_id: 'o1', name: 'Fb Salong', website: 'https://facebook.com/fbsalong', city: 'Sandviken' },
    { source: 'osm', source_id: 'o2', name: 'Bd Salong', website: 'https://www.bokadirekt.se/places/bd-salong-99', city: 'Sandviken' },
    { source: 'osm', source_id: 'o3', name: 'Gs Salong', website: 'https://sites.google.com/view/gs', city: 'Sandviken' }] })).json();
  assert.equal(imp.added, 3, JSON.stringify(imp));
  const res = await probe(async w2 => {
    await paste(w2, csv(['2027-01-05,,salongx@outlook.it,,nej tack,svar']));
    return { otherOutlookIt: lead(w2, '5591234581', 'Italia Salong AB', 'italiasalong@outlook.it') };
  });
  mailable(res, 'otherOutlookIt');
});

test('accepted: a firm whose registered address is at an accountant shares that domain key with the accountant\'s other clients', async () => {
  // Real pool 2026-12-23: 5 companies registered with one consulting firm's domain. A nej from that mailbox holds all of them:
  // conservative on purpose (the mailbox that said no is not mailed again), costs at most a handful of leads.
  const w = await makeWorld();
  await paste(w, csv(['2027-01-05,,ekonomi@byran-exempel.se,,nej tack,svar']));
  assert.deepEqual(w.db.prepare('SELECT kind, key FROM suppress').all().map(x => x.kind + ':' + x.key), ['domain:byran-exempel.se']);
});

test('hand picks carry the org.nr, so the vault check (ew-handsend optedOut) can match an org.nr-only optout.csv row', async () => {
  const res = await probe(async w => ({ x: lead(w, '5591234591', 'Org Synlig AB', 'info@orgsynlig.se') }));
  const p = res._picks.find(q => q.name === 'Org Synlig AB');
  assert.ok(p, 'picked');
  assert.equal(p.org_nr, '5591234591');
});
