// Shared set-up for the testgap-*.test.mjs files (EW-TESTGAP, 2026-12-23). Not a test itself.
// One "world" = the real Worker (imported fresh, so its schema cache is its own) on an in-memory SQLite posing as D1,
// with a fake network: SCB, the mail service, DNS and websites answer from here; anything else throws. Nothing leaves the PC.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

let hooked = false, worlds = 0;
export const SITE = 'https://enkelwebben.se', PW = 'test-losenord-123', TOKEN = 'atlas-stats-token-0123456789';

export async function makeWorld(over = {}) {
  if (!hooked) {
    registerHooks({ load(url, ctx, next) {
      if (url.split('?')[0].endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url.split('?')[0]), 'utf8')) };
      return next(url, ctx);
    } });
    hooked = true;
  }
  const worker = (await import('../src/worker.js?world=' + (++worlds))).default;
  const db = new DatabaseSync(':memory:');
  const sqlSeen = [];
  let failOn = null;   // a RegExp: any SQL matching it throws (to test error paths)
  function stmt(sql, args = []) {
    const guard = () => { sqlSeen.push(sql); if (failOn && failOn.test(sql)) throw new Error('D1 test failure: ' + sql.slice(0, 40)); };
    return {
      bind: (...a) => stmt(sql, a),
      all: async () => { guard(); return { results: db.prepare(sql).all(...args) }; },
      raw: async () => { guard(); return db.prepare(sql).all(...args).map(r => Object.values(r)); },   // D1 .raw(): rows as arrays (EW-LEADLIST-SLIM)
      first: async col => { guard(); const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
      run: async () => { guard(); const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
      exec() { guard(); const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
    };
  }
  const D1 = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const o = list.map(s => s.exec()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  const assets = { fetch: async req => {
    const p = new URL(req.url).pathname;
    if (/^\/mall[\w-]*$/.test(p)) { try { return new Response(readFileSync(new URL('..' + p + '.html', import.meta.url), 'utf8')); } catch { /* fall through */ } }
    return new Response('nf', { status: 404 });
  } };
  const env = { DB: D1, ADMIN_PASSWORD: PW, STATS_TOKEN: TOKEN, OUTREACH_MODE: 'live', SCB_API_KEY: 'k', SCB_API_BASE: 'https://scb.test/v1',
    MAIL_API_KEY: 'x', MAIL_API_URL: 'https://mail.test/send', MAIL_FROM: 'EnkelWebben <hej@enkelwebben.se>', MAIL_REPLY_TO: 'hej@enkelwebben.se',
    ASSETS: assets, ...over };

  // Fake network.
  const net = { mails: [], scbDown: new Set(), sites: {}, calls: [] };
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url && url.url || url));
    net.calls.push(u.href);
    if (u.host === 'scb.test') {
      const org = u.pathname.match(/(\d{10,12})/)[1].slice(-10);
      if (net.scbDown.has(org)) throw new Error('SCB timeout (test)');
      if (u.pathname.includes('/juridiskaenheter/')) return Response.json({ reklamSparrTyp: 1, epostSparrTyp: 1 });
      return Response.json([{ reklamSparrTyp: 1, epostSparrTyp: 1 }]);
    }
    if (u.host === 'mail.test') { const b = JSON.parse(init.body); net.mails.push(b); return Response.json({ id: 'm' + net.mails.length }); }
    if (u.host === 'cloudflare-dns.com') { const name = u.searchParams.get('name'); return Response.json({ Status: 0, Answer: [{ type: 15, data: '10 mx.' + name + '.' }] }); }
    const site = net.sites[u.host];
    if (site) return typeof site === 'function' ? site(u) : new Response(site, { headers: { 'content-type': 'text/html' } });
    throw new Error('unexpected fetch ' + u.href);
  };
  const errors = [];
  console.error = (...a) => errors.push(a.map(String).join(' '));

  await worker.fetch(new Request(SITE + '/admin'), env, {});   // schema
  const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: PW }), headers: { origin: SITE } }), env, {});
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const admin = (path, body, e = env) => worker.fetch(new Request(SITE + '/api/admin/' + path, body === undefined ? { headers: { cookie } }
    : { method: 'POST', headers: { cookie, 'x-ew': '1', origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify(body) }), e, {});
  const tick = (iso, e = env) => worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Date.parse(iso) }, e);
  const day = async (date, e = env, from = '05:00', to = '14:00') => {
    for (let t = Date.parse(`${date}T${from}:00Z`); t <= Date.parse(`${date}T${to}:00Z`); t += 300000) await tick(new Date(t).toISOString(), e);
  };
  const q = (date) => db.prepare('SELECT * FROM outreach_queue WHERE day = ? ORDER BY id').all(date);
  const ins = db.prepare(`INSERT INTO leads (source, source_id, name, norm_name, email, city, kind, web_status, score, org_nr) VALUES ('scb', ?, ?, ?, ?, 'Gävle', ?, 'none', ?, ?)`);
  const addLead = (org, name, email, kind = 'salon', score = 90) => Number(ins.run(org, name, name.toLowerCase(), email, kind, score, org).lastInsertRowid);
  return { worker, db, env, net, errors, cookie, admin, tick, day, q, addLead, sqlSeen, failOn: re => { failOn = re; } };
}
