// Outreach sequence rules (src/sequence.js, S2): stop rules, out-of-office pause, follow-up timing,
// the compliance gate and the fresh SCB check (fake SCB, nothing goes to the net). Run: node tests/sequence.test.mjs
import assert from 'node:assert/strict';
import * as Q from '../src/sequence.js';
import * as SC from '../src/sendcal.js';
import { firstMailText, followUpText } from '../src/outreach.js';

let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }; const ok = (v, m) => { assert.ok(v, m); n++; };
const lead = (o = {}) => ({ id: 1, source: 'scb', org_nr: '5591234567', name: 'Salong Ett AB', norm_name: 'salong ett', email: 'info@salongett.se', city: 'Gävle', kind: 'salon', ...o });
const msg0 = firstMailText(lead(), 'https://enkelwebben.se/demo/salong-ett-ab');

// ---- part 6: stop at once ----
eq(Q.stopReason(lead()), null);
for (const [k, why] of Object.entries(Q.STOP_EVENTS)) eq(Q.stopReason(lead(), [{ kind: k }]), why, `event ${k} stops`);
eq(Q.stopReason(lead({ ordered: 1 })), 'blev kund');
eq(Q.stopReason(lead({ interested: 1 })), 'intresserad: Oliver tar över');
eq(Q.stopReason(lead({ answered: 1 })), 'svarade');
eq(Q.stopReason(lead({ do_not_call: 1 })), 'spärrad');
eq(Q.stopReason(lead({ wrong_reason: 'closed' })), 'fel post: closed');
eq(Q.stopReason(lead(), [{ kind: 'sent' }, { kind: 'ooo' }]), null, 'sent/ooo do not stop');

// ---- out-of-office pauses follow-ups until the return date ----
eq(Q.pausedUntil([{ kind: 'ooo', detail: '2027-01-11' }], '2027-01-05'), '2027-01-11');
eq(Q.pausedUntil([{ kind: 'ooo', detail: '2027-01-11' }], '2027-01-11'), null, 'back on the return date');
eq(Q.pausedUntil([{ kind: 'ooo', at: '2027-01-05 08:00:00' }], '2027-01-08'), '2027-01-15', 'no date: 10 days');
eq(Q.pausedUntil([{ kind: 'ooo', detail: '2027-01-07' }, { kind: 'ooo', detail: '2027-01-20' }], '2027-01-08'), '2027-01-20', 'latest wins');

// ---- follow-up timing in eligible send days ----
eq(Q.nextStep([]), { step: 0, due: null });
eq(Q.nextStep([{ step: 0, day: '2026-12-21' }]), null, 'one mail per company by default (Oliver 2026-12-18)');
eq(Q.nextStep([{ step: 0, day: '2026-12-21' }], SC.settingsWith({ followUps: 1 })), { step: 1, due: '2027-01-05' }, 'followUps 1: FU1 only');
eq(Q.nextStep([{ step: 0, day: '2026-12-21' }, { step: 1, day: '2027-01-05' }], SC.settingsWith({ followUps: 1 })), null, 'followUps 1: closed after FU1');
const FU = SC.settingsWith({ followUps: 2 });
eq(Q.nextStep([{ step: 0, day: '2026-12-21' }], FU), { step: 1, due: '2027-01-05' }, 'FU1 5 send days (Christmas pause skipped)');
eq(Q.nextStep([{ step: 0, day: '2026-12-21' }, { step: 1, day: '2027-01-05' }], FU), { step: 2, due: '2027-01-20' }, 'FU2 10 after FU1');
eq(Q.nextStep([{ step: 0, day: '2026-12-21' }, { step: 1, day: '2027-01-05' }, { step: 2, day: '2027-01-20' }], FU), null, 'closed after FU2');
eq(Q.nextStep([{ step: 1, day: '2027-01-07' }, { step: 0, day: '2026-12-22' }], FU), { step: 2, due: '2027-01-21' }, 'order of history does not matter');

