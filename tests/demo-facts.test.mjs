// /demo/<slug>/fakta through the real Worker: SQLite as D1, a stub Google on 127.0.0.1. Nothing goes to the net.
// Run: node tests/demo-facts.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';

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
    first: async col => { const r = db.prepare(sql).get(...args); return r == null ? null : col ? r[col] : r; },
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    exec() { const p = db.prepare(sql); return p.columns().length ? p.all(...args) : p.run(...args); },
  };
}
const D1 = { prepare: sql => stmt(sql), batch: async list => list.map(s => s.exec()) };

const calls = [];
let answer = { status: 200, body: {} };
const srv = createServer((req, res) => {
  calls.push({ url: req.url, mask: req.headers['x-goog-fieldmask'], key: req.headers['x-goog-api-key'] });
  res.writeHead(answer.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(answer.body));
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const STUB = `http://127.0.0.1:${srv.address().port}`;
const env = { DB: D1, ADMIN_PASSWORD: 'x-test-123456', GOOGLE_MAPS_KEY: 'g-test-key', GOOGLE_API_BASE: STUB, ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };
const get = async (path, e = env, method = 'GET') => worker.fetch(new Request('https://enkelwebben.se' + path, { method }), e, { waitUntil() {} });

// Schema comes from the worker itself: one call to any demo path runs ensureSchema.
await get('/demo/nothing-here/fakta');
db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city, place_id) VALUES (1, 'scb', 's1', 'Hårstudio Åsa AB', 'harstudio asa', 'Gävle', 'ChIJtest_place_12345')`).run();
db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city) VALUES (2, 'scb', 's2', 'Utan Plats AB', 'utan plats', 'Gävle')`).run();
db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city, place_id, do_not_call) VALUES (3, 'scb', 's3', 'Nej Tack AB', 'nej tack', 'Gävle', 'ChIJtest_place_67890', 1)`).run();
db.prepare(`INSERT INTO demos (slug, lead_id, name, city) VALUES ('harstudio-asa-ab', 1, 'Hårstudio Åsa AB', 'Gävle'), ('utan-plats-ab', 2, 'Utan Plats AB', 'Gävle'), ('nej-tack-ab', 3, 'Nej Tack AB', 'Gävle')`).run();
db.prepare(`INSERT INTO demos (slug, lead_id, name, city, created) VALUES ('gammal', 1, 'Gammal', 'Gävle', datetime('now', '-31 days'))`).run();

const G = ['måndag: 09:00 – 18:00', 'tisdag: 09:00 – 18:00', 'onsdag: 09:00 – 18:00', 'torsdag: 09:00 – 18:00', 'fredag: 09:00 – 18:00', 'lördag: 10:00 – 14:00', 'söndag: Stängt'];
answer = { status: 200, body: { regularOpeningHours: { weekdayDescriptions: G }, rating: 4.7, userRatingCount: 58 } };
let r = await get('/demo/harstudio-asa-ab/fakta');
assert.equal(r.status, 200);
assert.deepEqual(await r.json(), { hours: ['Mån–Fre 09:00–18:00', 'Lör 10:00–14:00', 'Sön Stängt'], rating: '4,7 av 5 på Google (58 omdömen)' });
assert.equal(r.headers.get('cache-control'), 'no-store');
assert.match(r.headers.get('x-robots-tag'), /noindex/);
assert.equal(calls.length, 1);
assert.match(calls[0].url, /^\/v1\/places\/ChIJtest_place_12345\?languageCode=sv&regionCode=SE$/);
assert.equal(calls[0].mask, 'regularOpeningHours.weekdayDescriptions,rating,userRatingCount');
assert.equal(calls[0].key, 'g-test-key');

// Nothing is stored: no column or table holds the hours.
const dump = JSON.stringify(db.prepare('SELECT * FROM leads').all()) + JSON.stringify(db.prepare('SELECT * FROM demos').all());
assert.ok(!/09:00|4\.7|omdömen/.test(dump), 'hours/rating never saved');

// 204 without a Google call: no place, said no thanks, too old, unknown, no key, not GET.
calls.length = 0;
for (const [p, e, m] of [['/demo/utan-plats-ab/fakta'], ['/demo/nej-tack-ab/fakta'], ['/demo/gammal/fakta'], ['/demo/finns-inte/fakta'],
  ['/demo/harstudio-asa-ab/fakta', { ...env, GOOGLE_MAPS_KEY: undefined }], ['/demo/harstudio-asa-ab/fakta', env, 'POST']]) {
  assert.equal((await get(p, e, m)).status, 204, p + ' ' + (m || ''));
}
assert.equal(calls.length, 0, 'no Google calls for those');

// Google errors or odd data: 204, page keeps the example hours.
answer = { status: 500, body: { error: { status: 'INTERNAL' } } };
assert.equal((await get('/demo/harstudio-asa-ab/fakta')).status, 204);
answer = { status: 200, body: { rating: 4.9, userRatingCount: 10 } };
assert.equal((await get('/demo/harstudio-asa-ab/fakta')).status, 204, 'rating without hours: nothing');

// Daily cap: 8 demo calls a day, then 204 with no call (a failed call above was given back).
calls.length = 0;
answer = { status: 200, body: { regularOpeningHours: { weekdayDescriptions: G } } };
let okN = 0;
for (let i = 0; i < 12; i++) if ((await get('/demo/harstudio-asa-ab/fakta')).status === 200) okN++;
const used = db.prepare("SELECT n FROM google_usage WHERE sku = 'demo' AND length(period) > 7").get().n;
assert.equal(used, 8, 'day count stops at 8');
assert.equal(okN, 6, 'first call + rating-only call used 2 of 8, so 6 more');
assert.equal(calls.length, 6, 'no Google call past the cap');

// Demo page itself is untouched by a /fakta-like slug.
assert.equal((await get('/demo/harstudio-asa-ab/fakta/x')).status, 404);
srv.close();
console.log('demo-facts: all checks passed');
