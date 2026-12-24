// EW-VERIFYLOOP-QUIET (2026-12-24): reproduction tests.
// The free website check loop verifyLoop (admin.html) stopped quietly when a call finished no company (out of external
// fetches for one invocation, src/netbudget.js: verifyLeads returns { checked: 0, remaining, stopped }). The bar stood
// below the total with no word why, and its callers then said "Klart" (import, "Kontrollera resten", SCB). Now it does
// what verifyGoogleLoop and scbFindSites do (EW-D1-BUDGET review L3/C2): it counts the unfinished companies, shows
// "N hann inte kontrolleras (för många anrop utåt i en körning). Kör igen senare." in the progress text and as an error
// toast, reports res.left, the callers say no "Klart" over it, and the loop always ends.
// Made-up companies only, no network. Run: node --test tests/verifyloop-quiet.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };
const LOOPS = () => `${grab(/async function verifyLoop[\s\S]*?\n}\r?\n/)}\n${grab(/async function verifyGoogleLoop[\s\S]*?\n}\r?\n/)}\n`;
const MSG = /hann inte kontrolleras \(för många anrop utåt i en körning\)\. Kör igen senare\./;
// In the import logs the hint names the button that checks the rest (running the import again would fetch it all again).
const LOGMSG = /\d+ hann inte kontrolleras \(för många anrop utåt i en körning\)\. Kör "Kontrollera resten" senare\./;

// Runs admin code from admin.html with stubbed page helpers. `extra` is more admin source (handlers) to load.
function load(api, { leads = [], extra = '' } = {}) {
  const out = { toasts: [], prog: [], logs: [], handlers: {} };
  const els = {};
  const el = sel => els[sel] || (els[sel] = {
    sel, style: {}, disabled: false, value: '', checked: false, textContent: '',
    options: [{ text: 'Gävle' }], selectedIndex: 0,
    classList: { remove() {}, add() {}, toggle() {} },
    append: (...kids) => out.logs.push([sel, kids.map(String).join('')]),
    replaceChildren() {},
    querySelector: () => el(sel + ' >'),
    addEventListener: (ev, fn) => { out.handlers[sel + ':' + ev] = fn; },
  });
  const h = (tag, attrs, ...kids) => ({ toString: () => kids.map(String).join(''), cls: attrs && attrs.class });
  const deps = {
    S: { leads, g: {} }, api, putLead() {}, liveItem: l => ({ id: l.source_id }), fmt: n => String(n || 0),
    setProg: (bar, text, frac, msg) => out.prog.push(msg), toast: (m, err) => out.toasts.push([m, !!err]), $: el, h,
    renderHamta() {}, updateRingCount() {}, loadLeads: async () => {}, callable: () => true, CALLS_ON: false,
    log: (m, c) => out.logs.push(['log', m, c || '']),
    fetchOverpass: async () => ({ elements: [{ id: 1 }] }), overpassQuery: () => 'q', osmToLead: () => ({ name: 'Salong Test' }),
    SCB_TRADE_KIND: {}, SCB_DROP: {}, confirm: () => false,
  };
  const src = `let busy = false, stopFlag = false;\n${LOOPS()}\n${extra}\nreturn { verifyLoop };`;
  const fns = new Function(...Object.keys(deps), src)(...Object.values(deps));
  return { ...fns, out, el };
}

// The worker's /verify: finishes `per` companies a call from `total`, until the call where the fetch budget runs out
// with none finished (stoppedAt companies done).
function verifyApi(total, per, stoppedAt) {
  let done = 0, calls = 0;
  return async (path) => {
    if (path !== 'verify') return { leads: [] };
    if (++calls > 50) throw new Error('loop did not end');
    if (done >= stoppedAt) return { checked: 0, remaining: total - done, stopped: 'Too many subrequests (test)' };
    const n = Math.min(per, total - done, stoppedAt - done); done += n;
    return { checked: n, remaining: total - done };
  };
}

test('verifyLoop: a call that finishes no company ends the loop, counts the unfinished and says to run again', async () => {
  const a = load(verifyApi(7, 2, 4));
  const res = {};
  const n = await a.verifyLoop('#ver-bar', '#ver-prog', 0, res);
  assert.equal(n, 4, 'returns how many were checked');
  assert.equal(res.left, 3, 'the three not checked are counted');
  const last = a.out.prog[a.out.prog.length - 1];
  assert.match(last, /Kontrollerade hemsidor: 4 av 7/, 'progress still shows how far it got: ' + last);
  assert.match(last, MSG, 'progress text says why it stopped: ' + last);
  assert.deepEqual(a.out.toasts, [['3 hann inte kontrolleras (för många anrop utåt i en körning). Kör igen senare.', true]]);
});

