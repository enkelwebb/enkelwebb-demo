// Review of EW-D1-BUDGET, part c (2026-12-24): reproduction tests.
// C1: googleFindSite: an SCB company whose website check (the site Google lists) hits the platform's "Too many
//     subrequests." even with the whole fetch budget to itself (redirect hops count) stayed unfinished for ever, and its
//     Google details call was charged again on every tick or click. Now (the R1/L4 pattern, fail closed): the first stop
//     waits (web_info.netStops = 1), the second sets it aside as web_status 'unchecked' with a note and a checked date.
//     Never 'none': Google lists a website, so it must never become mailable.
// C2: admin 'Kontrollera resten' showed toast('Klart') right after verifyGoogleLoop, over its "N hann inte kontrolleras
//     ... Kör igen senare." warning.
// Made-up companies only. Run: node --test tests/d1budget-review-c.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeWorld } from './testgap-world.mjs';
import { FIRST_WEB } from '../src/outreach.js';

const w = await makeWorld({ GOOGLE_API_BASE: 'https://google.test', GOOGLE_MAPS_KEY: 'gk' });
const { db } = w;

// The platform: 50 subrequests per invocation (counted per admin click). Hosts with 'omdir' redirect 4 times (5
// subrequests per fetch() call). Google lists a social page as the website, so the full guess search runs; every
// website guess breaks the connection (and is tried again).
let used = 0;
const base = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url && url.url || url));
  const site = /\.(se|nu|com)$/.test(u.host) && !/enkelwebben\.se$/.test(u.host);
  used += site && /omdir/.test(u.host) ? 5 : 1;
  if (used > 50) throw new Error('Too many subrequests.');
  if (u.host === 'google.test') {
    if (u.pathname.endsWith(':searchText')) return Response.json({ places: [{ id: 'ChIJomdirscb' + Math.random().toString(36).slice(2, 10) }] });
    return Response.json({ websiteUri: 'https://www.facebook.com/omdirigering' });
  }
  if (site) throw new TypeError('connection reset (test)');
  return base(url, init);
};
const click = async (path, body) => { used = 0; return (await w.admin(path, body)).json(); };
const usage = sku => db.prepare("SELECT coalesce(sum(n), 0) n FROM google_usage WHERE sku = ? AND length(period) = 7").get(sku).n;

test('C1: an SCB company whose Google-listed site never fits one click waits once, then is set aside unchecked', async () => {
  const id = Number(db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, web_checked_at, web_info, score, org_nr)
    VALUES ('scb', '5593000001', 'Salong Omdirigering AB', 'salong omdirigering ab', 'info@omdirigering.se', 'Gävle', 'salon', 'none',
      datetime('now', '-1 day'), '{"v":3}', 50, '5593000001')`).run().lastInsertRowid);
  const row = () => db.prepare('SELECT google_checked_at, web_checked_at, web_status, web_info FROM leads WHERE id = ?').get(id);
  const before = row().web_checked_at;

  const r1 = await click('google/findsite', { ids: [id] });
  assert.deepEqual(r1.unfinished, [id], 'first stop with the whole budget: it waits (no verdict yet)');
  let l = row();
  assert.equal(l.google_checked_at, null);
  assert.equal(l.web_status, 'none', 'no verdict written on the first stop');
  assert.equal(JSON.parse(l.web_info).netStops, 1, 'the stop is remembered');

  const r2 = await click('google/findsite', { ids: [id] });
  assert.ok(!(r2.unfinished || []).includes(id), 'second stop: not sent back as unfinished again');
  l = row();
  assert.ok(l.google_checked_at, 'set aside: the Google step does not take it again');
  assert.ok(l.web_checked_at && l.web_checked_at !== before, 'checked date set, so the free check does not take it again');
  assert.equal(l.web_status, 'unchecked', 'never "none" (no website): Google lists one');
  assert.ok(!FIRST_WEB.includes(l.web_status), 'not a status that can be mailed');
  assert.match(l.web_info, /ryms inte/, 'an error note says why');
  assert.ok(!/subrequests/i.test(l.web_info), 'the platform text is not stored');

  const details = usage('details');
  assert.ok(details <= 2, 'Google details charged at most once per try: ' + details);
  const r3 = await click('google/findsite', { ids: [id] });
  assert.equal(usage('details'), details, 'no more Google quota for it after it is set aside');
  assert.ok(!(r3.unfinished || []).includes(id));
});

// ── C2: run the admin's own 'Kontrollera resten' handler (from admin.html) against a stubbed api.
const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };
function verGo(api, leads) {
  const out = { toasts: [] };
  const handlers = {};
  const el = { style: {}, disabled: false, classList: { remove() {}, add() {} }, addEventListener: (ev, fn) => { handlers[ev] = fn; } };
  const src = `let busy = false, stopFlag = false;\n${grab(/async function verifyLoop[\s\S]*?\n}\r?\n/)}\n${grab(/async function verifyGoogleLoop[\s\S]*?\n}\r?\n/)}\n`
    + `${grab(/\$\('#ver-go'\)\.addEventListener[\s\S]*?\n\}\);\r?\n/)}\nreturn null;`;
  const deps = {
    S: { leads }, api, putLead() {}, liveItem: l => ({ id: l.source_id }), fmt: n => String(n || 0),
    setProg() {}, toast: (m, err) => out.toasts.push([m, !!err]), $: () => el, renderHamta() {}, loadLeads: async () => {},
  };
  new Function(...Object.keys(deps), src)(...Object.values(deps));
  return { click: () => handlers.click(), out };
}

test('C2: "Kontrollera resten" does not say "Klart" over the warning when Google checks were left', async () => {
  const leads = Array.from({ length: 4 }, (_, i) => ({ id: i + 1, source: 'google', source_id: 'ChIJc2g' + i, live: true, web_checked_at: null, chain: 0 }));
  let calls = 0;
  const api = async (path, body) => {
    if (path === 'verify') return { checked: 0, remaining: 0 };
    if (++calls > 50) throw new Error('loop did not end');
    const sent = body.items.map(x => x.id);
    return { leads: [], unfinished: calls === 1 ? sent.slice(1) : sent };   // finishes one, then none
  };
  const a = verGo(api, leads);
  await a.click();
  const last = a.out.toasts[a.out.toasts.length - 1] || [''];
  assert.match(last[0], /hann inte kontrolleras/, 'the last word is the warning: ' + JSON.stringify(a.out.toasts));
  assert.ok(!a.out.toasts.some(t => /^Klart/.test(t[0])), 'no "Klart": ' + JSON.stringify(a.out.toasts));
});

test('C2: "Kontrollera resten" still says "Klart" when everything was checked', async () => {
  const leads = [{ id: 1, source: 'google', source_id: 'ChIJc2ok', live: true, web_checked_at: null, chain: 0 }];
  const api = async path => (path === 'verify' ? { checked: 0, remaining: 0 } : { leads: [] });
  const a = verGo(api, leads);
  await a.click();
  assert.deepEqual(a.out.toasts, [['Klart', false]]);
});
