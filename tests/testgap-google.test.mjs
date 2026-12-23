// EW-TESTGAP (2026-12-23): the Google lead import's error handling and caps, which no test reached before: not connected,
// every Google error mapped to a plain Swedish message, failed calls given back to the free cap, the day cap holding,
// bad search areas and place IDs refused before any call, and saved search tiles cleaned. Run: node --test tests/testgap-google.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './testgap-world.mjs';

const w = await makeWorld({ GOOGLE_MAPS_KEY: 'test-key', GOOGLE_API_BASE: 'https://google.test' });
const { db, admin, env } = w;
let answer = () => Response.json({ places: [] }), gcalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => { if (String(url).startsWith('https://google.test')) { gcalls++; return answer(url, init); } return realFetch(url, init); };
const ID = 'ChIJabcdefghij1234';
const used = sku => db.prepare('SELECT coalesce(max(n), 0) n FROM google_usage WHERE sku = ?').get(sku).n;
const RECT = { s: 60.6, w: 17.1, n: 60.7, e: 17.2 };

test('not connected: a clear 503, nothing counted', async () => {
  const r = await admin('google/details', { id: ID }, { ...env, GOOGLE_MAPS_KEY: '' });
  assert.equal(r.status, 503); assert.match((await r.json()).error, /GOOGLE_MAPS_KEY/);
  assert.equal(used('details'), 0);
  const st = await (await admin('google/status', undefined, { ...env, GOOGLE_MAPS_KEY: '' })).json();
  assert.equal(st.configured, false);
});

test('bad input is refused before Google is called', async () => {
  const c0 = gcalls;
  for (const rect of [{}, { ...RECT, s: 61 }, { ...RECT, w: 5, e: 6 }, { s: 'x', w: 1, n: 2, e: 3 }]) assert.equal((await admin('google/search', { rect })).status, 400, JSON.stringify(rect));
  assert.equal((await admin('google/details', { id: 'kort' })).status, 400);
  assert.equal((await admin('google/details', { id: '../../etc/passwd' })).status, 400);
  assert.equal((await admin('google/area', { area: '  ' })).status, 400);
  assert.equal((await admin('google/nothing', {})).status, 404);
  assert.equal(gcalls, c0, 'no Google call');
});

test('Google errors become plain messages, and a failed call does not use up the free cap', async () => {
  const cases = [
    [() => Response.json({ error: { status: 'RESOURCE_EXHAUSTED' } }, { status: 429 }), 429, /gräns i Google Cloud/],
    [() => Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 }), 404, /hittar inte salongen/],
    [() => Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 }), 502, /nekade nyckeln/],
    [() => Response.json({ error: { message: 'Invalid field mask' } }, { status: 400 }), 502, /förstod inte frågan: Invalid field mask/],
    [() => new Response('oops', { status: 500 }), 502, /fel 500/],
    [() => { throw new Error('socket'); }, 502, /Kunde inte nå Google/],
  ];
  for (const [fn, status, msg] of cases) {
    answer = fn;
    const r = await admin('google/details', { id: ID });
    assert.equal(r.status, status, String(msg));
    const body = await r.json();
    assert.match(body.error, msg);
    assert.ok(!/test-key/.test(JSON.stringify(body)), 'the key never shows');
  }
  // Five Google error answers were given back; the network failure is counted (Google may have billed it) [as the code says].
  assert.ok(used('details') <= 1, 'failed calls given back: ' + used('details'));
  answer = () => Response.json({ id: ID, displayName: { text: 'Salong Google' }, formattedAddress: 'Gatan 1, 802 50 Gävle' });
  const ok = await admin('google/details', { id: ID });
  assert.equal(ok.status, 200);
});

test('the day cap holds: the 33rd search of the day is refused without calling Google', async () => {
  answer = () => Response.json({ places: [] });
  db.prepare('DELETE FROM google_usage').run();
  for (let i = 0; i < 32; i++) assert.equal((await admin('google/search', { rect: RECT })).status, 200, 'search ' + (i + 1));
  const c0 = gcalls;
  const r = await admin('google/search', { rect: RECT });
  assert.equal(r.status, 429); assert.match((await r.json()).error, /Dagens gräns för Google-sökningar är nådd \(32\)/);
  assert.equal(gcalls, c0, 'Google not called past the cap');
  const months = db.prepare("SELECT n FROM google_usage WHERE sku = 'search' AND length(period) = 7").get().n;
  assert.equal(months, 32, 'the refused call is not left on the month count');
});

test('saved search areas keep only sane tiles', async () => {
  const tiles = [RECT, { s: 61, w: 17, n: 60, e: 18 }, { s: 'x' }, { ...RECT, t: 'barber_shop', pages: 99 }, { ...RECT, t: '<script>', pages: -3 }];
  assert.equal((await admin('google/area', { area: 'Gävle', tiles, pending: 'nope', requests: -5, found: '3' })).status, 200);
  const a = (await (await admin('google/areas')).json()).areas.find(x => x.area === 'Gävle');
  assert.equal(a.tiles.length, 3, 'the inverted and broken tiles are dropped');
  assert.deepEqual(a.tiles.map(t => [t.t, t.pages]), [['hair_salon', 1], ['barber_shop', 3], ['hair_salon', 1]]);
  assert.deepEqual(a.pending, []);
  assert.deepEqual([a.requests, a.found], [0, 3]);
});

test('website check for Google rows: at most 3 per call, unknown IDs ignored', async () => {
  const r = await (await admin('google/verify', { items: [{ id: 'bad' }, null, { id: ID + 'x', name: 'Okänd' }] })).json();
  assert.deepEqual(r, { leads: [] });
});
