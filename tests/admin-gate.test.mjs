// Atlas W46c: the admin's "Nya att mejla" list uses the same send gate as the automatic and hand-drafted mails
// (sequence.js staticGate). Through the real Worker: SQLite as D1, nothing goes to the net.
// Run: node tests/admin-gate.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { listRows } from './lead-list.mjs';   // the admin's own decoder of GET leads (EW-LEADLIST-SLIM)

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
    raw: async () => db.prepare(sql).all(...args).map(r => Object.values(r)),   // D1 .raw(): rows as arrays (EW-LEADLIST-SLIM)
    first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => list.map(s => s.exec()) };
const env = { DB: D1, ADMIN_PASSWORD: 'x-test-123456', ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };
const SITE = 'https://enkelwebben.se';
const ctx = { waitUntil: () => {} };
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };

// Schema from the worker itself.
await worker.fetch(new Request(SITE + '/demo/nothing-here'), env, ctx);
const add = (id, name, kind, email, org, extra = '') => db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city, kind, email, org_nr, web_status${extra ? ', ' + extra.split('=')[0] : ''})
  VALUES (?, 'scb', ?, ?, ?, 'Gävle', ?, ?, ?, 'none'${extra ? ', ' + extra.split('=')[1] : ''})`).run(id, 's' + id, name, name.toLowerCase(), kind, email, org);
add(1, 'Gävle El AB', 'trades', 'info@gavleel.se', '5591234501');
add(2, 'TNT Säkerhet AB', 'trades', 'info@tntsakerhet.se', '5591234502');                 // wrong trade by name (W46b)
add(3, 'Salong Ett AB', 'salon', 'anna.svensson@salongett.se', '5591234503');              // personal address
add(4, 'Salong Två AB', 'salon', 'info@salongtva.se', '5591234504');
add(5, 'Salong Tre Filial AB', 'salon', 'info@salongtre.se', '5591234505');                // same address as 6, which got a mail
add(6, 'Salong Tre AB', 'salon', 'info@salongtre.se', '5591234506', "emailed='2026-12-20'");
db.prepare("INSERT INTO mail_log (lead_id, kind, mode, to_addr, day) VALUES (6, 'first', 'sent', 'info@salongtre.se', '2026-12-20')").run();

const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }),
  headers: { origin: SITE, 'content-type': 'application/x-www-form-urlencoded' } }), env, ctx);
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
assert.match(cookie, /=\d+\./, 'logged in');
const res = await worker.fetch(new Request(SITE + '/api/admin/leads', { headers: { cookie } }), env, ctx);
eq(res.status, 200);
const leads = new Map(listRows(await res.json()).map(l => [l.id, l]));

// 1. The endpoint carries the gate's reason per SCB lead that has not been mailed.
eq(leads.get(1).gate, null, 'a real electrician passes');
eq(leads.get(2).gate, 'namnet tyder på annan bransch', 'wrong trade');
eq(leads.get(3).gate, 'personlig e-postadress (bara allmänna företagsadresser)', 'personal address');
eq(leads.get(5).gate, 'företaget har redan fått mejl', 'same address already mailed under another lead');
eq(leads.get(6).gate, null, 'already mailed leads get no gate (the list skips them anyway)');

// 2. The admin's own firstMail rule (code taken from admin.html) skips gated leads.
const adm = readFileSync(new URL('../src/admin.html', import.meta.url), 'utf8');
const grab = re => { const m = adm.match(re); assert.ok(m, 'admin code moved: ' + re); return m[0]; };
const firstMail = new Function(`${grab(/const EMAIL_RE = [^\r\n]*/)}\n${grab(/const FIRST_WEB = [^\r\n]*/)}\n${grab(/const firstMail = l => [\s\S]*?;\r?\n/)}\nreturn firstMail;`)();
eq([...leads.values()].filter(firstMail).map(l => l.id).sort(), [1, 4], 'only the gate-passing, not-yet-mailed leads are listed');
eq(/Mejlas inte: ' \+ l\.gate/.test(adm), true, 'the drawer says why');

console.log(`admin-gate: ${n} checks ok`);
