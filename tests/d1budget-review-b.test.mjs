// Review of EW-D1-BUDGET (commits 04f0e9b + c61eda8, 2026-12-24), part b: reproduction tests for L2-L4.
// L2: googleFindSite started a company when 6 fetches were left, took both Google calls (quota) and then ran out in the
//     guess search: the company stayed unfinished and Google was charged again for it on the next tick or click.
// L3: the admin loops (verifyGoogleLoop, scbFindSites) dropped a chunk silently when a call finished none of it, so the
//     progress bar stopped below the total with no word why.
// L4: googleVerify: a company whose check never fits one invocation came back 'unfinished' on every click, forever.
// Made-up companies only. Run: node --test tests/d1budget-review-b.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeWorld } from './testgap-world.mjs';

const w = await makeWorld({ GOOGLE_API_BASE: 'https://google.test', GOOGLE_MAPS_KEY: 'gk' });
const { db } = w;

// The platform: 50 subrequests per invocation (counted per admin click here). Hosts with 'omdir' redirect 4 times (5
// subrequests per fetch() call). Google answers with a place and a social page as the website, so the full guess search
// runs; every website guess breaks the connection (and is tried again).
let used = 0;
const base = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url && url.url || url));
  const site = /\.(se|nu|com)$/.test(u.host) && !/enkelwebben\.se$/.test(u.host);
  used += site && /omdir/.test(u.host) ? 5 : 1;
  if (used > 50) throw new Error('Too many subrequests.');
  if (u.host === 'google.test') {
    if (u.pathname.endsWith(':searchText')) return Response.json({ places: [{ id: 'ChIJrevb' + Math.random().toString(36).slice(2, 10) }] });
    return Response.json({ websiteUri: 'https://www.facebook.com/salongtest' });
  }
  if (site) throw new TypeError('connection reset (test)');
  return base(url, init);
};
const click = async (path, body) => { used = 0; return (await w.admin(path, body)).json(); };
const usage = sku => db.prepare("SELECT coalesce(sum(n), 0) n FROM google_usage WHERE sku = ? AND length(period) = 7").get(sku).n;

test('L2: Google quota is not spent on a company the fetch budget cannot finish (charged once per company)', async () => {
  const ins = db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, web_checked_at, web_info, score, org_nr)
    VALUES ('scb', ?, ?, ?, ?, 'Gävle', 'salon', 'none', datetime('now'), '{"v":3}', 50, ?)`);
  // A (no mail domain) takes 14 fetches, B 20: C starts with 6 left, enough for the old check but not for its guess search.
  const ids = ['Salong Kvotalfa AB', 'Salong Kvotbeta AB', 'Salong Kvotgamma AB'].map((name, i) =>
    Number(ins.run('559200000' + i, name, name.toLowerCase(), i ? `info@kvot${i}.se` : null, '559200000' + i).lastInsertRowid));
  let todo = ids, clicks = 0;
  while (todo.length && clicks++ < 6) { const r = await click('google/findsite', { ids: todo }); todo = r.unfinished || []; }
  const rows = db.prepare(`SELECT id, google_checked_at, web_info FROM leads WHERE id IN (${ids.join(',')})`).all();
  assert.ok(rows.every(r => r.google_checked_at), 'all companies finished: ' + JSON.stringify(rows));
  assert.equal(usage('details'), ids.length, 'one Google details call per company, not one per try');
  assert.equal(usage('idsearch'), ids.length, 'one ID search per company');
  assert.ok(rows.every(r => !/subrequests/i.test(r.web_info || '')), 'no verdict from a refused fetch');
});

test('L4: a Google company whose check never fits one click waits once, then is set aside unchecked (fail closed)', async () => {
  const pid = 'ChIJomdirigering01';
  db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, area, kind, web_status) VALUES ('google', ?, '', 'g-omdir', 'Gävle', 'salon', 'unchecked')`).run(pid);
  const item = { id: pid, name: 'Salong Omdirigering', city: 'Gävle', website: 'https://www.facebook.com/omdirigering' };
  const r1 = await click('google/verify', { items: [item] });
  assert.deepEqual(r1.unfinished, [pid], 'first stop with the whole budget: it waits (no verdict yet)');
  assert.equal(db.prepare('SELECT web_checked_at FROM leads WHERE source_id = ?').get(pid).web_checked_at, null);
  const r2 = await click('google/verify', { items: [item] });
  assert.ok(!(r2.unfinished || []).includes(pid), 'second stop: not sent back as unfinished again');
  const l = db.prepare('SELECT web_checked_at, web_status, web_info FROM leads WHERE source_id = ?').get(pid);
  assert.ok(l.web_checked_at, 'set aside, so the admin loop does not send it again on every click');
  assert.equal(l.web_status, 'unchecked', 'never "none" (no website) or any other verdict');
  assert.ok(!/subrequests/i.test(l.web_info || ''), 'the platform text is not stored');
});