test('verifyLoop: no warning and res.left 0 when every company was checked', async () => {
  const a = load(verifyApi(5, 2, 99));
  const res = {};
  assert.equal(await a.verifyLoop('#ver-bar', '#ver-prog', 0, res), 5);
  assert.equal(res.left, 0);
  assert.deepEqual(a.out.toasts, []);
  assert.ok(!a.out.prog.some(p => MSG.test(p)));
});

test('verifyLoop: the loop ends even if the worker never finishes anything', async () => {
  const a = load(verifyApi(3, 2, 0));
  const res = {};
  assert.equal(await a.verifyLoop('#ver-bar', '#ver-prog', 0, res), 0);
  assert.equal(res.left, 3);
});

test('"Kontrollera resten" does not say "Klart" over the free check\'s warning', async () => {
  const a = load(verifyApi(6, 3, 3), { extra: grab(/\$\('#ver-go'\)\.addEventListener[\s\S]*?\n\}\);\r?\n/) });
  await a.out.handlers['#ver-go:click']();
  assert.ok(!a.out.toasts.some(t => /^Klart/.test(t[0])), 'no "Klart": ' + JSON.stringify(a.out.toasts));
  assert.match(a.out.toasts[a.out.toasts.length - 1][0], MSG);
});

test('"Kontrollera resten" still says "Klart" when the free check finished all', async () => {
  const a = load(verifyApi(2, 3, 99), { extra: grab(/\$\('#ver-go'\)\.addEventListener[\s\S]*?\n\}\);\r?\n/) });
  await a.out.handlers['#ver-go:click']();
  assert.deepEqual(a.out.toasts, [['Klart', false]]);
});

const importApi = check => async (path, body) => (path === 'import' ? { added: body.leads.length, existing: 0, chains: 0 } : check(path, body));
const runImport = async check => {
  const a = load(importApi(check), { extra: grab(/\$\('#imp-form'\)\.addEventListener[\s\S]*?\n\}\);\r?\n/) });
  a.el('#imp-area').value = 'Gävle';
  await a.out.handlers['#imp-form:submit']({ preventDefault() {} });
  return a;
};

test('OSM import: no "Klart." in the log when companies were left unchecked, and the log says so', async () => {
  const a = await runImport(verifyApi(5, 2, 2));
  const lines = a.out.logs.filter(l => l[0] === 'log');
  assert.ok(!lines.some(l => /^Klart/.test(l[1])), 'no "Klart.": ' + JSON.stringify(lines));
  const last = lines[lines.length - 1];
  assert.match(last[1], LOGMSG, 'last log line is the warning: ' + JSON.stringify(last));
  assert.equal(last[2], 'err');
});

test('OSM import: still "Klart." when the free check finished all', async () => {
  const a = await runImport(verifyApi(2, 3, 99));
  const lines = a.out.logs.filter(l => l[0] === 'log');
  assert.match(lines[lines.length - 1][1], /^Klart\. /);
});

const scbApi = check => async (path, body) => (path === 'scb/page' ? { received: 3, added: 3, hasMore: false, nextCursor: null } : check(path, body));
const runScb = async check => {
  const a = load(scbApi(check), { extra: grab(/\$\('#scb-form'\)\.addEventListener[\s\S]*?\n\}\);\r?\n/) });
  await a.out.handlers['#scb-form:submit']({ preventDefault() {} });
  return a;
};

test('SCB import: no "Klart" over the free check\'s warning (log or progress text)', async () => {
  const a = await runScb(verifyApi(3, 1, 1));
  const lines = a.out.logs.filter(l => l[0] === '#scb-log').map(l => l[1]);
  assert.ok(!lines.some(l => /^Klart/.test(l)), 'no "Klart." in the log: ' + JSON.stringify(lines));
  assert.ok(lines.some(l => LOGMSG.test(l)), 'the log has the warning: ' + JSON.stringify(lines));
  assert.ok(!/^Klart/.test(a.out.prog[a.out.prog.length - 1]), 'the progress text is not overwritten by "Klart": ' + a.out.prog.at(-1));
});

test('SCB import: still "Klart" when the free check finished all', async () => {
  const a = await runScb(verifyApi(3, 3, 99));
  const lines = a.out.logs.filter(l => l[0] === '#scb-log').map(l => l[1]);
  assert.match(lines[lines.length - 1], /^Klart\. /);
  assert.match(a.out.prog[a.out.prog.length - 1], /^Klart: /);
});
