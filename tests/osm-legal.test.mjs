// EW-OSM-LEGAL (legal.md rows 25 + 27, 2026-12-25). Through the real Worker: SQLite as D1, nothing goes to the net.
// Row 25: the main Overpass server (overpass-api.de) is "for use by the OSM community only" and not for commercial
// apps, so the admin's 'Hämta från OpenStreetMap' asks only overpass.private.coffee ("use our service in any project"),
// and the admin's CSP no longer lets the browser call overpass-api.de.
// Row 27: OSM data is under ODbL; a demo made from an OSM lead shows the notice
// 'Uppgifter från © OpenStreetMap-bidragsgivare (ODbL)' with a link to openstreetmap.org/copyright. SCB demos don't.
// Run: node --test tests/osm-legal.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { renderDemoFor } from '../src/demo.js';

registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.html')) return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(readFileSync(fileURLToPath(url), 'utf8')) };
    return next(url, ctx);
  },
});
const worker = (await import('../src/worker.js')).default;
const root = fileURLToPath(new URL('..', import.meta.url));
const read = p => readFileSync(join(root, p), 'utf8');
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
const TEMPLATES = { '/mall1': read('mall1.html'), '/mall3': read('mall3.html') };
const env = {
  DB: { prepare: sql => stmt(sql), batch: async list => list.map(s => s.exec()) },
  ADMIN_PASSWORD: 'x-test-123456',
  ASSETS: { fetch: async r => { const t = TEMPLATES[new URL(r.url).pathname]; return t ? new Response(t) : new Response('nf', { status: 404 }); } },
};
const SITE = 'https://enkelwebben.se';
const ctx = { waitUntil: () => {} };
const get = p => worker.fetch(new Request(SITE + p), env, ctx);

const NOTICE = 'Uppgifter från © OpenStreetMap-bidragsgivare (ODbL)';
const LINK = 'href="https://www.openstreetmap.org/copyright"';
const text = h => h.replace(/<[^>]+>/g, '');

test('row 25: the admin asks only Overpass instances that allow any project, not overpass-api.de', () => {
  const admin = read('src/admin.html');
  const line = admin.match(/const OVERPASS = \[([^\]]*)\]/);
  assert.ok(line, 'const OVERPASS found');
  assert.ok(!line[1].includes('overpass-api.de'), 'overpass-api.de still in OVERPASS: ' + line[1]);
  assert.match(line[1], /'https:\/\/overpass\.private\.coffee\/api\/interpreter'/);
});

test('row 25: the CSP the Worker sends for /admin has no overpass-api.de, keeps private.coffee and Nominatim', async () => {
  const r = await get('/admin');
  assert.equal(r.status, 200);
  const csp = r.headers.get('content-security-policy') || '';
  const connect = (csp.split(/;\s*/).find(d => d.startsWith('connect-src ')) || '');
  assert.equal(connect, "connect-src 'self' https://overpass.private.coffee https://nominatim.openstreetmap.org");
});

test('row 25: nothing else in the repo points at overpass-api.de', () => {
  const hits = [];
  const walk = dir => {
    for (const f of readdirSync(dir)) {
      if (f === 'node_modules' || f === '.git' || f === '.wrangler') continue;
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(js|mjs|cjs|html|json|jsonc|toml)$/.test(f) && !p.endsWith('osm-legal.test.mjs') && readFileSync(p, 'utf8').includes('overpass-api.de')) hits.push(p);
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});

test('row 27: renderDemoFor adds the OSM notice and link for source osm only (salon and trades templates)', () => {
  for (const [tpl, kind] of [[TEMPLATES['/mall1'], 'hair'], [TEMPLATES['/mall3'], 'trades']]) {
    const osm = renderDemoFor(tpl, { name: 'Salong OSM', city: 'Gävle', kind, source: 'osm' });
    assert.ok(text(osm).includes(NOTICE), `${kind}: notice missing`);
    assert.ok(osm.includes(LINK), `${kind}: copyright link missing`);
    assert.equal(osm.split('openstreetmap.org/copyright').length - 1, 1, `${kind}: one notice only`);
    for (const source of ['scb', 'google', 'manual', undefined]) {
      const h = renderDemoFor(tpl, { name: 'Salong X', city: 'Gävle', kind, source });
      assert.ok(!h.includes('OpenStreetMap'), `${kind}/${source}: OSM notice where it doesn't belong`);
    }
  }
});

test('row 27: /demo/<slug> of an OSM lead shows the notice, an SCB lead\'s demo does not', async () => {
  await get('/demo/nothing-here');   // schema from the worker itself
  db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city, street, kind) VALUES (1, 'osm', 'node/1', 'Klippstugan', 'klippstugan', 'Gävle', 'Storgatan 1', 'hair')`).run();
  db.prepare(`INSERT INTO leads (id, source, source_id, name, norm_name, city) VALUES (2, 'scb', '5560000000', 'Hårstudio Åsa AB', 'harstudio asa', 'Gävle')`).run();
  db.prepare(`INSERT INTO demos (slug, lead_id, name, city) VALUES ('klippstugan', 1, 'Klippstugan', 'Gävle'), ('harstudio-asa-ab', 2, 'Hårstudio Åsa AB', 'Gävle')`).run();
  const osm = await get('/demo/klippstugan');
  assert.equal(osm.status, 200);
  const oh = await osm.text();
  assert.match(oh, /Klippstugan/);
  assert.ok(text(oh).includes(NOTICE), 'OSM demo: notice missing');
  assert.ok(oh.includes(LINK), 'OSM demo: copyright link missing');
  const scb = await get('/demo/harstudio-asa-ab');
  assert.equal(scb.status, 200);
  const sh = await scb.text();
  assert.match(sh, /Hårstudio Åsa/);
  assert.ok(!sh.includes('OpenStreetMap'), 'SCB demo got the OSM notice');
});