// ---- part 7: static gate ----
eq(Q.staticGate(lead()), null);
eq(Q.staticGate(lead({ org_nr: '9696123456' })), null, 'HB/KB ok');
eq(Q.staticGate(lead({ source: 'google' })), 'inte från SCB:s register (ingen registrerad företagsadress)');
eq(Q.staticGate(lead({ org_nr: '8501011234' })), 'inte en juridisk person (enskild firma)', 'personnummer');
eq(Q.staticGate(lead({ org_nr: '7696123456' })), 'inte AB, HB eller KB', 'ekonomisk förening');
eq(Q.staticGate(lead({ org_nr: '165591234567' })), null, '16-prefixed form');
eq(Q.staticGate(lead({ email: '' })), 'ingen e-post');
eq(Q.staticGate(lead({ email: 'a"b@x.se' })), 'ogiltig e-post');
eq(Q.staticGate(lead(), { blocklist: [{ kind: 'domain', pattern: 'salongett.se' }] }), 'spärrad domän', 'suppression list (domain)');
eq(Q.staticGate(lead(), { blocklist: [{ kind: 'name', pattern: 'salong ett' }] }), 'spärrat namn', 'suppression list (name)');
eq(Q.staticGate(lead(), { contacted: new Set(['5591234567']) }), 'företaget har redan fått mejl', 'one company once (org nr)');
eq(Q.staticGate(lead(), { contacted: new Set(['info@salongett.se']) }), 'företaget har redan fått mejl', 'one company once (address)');
eq(Q.staticGate(lead(), { contacted: new Set(['5591234567']), step: 1 }), null, 'follow-ups to the same company are fine');
eq(Q.staticGate(lead({ chain: 1 })), 'kedja');
// W46b: wrong trade by name is held from the first mail, also for rows imported before the rule (no unsure stored)
eq(Q.staticGate(lead({ kind: 'trades', name: 'TNT Säkerhet AB', unsure: null })), 'namnet tyder på annan bransch');
eq(Q.staticGate(lead({ kind: 'plumbing', name: 'EKA Solceller AB' })), 'namnet tyder på annan bransch');
eq(Q.staticGate(lead({ kind: 'plumbing', name: 'Dellenbygdens VVS & Kyla AB' })), null, 'kyla is not kylar');
eq(Q.staticGate(lead({ kind: 'salon', name: 'Maskinfrisören AB' })), null, 'salons keep their own rules');
// EW-DEMO-SWEEP 2026-12-23: a fireplace shop and an event company got a plumber/salon demo
eq(Q.staticGate(lead({ kind: 'plumbing', name: 'Breids Kaminer AB' })), 'namnet tyder på annan bransch');
eq(Q.staticGate(lead({ kind: 'salon', name: 'Aurora Event & Produktion AB' })), 'namnet tyder på annan bransch');
for (const e of ['anna.svensson@salong.se', 'a_b@x.se'.replace('a_b', 'per_olsson'), 'karin-lund@gmail.com']) eq(Q.staticGate(lead({ email: e })), 'personlig e-postadress (bara allmänna företagsadresser)', e);
// 2026-12-21: also without a separator, with digits, or only a first name; a word about the work makes it a company address again.
for (const e of ['annasvensson@gmail.com', 'anna.svensson1@gmail.com', 'anna@salong.se', 'peter72@hotmail.com', 'johansson.exempel@x.se']) eq(Q.staticGate(lead({ email: e })), 'personlig e-postadress (bara allmänna företagsadresser)', e);
for (const e of ['mariashar@gmail.com', 'peters.maleri@x.se', 'kentsror@x.se', 'jan@info.x.se'.replace('jan', 'jan.info'), 'elinstallation@x.se', 'exempelab@gmail.com']) eq(Q.staticGate(lead({ email: e })), null, e + ' is a company address');
for (const e of ['info@salong.se', 'salong.ett@gmail.com', 'hej@x.se', 'bokning.gavle@x.se', 'annasalong@gmail.com', 'kontakt-el@x.se']) eq(Q.staticGate(lead({ email: e })), null, e + ' is a company address');

// ---- every mail carries sender, opt-out and the SCB line ----
eq(Q.textGate(msg0), null, 'approved first mail passes');
eq(Q.textGate(followUpText(lead(), 'https://enkelwebben.se/demo/x')), null, 'follow-up passes');
eq(Q.textGate({ ...msg0, body: msg0.body.replace('Oliver Norr Wass', 'Oliver') }), 'avsändare saknas i texten');
eq(Q.textGate({ ...msg0, body: msg0.body.replace(/nej tack/g, '') }), 'avregistrering saknas i texten');
eq(Q.textGate({ ...msg0, body: msg0.body.replace(/SCB/g, '') }), 'SCB-källrad saknas i texten');
eq(Q.textGate({ ...msg0, subject: ' ' }), 'ämnesrad saknas');
eq(Q.textGate(null), 'avsändare saknas i texten', 'no text = no mail');

