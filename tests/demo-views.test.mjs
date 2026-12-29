// Plan C6: was a lead's demo opened? Through the real Worker: SQLite as D1, nothing goes to the net.
// Demo pages send the site's own cookie-free beacon (/api/hit, path /demo/<slug>); the admin gets views per lead,
// the site's own visitor numbers leave demo pages out, and a demo's hits go when the demo goes.
// Run: node tests/demo-views.test.mjs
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
const { DEMO_DAYS } = await import('../src/demo.js');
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
const pending = [];
const ctx = { waitUntil: p => pending.push(p) };
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const hit = async (p, extra = {}, ua = UA) => {
  await worker.fetch(new Request(SITE + '/api/hit', { method: 'POST', body: JSON.stringify({ p, r: '', e: 'pv' }),
    headers: { origin: SITE, 'user-agent': ua, 'cf-connecting-ip': '203.0.113.7', ...extra } }), env, ctx);
  await Promise.all(pending.splice(0));
};

// Schema from the worker itself.
await worker.fetch(new Request(SITE + '/demo/nothing-here'), env, ctx);
db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city) VALUES (1, 'scb', 's1', 'Hårstudio Åsa AB', 'harstudio asa', 'Gävle')`).run();
db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city) VALUES (2, 'scb', 's2', 'Ingen Visning AB', 'ingen visning', 'Gävle')`).run();
db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city, do_not_call) VALUES (3, 'scb', 's3', 'Nej Tack AB', 'nej tack', 'Gävle', 1)`).run();
db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city) VALUES (4, 'scb', 's4', 'Gammal Demo AB', 'gammal demo', 'Gävle')`).run();
db.prepare(`INSERT INTO demos (slug, lead_id, name, city) VALUES ('harstudio-asa-ab', 1, 'Hårstudio Åsa AB', 'Gävle'), ('ingen-visning-ab', 2, 'Ingen Visning AB', 'Gävle'), ('nej-tack-ab', 3, 'Nej Tack AB', 'Gävle')`).run();
db.prepare(`INSERT INTO demos (slug, lead_id, name, city, created) VALUES ('gammal-demo-ab', 4, 'Gammal Demo AB', 'Gävle', datetime('now', '-31 days'))`).run();

// Admin session.
const login = await worker.fetch(new Request(SITE + '/admin/login', { method: 'POST', body: new URLSearchParams({ password: env.ADMIN_PASSWORD }),
  headers: { origin: SITE, 'content-type': 'application/x-www-form-urlencoded' } }), env, ctx);
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
assert.match(cookie, /=\d+\./, 'logged in');
const admin = async path => (await worker.fetch(new Request(SITE + '/api/admin/' + path, { headers: { cookie } }), env, ctx)).json();

// Visits: two on one demo (one with a trailing slash), one on the refused and one on the old demo, one on the front page.
await hit('/demo/harstudio-asa-ab');
await hit('/demo/harstudio-asa-ab/');
await hit('/demo/nej-tack-ab');
await hit('/demo/gammal-demo-ab');
await hit('/');
// Not counted: a link scanner / headless UA, the admin's own look, a beacon from another site.
await hit('/demo/harstudio-asa-ab', {}, 'Mozilla/5.0 HeadlessChrome/131.0');
await hit('/demo/harstudio-asa-ab', { cookie });
await hit('/demo/harstudio-asa-ab', { origin: 'https://example.com' });
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM hits WHERE path = '/demo/harstudio-asa-ab'").get().n, 2, 'trailing slash folded, bots/admin/other sites not counted');

let d = await admin('leads');
const views = Object.fromEntries(d.demoViews.map(v => [v.id, v]));
assert.equal(views[1].n, 2, 'lead 1: demo opened twice');
assert.match(views[1].last, /^\d{4}-\d{2}-\d{2}$/);
assert.equal(views[2], undefined, 'lead 2: never opened');
assert.equal(listRows(d).length, 4);

// The site's own numbers leave demo pages out; demos get their own line.
const v = await admin('visitors?days=30');
assert.equal(v.totals.pv, 1, 'only the front page counts as a site visit');
assert.ok(v.pages.every(p => !p.path.startsWith('/demo/')), 'no company names in the page list');
assert.equal(v.series.reduce((s, x) => s + x.pv, 0), 1);
assert.deepEqual({ ...v.demos }, { pages: 3, pv: 4 });

// W32: every demo address without a page gives the same friendly 404, so it says nothing about a company.
const gone = async (slug, method = 'GET') => { const r = await worker.fetch(new Request(SITE + '/demo/' + slug, { method }), env, ctx); return { status: r.status, robots: r.headers.get('x-robots-tag'), cache: r.headers.get('cache-control'), html: await r.text() }; };
const unknown = await gone('finns-inte-ab');
assert.equal(unknown.status, 404);
assert.match(unknown.robots, /noindex/);
assert.match(unknown.html, /Förslaget ligger inte uppe längre/);
assert.match(unknown.html, new RegExp(`uppe i ${DEMO_DAYS} dagar`), 'same number of days as the code');
for (const s of ['gammal-demo-ab', 'nej-tack-ab', 'Fel_Adress', 'x'.repeat(80), '']) assert.deepEqual(await gone(s), unknown, `/demo/${s} looks like an unknown address`);
assert.deepEqual(await gone('finns-inte-ab', 'HEAD'), { ...unknown, html: '' });
assert.notEqual((await gone('ingen-visning-ab')).status, 404, 'a live demo is not gone (500 here: this test has no template)');

// Nightly job: the old (31 days) and the refused demo go, and their hits with them; the live demo's hits stay.
await worker.scheduled({}, env, ctx);
await Promise.all(pending.splice(0));
const left = db.prepare("SELECT path, COUNT(*) AS n FROM hits GROUP BY path ORDER BY path").all().map(r => `${r.path}:${r.n}`);
assert.deepEqual(left, ['/:1', '/demo/harstudio-asa-ab:2']);
assert.deepEqual(await gone('gammal-demo-ab'), unknown, 'the same page after the row is deleted');
d = await admin('leads');
assert.deepEqual(d.demoViews.map(x => [x.id, x.n]), [[1, 2]]);

// A deleted lead: its demo goes at once, its hits the same night.
await worker.fetch(new Request(SITE + '/api/admin/leads/1/delete', { method: 'POST', body: '{}', headers: { cookie, origin: SITE, 'x-ew': '1', 'content-type': 'application/json' } }), env, ctx);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM demos WHERE lead_id = 1').get().n, 0, 'lead delete removed its demo');
await worker.scheduled({}, env, ctx);
await Promise.all(pending.splice(0));
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM hits WHERE path LIKE '/demo/%'").get().n, 0, 'no demo hits left without a demo');
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM hits WHERE path = '/'").get().n, 1, 'site hits untouched');
console.log('demo-views: all checks passed');
