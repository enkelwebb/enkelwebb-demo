// W52 (2026-12-22): fonts and photos get a cache lifetime through Cloudflare's _headers file; pages, fonts.css, /api and /demo never do.
// Run: node --test tests/static-headers.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
// Cloudflare's format: a path pattern on its own line, then indented "Name: value" lines. "*" matches anything, also "/".
function rules(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) out.push({ pattern: line.trim(), headers: {} });
    else { const m = line.trim().match(/^([^:]+):\s*(.*)$/); out.at(-1).headers[m[1].toLowerCase()] = m[2]; }
  }
  return out;
}
const toRegex = p => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
const cacheFor = (all, path) => all.filter(r => toRegex(r.pattern).test(path)).map(r => r.headers['cache-control']).filter(Boolean);
const maxAge = v => Number((/max-age=(\d+)/.exec(v) || [])[1] || 0);

test('fonts and images are cached for days, without immutable', () => {
  const all = rules(read('_headers'));
  for (const [path, min] of [['/fonts/syne/normal-400-500-600-700-800-latin.woff2', 7 * 86400], ['/img/dela-el.jpg', 86400], ['/img/electrician-cable-900.webp', 86400]]) {
    const c = cacheFor(all, path);
    assert.equal(c.length, 1, path + ' has exactly one cache rule');
    assert.ok(maxAge(c[0]) >= min && /public/.test(c[0]) && !/immutable/.test(c[0]), path + ': ' + c[0]);
  }
});

test('pages, fonts.css, /api and /demo keep the default (always revalidated)', () => {
  const all = rules(read('_headers'));
  for (const path of ['/', '/index.html', '/enkel-webb-formular-public', '/enkel-webb-formular.html', '/leveransguide.html', '/integritet',
    '/404.html', '/finns-inte', '/fonts/fonts.css', '/api/order', '/demo/provstrom-el', '/admin', '/robots.txt', '/sitemap.xml'])
    assert.deepEqual(cacheFor(all, path), [], path + ' must not get a cache lifetime');
});

test('_headers is not published as a file and the asset rules still serve fonts and img', () => {
  const ignore = read('.assetsignore');
  assert.ok(!/^!\/?_headers/m.test(ignore), '_headers must not be allow-listed as a public file');
  assert.ok(/^!\/fonts\/$/m.test(ignore) && /^!\/img\/$/m.test(ignore));
});

// EW-SEC (2026-12-23): every static page and file gets the basic safety headers. Before, the order forms could be framed
// by any other site (clickjacking) and browsers were never told to stay on https.
const allHeaders = (all, path) => Object.assign({}, ...all.filter(r => toRegex(r.pattern).test(path)).map(r => r.headers));
test('static pages and files carry the safety headers', () => {
  const all = rules(read('_headers'));
  for (const path of ['/', '/enkel-webb-formular', '/enkel-webb-formular-public.html', '/integritet', '/mall1.html', '/404.html', '/img/dela-el.jpg', '/fonts/fonts.css']) {
    const h = allHeaders(all, path);
    assert.equal(h['x-content-type-options'], 'nosniff', path);
    assert.equal(h['x-frame-options'], 'SAMEORIGIN', path);
    assert.match(h['content-security-policy'] || '', /frame-ancestors 'self'/, path);
    assert.equal(h['referrer-policy'], 'strict-origin-when-cross-origin', path);
    assert.ok(maxAge(h['strict-transport-security']) >= 86400 * 180 && !/preload/.test(h['strict-transport-security']), path + ' HSTS, no preload');
  }
});