// ---- decide: the whole check ----
const ctx = (o = {}) => ({ blocklist: [], contacted: new Set(), events: [], history: [], today: '2026-12-21', msg: msg0, ...o });
eq(Q.decide(lead(), 0, ctx()), { send: true });
eq(Q.decide(lead(), 0, ctx({ events: [{ kind: 'decline' }] })), { send: false, reason: 'tackade nej', final: true });
eq(Q.decide(lead(), 1, ctx()), { send: false, reason: 'fel steg (nästa är 0)', final: false });
const h0 = [{ step: 0, day: '2026-12-21' }];
eq(Q.decide(lead(), 1, ctx({ history: h0, today: '2027-01-05' })), { send: false, reason: 'sekvensen är avslutad', final: true }, 'no reminder by default: one mail per company');
eq(Q.decide(lead(), 1, ctx({ settings: FU, history: h0, today: '2027-01-04' })), { send: false, reason: 'påminnelsen är inte dags förrän 2027-01-05' });
eq(Q.decide(lead(), 1, ctx({ settings: FU, history: h0, today: '2027-01-05' })), { send: true }, 'FU1 on its day');
eq(Q.decide(lead(), 1, ctx({ settings: FU, history: h0, today: '2027-01-05', events: [{ kind: 'ooo', detail: '2027-01-11' }] })), { send: false, reason: 'frånvaro till 2027-01-11' });
eq(Q.decide(lead(), 1, ctx({ settings: FU, history: h0, today: '2027-01-11', events: [{ kind: 'ooo', detail: '2027-01-11' }] })), { send: true }, 'sent once back');
eq(Q.decide(lead(), 0, ctx({ events: [{ kind: 'ooo', detail: '2027-01-11' }] })), { send: true }, 'an old auto-reply does not hold the first mail');
// A reminder at the latest 21 days after the mail before it (EW-NIGHTLY-RETIRE: the old nightly engine's 7-21 day window;
// the text says "förra veckan" and "tre veckor till"). 2026-12-21 + 21 = 2027-01-11 is the last day.
eq(Q.followUpLate(h0, '2027-01-11'), null, 'day 21: still in time');
eq(Q.followUpLate(h0, '2027-01-12'), '2027-01-11', 'day 22: too late');
eq(Q.followUpLate([{ step: 0, day: '2026-12-21' }, { step: 1, day: '2027-01-05' }], '2027-01-20'), null, 'counted from the latest mail');
eq(Q.followUpLate([], '2027-01-05'), 'okänt', 'no sent day: too late (fail closed)');
eq(Q.followUpLate(h0, undefined), 'okänt', 'no today: too late (fail closed)');
eq(Q.decide(lead(), 1, ctx({ settings: FU, history: h0, today: '2027-01-12' })), { send: false, reason: 'för sent för påminnelsen (senast 2027-01-11)', final: true }, 'FU1 past its window');
eq(Q.decide(lead(), 1, ctx({ settings: FU, history: h0, today: '2027-01-25', events: [{ kind: 'ooo', detail: '2027-01-20' }] })), { send: false, reason: 'för sent för påminnelsen (senast 2027-01-11)', final: true }, 'an out-of-office past the window closes it too');
eq(Q.decide(lead(), 2, ctx({ settings: FU, history: [...h0, { step: 1, day: '2027-01-05' }], today: '2027-01-27' })), { send: false, reason: 'för sent för påminnelsen (senast 2027-01-26)', final: true }, 'FU2 too: 21 days after FU1');
const h2 = [...h0, { step: 1, day: '2027-01-05' }, { step: 2, day: '2027-01-20' }];
eq(Q.decide(lead(), 2, ctx({ settings: FU, history: h2, today: '2027-02-10' })), { send: false, reason: 'sekvensen är avslutad', final: true });
eq(Q.decide(lead({ org_nr: '8501011234' }), 0, ctx()).final, true, 'sole trader is final');
eq(Q.decide(lead(), 0, ctx({ msg: { subject: 'x', body: 'hej' } })).send, false, 'text without sender id is never sent');