// ── L3: run the admin's own loop code (from admin.html) against a stubbed api.
const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };
function adminLoops(api, leads) {
  const out = { prog: '', toasts: [], log: [] };
  const el = { style: {}, set textContent(v) { out.prog = v; }, classList: { remove() {}, add() {} }, append: n => out.log.push(n) };
  const src = `let busy = false, stopFlag = false;\n${grab(/async function verifyGoogleLoop[\s\S]*?\n}\r?\n/)}\n${grab(/async function scbFindSites[\s\S]*?\n}\r?\n/)}\nreturn { verifyGoogleLoop, scbFindSites };`;
  const deps = {
    S: { leads }, api, putLead() {}, setUsage() {}, liveItem: l => ({ id: l.source_id }), fmt: n => String(n || 0),
    setProg: (b, t, frac, msg) => { out.frac = frac; out.prog = msg; }, toast: (m, err) => out.toasts.push([m, !!err]),
    $: () => el, h: (tag, attrs, ...kids) => ({ cls: attrs && attrs.class, text: kids.join('') }),
    renderHamta() {}, updateRingCount() {}, loadLeads: async () => {}, scbNoSite: () => leads.filter(l => l.source === 'scb'), scbGoogleLeft: () => 100,
  };
  const fns = new Function(...Object.keys(deps), src)(...Object.values(deps));
  return { ...fns, out };
}
// A server that finishes the first company of the first call, then none: every later call comes back all unfinished.
function stingyApi(key) {
  let calls = 0;
  return async (path, body) => {
    calls++;
    if (calls > 50) throw new Error('loop did not end');
    const sent = (body.items || body.ids).map(x => (key === 'id' ? x : x.id));
    const unfinished = calls === 1 ? sent.slice(1) : sent;
    return { leads: [], unfinished, checked: sent.length - unfinished.length, found: 0, noSite: 0, noPlace: 0, usage: {} };
  };
}

test('L3: verifyGoogleLoop ends and says how many were not finished and to run again later', async () => {
  const leads = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, source: 'google', source_id: 'ChIJl3g' + i, live: true, web_checked_at: null, chain: 0 }));
  const a = adminLoops(stingyApi('item'), leads);
  const done = await a.verifyGoogleLoop('#b', '#t');
  assert.equal(done, 1);
  const said = [a.out.prog, ...a.out.toasts.map(t => t[0])].join(' | ');
  assert.match(said, /4 hann inte/, 'names how many were not finished: ' + said);
  assert.match(said, /kör igen senare/i, 'and what to do: ' + said);
});

test('L3: scbFindSites ends and says how many were not finished and to run again later', async () => {
  const leads = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, source: 'scb' }));
  const a = adminLoops(stingyApi('id'), leads);
  await a.scbFindSites({ disabled: false });
  const said = [a.out.prog, ...a.out.log.map(n => n.text), ...a.out.toasts.map(t => t[0])].join(' | ');
  assert.match(said, /4 hann inte/, 'names how many were not finished: ' + said);
  assert.match(said, /kör igen senare/i, 'and what to do: ' + said);
  assert.equal(a.out.toasts.filter(t => /loop did not end/.test(t[0])).length, 0, 'the loop ended on its own');
});