// ---- fresh SCB check (company AND workplaces) ----
const env = { SCB_API_KEY: 'k', SCB_API_BASE: 'https://scb.test/v1' };
const fakeScb = (je, ae, opt = {}) => { const calls = []; return { calls, fetch: async (url, init) => {
  calls.push(url); assert.equal(init.headers['X-API-Key'], 'k');
  if (opt.throws) throw new Error('net');
  const p = new URL(url).pathname;
  if (p.includes('/juridiskaenheter/')) { if (opt.only10 && p.includes('/16')) return new Response('nf', { status: 404 }); return je === 404 ? new Response('nf', { status: 404 }) : je === 500 ? new Response('x', { status: 500 }) : Response.json(je); }
  return ae === 404 ? new Response('nf', { status: 404 }) : ae === 500 ? new Response('x', { status: 500 }) : Response.json(ae);
} }; };
const ok1 = { reklamSparrTyp: 1, epostSparrTyp: 1, telefonSparrTyp: 1 };
let f = fakeScb(ok1, [ok1, { ...ok1 }]);
eq(await Q.scbFreshCheck(env, '559123-4567', f.fetch), { ok: true });
eq(f.calls, ['https://scb.test/v1/juridiskaenheter/165591234567/full', 'https://scb.test/v1/arbetsstallen/peorgnr/165591234567/full'], 'company then workplaces');
eq(await Q.scbFreshCheck(env, '5591234567', fakeScb({ ...ok1, reklamSparrTyp: 2 }, []).fetch), { ok: false, reason: 'reklamspärr på företaget' });
eq(await Q.scbFreshCheck(env, '5591234567', fakeScb({ ...ok1, epostSparrTyp: 2 }, []).fetch), { ok: false, reason: 'reklamspärr på företaget' });
eq(await Q.scbFreshCheck(env, '5591234567', fakeScb(ok1, [ok1, { ...ok1, reklamSparrTyp: 2 }]).fetch), { ok: false, reason: 'reklamspärr på arbetsställe' });
eq(await Q.scbFreshCheck(env, '5591234567', fakeScb(ok1, [ok1, { ...ok1, reklamSparrTyp: 2, slutDat: '2025-01-01' }]).fetch), { ok: true }, 'a closed workplace does not count');
eq(await Q.scbFreshCheck(env, '5591234567', fakeScb({ ...ok1, slutDat: '2026-11-30' }, []).fetch), { ok: false, reason: 'företaget är avregistrerat' });
eq(await Q.scbFreshCheck(env, '5591234567', fakeScb({}, 404).fetch), { ok: null, reason: 'SCB saknar spärruppgift för företaget' }, 'missing block info = unknown = skip');
eq(await Q.scbFreshCheck(env, '5591234567', fakeScb(ok1, 404).fetch), { ok: true }, 'no workplaces: only the company counts');
eq(await Q.scbFreshCheck(env, '5591234567', fakeScb(ok1, [ok1, { reklamSparrTyp: 1 }]).fetch), { ok: null, reason: 'SCB saknar spärruppgift för ett arbetsställe' });
f = fakeScb(ok1, [], { only10: true });
eq(await Q.scbFreshCheck(env, '5591234567', f.fetch), { ok: true }); eq(f.calls.length, 3, '16-form 404 -> 10-digit form');
eq(await Q.scbFreshCheck(env, '5591234567', fakeScb(404, []).fetch), { ok: false, reason: 'finns inte i SCB:s register' });
eq((await Q.scbFreshCheck(env, '5591234567', fakeScb(500, []).fetch)).ok, null, 'SCB error = unknown = skip');
eq((await Q.scbFreshCheck(env, '5591234567', fakeScb(ok1, 500).fetch)).ok, null, 'workplace error = unknown');
eq((await Q.scbFreshCheck(env, '5591234567', fakeScb(ok1, [], { throws: true }).fetch)).ok, null, 'network error = unknown');
eq(await Q.scbFreshCheck({}, '5591234567', fakeScb(ok1, []).fetch), { ok: null, reason: 'SCB-nyckel saknas: kan inte kontrollera spärr' });
eq(await Q.scbFreshCheck(env, '', fakeScb(ok1, []).fetch), { ok: null, reason: 'org.nr saknas' });

console.log(`sequence: ${n} checks ok`);
