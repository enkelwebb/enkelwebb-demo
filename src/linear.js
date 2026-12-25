// Regex-free twins of eight patterns that backtrack quadratically on long text (EW-REDOS-RELEASE, Atlas 2026-12-25).
// Each function gives exactly what the old regex gave (tests/redos-release.test.mjs runs the old regex as the oracle on
// many generated inputs), but in one pass. The old regex is named above each function.
// Spans are [start, end) into the input, or null when the old regex found nothing.

// The characters JavaScript's \s matches (no u flag, so one UTF-16 unit at a time)
const SPACE = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005,
  0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]);
const isSpace = (s, i) => SPACE.has(s.charCodeAt(i));
// What '.' does not match (line terminators)
const isLineEnd = c => c === 0x0a || c === 0x0d || c === 0x2028 || c === 0x2029;

// /<p id="demo-note"[^>]*>[^<]*<\/p>/
export function demoNoteSpan(h) {
  const open = '<p id="demo-note"';
  let from = 0;
  for (;;) {
    const i = h.indexOf(open, from);
    if (i < 0) return null;
    const gt = h.indexOf('>', i + open.length);
    if (gt < 0) return null;                       // no '>' after this start, so none after any later start
    const lt = h.indexOf('<', gt + 1);
    if (lt < 0) return null;
    if (h.startsWith('</p>', lt)) return [i, lt + 4];
    from = gt + 1;                                 // every start before gt reaches the same '>' and the same '<'
  }
}

// /(<p class="info-block-value" id="demo-hours">[\s\S]*?)(\s*<\/p>)/ -> [start, split, end]: $1 = start..split, $2 = split..end
export function hoursSplit(h) {
  const open = '<p class="info-block-value" id="demo-hours">';
  const i = h.indexOf(open);
  if (i < 0) return null;
  const body = i + open.length, q = h.indexOf('</p>', body);
  if (q < 0) return null;                          // the first start sees every '</p>' a later one could
  let p = q;
  while (p > body && isSpace(h, p - 1)) p--;
  return [i, p, q + 4];
}

// /<h1[\s\S]*?<\/h1>/
export function firstH1Span(h) {
  const i = h.indexOf('<h1');
  if (i < 0) return null;
  const q = h.indexOf('</h1>', i + 3);
  return q < 0 ? null : [i, q + 5];
}

// /maps\/search\/\?api=1&amp;query=[^"]*"/
export function mapLinkSpan(h) {
  const open = 'maps/search/?api=1&amp;query=';
  const i = h.indexOf(open);
  if (i < 0) return null;
  const q = h.indexOf('"', i + open.length);       // no '"' after the first start: none after a later one either
  return q < 0 ? null : [i, q + 1];
}

// /\s*<figcaption class="note">Exempelkarta[^<]*<\/figcaption>/
export function mapCaptionSpan(h) {
  const open = '<figcaption class="note">Exempelkarta';
  let from = 0;
  for (;;) {
    const i = h.indexOf(open, from);
    if (i < 0) return null;
    const lt = h.indexOf('<', i + open.length);
    if (lt < 0) return null;
    if (h.startsWith('</figcaption>', lt)) {
      let s = i;
      while (s > 0 && isSpace(h, s - 1)) s--;
      return [s, lt + 13];
    }
    from = lt;                                     // the only '<' in open is its first character
  }
}

// s.replace(/\s*,[\s,]*/g, ', ')
export function tidyCommas(s) {
  let out = '', i = 0;
  const n = s.length;
  while (i < n) {
    let e = i;
    while (e < n && isSpace(s, e)) e++;
    if (e < n && s.charCodeAt(e) === 0x2c) {
      e++;
      while (e < n && (isSpace(s, e) || s.charCodeAt(e) === 0x2c)) e++;
      out += ', ';
      i = e;
    } else if (e > i) {
      out += s.slice(i, e);                        // a space run not followed by ',': no start inside it matches either
      i = e;
    } else {
      out += s[i];
      i++;
    }
  }
  return out;
}

// s.replace(/^[\s,]+|[\s,]+$/g, '')
export function trimCommaSpace(s) {
  const skip = i => isSpace(s, i) || s.charCodeAt(i) === 0x2c;
  let a = 0, b = s.length;
  while (a < b && skip(a)) a++;
  while (b > a && skip(b - 1)) b--;
  return s.slice(a, b);
}

// s.replace(/[/?#].*$/, '')
export function cutPathTail(s) {
  let start = 0;
  for (let i = s.length - 1; i >= 0; i--) if (isLineEnd(s.charCodeAt(i))) { start = i + 1; break; }
  for (let i = start; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x2f || c === 0x3f || c === 0x23) return s.slice(0, i);
  }
  return s;
}

// ── EW-REDOS-OLD (Atlas, 2026-12-25): the slow spots that were on main before the release branch ──
// Same rules as above; tests/redos-old.test.mjs runs each old regex as the oracle.

// A non-u /i regex folds only ASCII letters onto ASCII letters (no Kelvin sign -> k, long s -> s, İ -> i), so its
// matches against an ASCII needle are exactly the indexOf hits in this copy. Same length as s, unlike toLowerCase.
export const asciiLower = s => s.replace(/[A-Z]+/g, m => m.toLowerCase());
const isDigit = (s, i) => { const c = s.charCodeAt(i); return c >= 0x30 && c <= 0x39; };   // NaN past the end: false
// The first index >= from of needle in s, for froms that only grow: each part of s is searched once
function forward(s, needle) {
  let at = -2;
  return from => (at === -1 || at >= from ? at : (at = s.indexOf(needle, from)));
}

// s.replace(/[\s,]*(?<!\p{L})l+gh\.?\s*\d+/giu, '')   (displayStreet: an apartment number never goes on a page)
const LETTER = /^\p{L}$/u;
function letterBefore(s, i) {                       // the lookbehind reads the code point that ends at i (u flag)
  if (i <= 0) return false;
  const lo = s.charCodeAt(i - 1);
  const cp = lo >= 0xdc00 && lo <= 0xdfff && i >= 2 && (s.charCodeAt(i - 2) & 0xfc00) === 0xd800 ? s.codePointAt(i - 2) : lo;
  return LETTER.test(String.fromCodePoint(cp));
}
export function dropLgh(s) {
  const n = s.length;
  const isL = j => { const c = s.charCodeAt(j); return c === 0x6c || c === 0x4c; };          // l L (nothing else folds to l)
  const is = (j, a) => (s.charCodeAt(j) | 0x20) === a;                                        // g G, h H
  let out = '', from = 0, i = 0;
  while (i < n) {
    if (!isL(i) || letterBefore(s, i)) { i++; continue; }
    let j = i;
    while (j < n && isL(j)) j++;                   // the l's after the first are preceded by a letter: no start there
    let e = -1;
    if (is(j, 0x67) && is(j + 1, 0x68)) {
      let k = j + 2;
      if (s.charCodeAt(k) === 0x2e) k++;           // '\.?': without the dot the next char is '.', no space or digit
      while (k < n && isSpace(s, k)) k++;
      if (isDigit(s, k)) { while (isDigit(s, k)) k++; e = k; }
    }
    if (e < 0) { i = j; continue; }
    let a = i;                                     // [\s,]* : the run of spaces and commas just before, from the last match on
    while (a > from && (isSpace(s, a - 1) || s.charCodeAt(a - 1) === 0x2c)) a--;
    out += s.slice(from, a);
    from = i = e;
  }
  return out + s.slice(from);
}

// /<div class="services-grid">[\s\S]*?Klippning & Färg[\s\S]*?<\/div>\s*<\/div>(?=\s*<\/section>)/
export function servicesGridSpan(h) {
  const open = '<div class="services-grid">', mid = 'Klippning & Färg';
  const i = h.indexOf(open);
  if (i < 0) return null;
  const b = h.indexOf(mid, i + open.length);       // a later start sees only later 'Klippning & Färg's: the first start decides
  if (b < 0) return null;
  const n = h.length;
  for (let c = h.indexOf('</div>', b + mid.length); c >= 0; c = h.indexOf('</div>', c + 6)) {
    let d = c + 6;
    while (d < n && isSpace(h, d)) d++;
    if (!h.startsWith('</div>', d)) continue;
    let k = d + 6;
    while (k < n && isSpace(h, k)) k++;
    if (h.startsWith('</section>', k)) return [i, d + 6];
  }
  return null;
}

// s.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, ' ')   (analyzeHtml: the text of a page)
export function stripTags(h, lo = asciiLower(h)) {
  const script = forward(lo, '</script>'), style = forward(lo, '</style>'), gt = forward(h, '>');
  let out = '', last = 0, i = h.indexOf('<');
  while (i >= 0) {
    let e = -1;
    if (lo.startsWith('<script', i)) { const q = script(i + 7); if (q >= 0) e = q + 9; }
    if (e < 0 && lo.startsWith('<style', i)) { const q = style(i + 6); if (q >= 0) e = q + 8; }
    if (e < 0) { const q = gt(i + 1); if (q > i + 1) e = q + 1; }   // [^>]+ needs one char before the '>'
    if (e < 0) { i = h.indexOf('<', i + 1); continue; }
    out += h.slice(last, i) + ' ';
    last = e;
    i = h.indexOf('<', e);
  }
  return out + h.slice(last);
}

// [...h.matchAll(/(?:©|&copy;|&#169;|copyright)\s*(?:&nbsp;|\s)*(\d{4})(?:\s*[-–]\s*(\d{4}))?/gi)].map(m => [m[1], m[2]])
// The gap after the sign is any mix of spaces and &nbsp;; a digit can only follow its whole length, so it is read once.
export function copyrightYears(h, lo = asciiLower(h)) {
  const n = h.length, out = [];
  const four = i => isDigit(h, i) && isDigit(h, i + 1) && isDigit(h, i + 2) && isDigit(h, i + 3);
  const spaces = i => { while (i < n && isSpace(h, i)) i++; return i; };
  let i = 0;
  while (i < n) {
    const c = lo.charCodeAt(i);
    let a = -1;
    if (c === 0xa9) a = i + 1;
    else if (c === 0x26 && (lo.startsWith('&copy;', i) || lo.startsWith('&#169;', i))) a = i + 6;
    else if (c === 0x63 && lo.startsWith('copyright', i)) a = i + 9;
    if (a < 0) { i++; continue; }
    let g = a;
    for (;;) {
      if (g < n && isSpace(h, g)) g++;
      else if (lo.startsWith('&nbsp;', g)) g += 6;
      else break;
    }
    if (!four(g)) { i++; continue; }               // no start inside the sign or the gap: they hold no ©, & of &copy; or c
    let e = g + 4, y2;
    const j = spaces(e), dash = h.charCodeAt(j);
    if (dash === 0x2d || dash === 0x2013) { const k = spaces(j + 1); if (four(k)) { y2 = h.slice(k, k + 4); e = k + 4; } }
    out.push([h.slice(g, g + 4), y2]);
    i = e;
  }
  return out;
}

// h.match(/<title[^>]*>([^<]{0,200})/i) -> $1, or null
export function titleText(h, lo = asciiLower(h)) {
  const i = lo.indexOf('<title');
  if (i < 0) return null;
  const g = h.indexOf('>', i + 6);                 // no '>' after the first start: none after a later one either
  if (g < 0) return null;
  const lt = h.indexOf('<', g + 1);
  return h.slice(g + 1, Math.min(g + 201, lt < 0 ? h.length : lt));
}

// /<meta[^>]+name=["']?viewport/i.test(h)
export function hasViewportMeta(h, lo = asciiLower(h)) {
  const n = h.length;
  let open = -1;                                   // the earliest '<meta' with no '>' after it yet (it covers every later one)
  for (let i = lo.indexOf('<'); i >= 0 && i < n; i++) {
    const c = lo.charCodeAt(i);
    if (c === 0x3e) open = -1;
    else if (c === 0x3c) { if (open < 0 && lo.startsWith('<meta', i)) open = i; }
    else if (c === 0x6e && open >= 0 && i >= open + 6 && lo.startsWith('name=', i)) {
      const q = h.charCodeAt(i + 5);
      if (lo.startsWith('viewport', i + 5) || ((q === 0x22 || q === 0x27) && lo.startsWith('viewport', i + 6))) return true;
    }
  }
  return false;
}

// The two '.*' parts of leads.js PARKED: /hostinger.*parked|godaddy.*parked/i.test(h) ('.' stops at a line end)
export function hostParked(h, lo = asciiLower(h)) {
  for (const host of ['hostinger', 'godaddy']) {
    const parked = forward(lo, 'parked');
    let end = -2;
    for (let i = lo.indexOf(host); i >= 0; i = lo.indexOf(host, i + 1)) {
      const from = i + host.length, p = parked(from);
      if (p < 0) break;                            // no 'parked' after this one: none after a later one either
      if (end !== -1 && end < from) { end = -1; for (let k = from; k < h.length; k++) if (isLineEnd(h.charCodeAt(k))) { end = k; break; } }
      if (end < 0 || p < end) return true;
    }
  }
  return false;
}

// ── EW-DEMO436-LINEAR (Atlas, 2026-12-25): the salon booking note, flagged SLOW on the release range ──
// /(<section class="booking-section">[^]*?<svg[^>]*><path[^>]*\/><\/svg>\s*<\/a>)/   (tests/redos-demo436.test.mjs)
// Only the first '<section class="booking-section">' can match: a later start sees only later '<svg's. From a '<svg' the
// rest has one way through: [^>]* stops at the first '>', so '<path' must follow it, the first '>' after '<path' must have
// '/' before it, then '</svg>', spaces, '</a>'. The two '>' searches only move forward, so the whole text is read once.
export function bookingNoteSpan(h) {
  const open = '<section class="booking-section">';
  const i = h.indexOf(open);
  if (i < 0) return null;
  const n = h.length, svgGt = forward(h, '>'), pathGt = forward(h, '>');
  let last = -1;
  for (let p = h.indexOf('<svg', i + open.length); p >= 0; p = h.indexOf('<svg', p + 1)) {
    const g = svgGt(p + 4);
    if (g < 0) return null;                        // no '>' after this '<svg': none after a later one either
    if (g === last) continue;                      // same '>' as the '<svg' before: same (failed) rest
    last = g;
    if (!h.startsWith('<path', g + 1)) continue;
    const q = pathGt(g + 6);
    if (q < 0) return null;
    if (h.charCodeAt(q - 1) !== 0x2f || !h.startsWith('</svg>', q + 1)) continue;
    let k = q + 7;
    while (k < n && isSpace(h, k)) k++;
    if (h.startsWith('</a>', k)) return [i, k + 4];
  }
  return null;
}

// ── EW-REDOS-USER-REST (Atlas, 2026-12-25): visitor and outside-service text on the release's live paths ──
// Same rules as above; tests/redos-user-rest.test.mjs runs each old regex as the oracle.

// path.replace(/\/+$/, '')   (recordHit: the visit beacon's path)
export function dropEndSlashes(s) {
  let e = s.length;
  while (e > 0 && s.charCodeAt(e - 1) === 0x2f) e--;
  return s.slice(0, e);
}

// s.replace(/\s*[–-]\s*/g, '–')   (hoursLines: Google's opening hours)
export function joinDashes(s) {
  let out = '', i = 0;
  const n = s.length, dash = j => { const c = s.charCodeAt(j); return c === 0x2d || c === 0x2013; };
  while (i < n) {
    let e = i;
    while (e < n && isSpace(s, e)) e++;
    if (e < n && dash(e)) {
      e++;
      while (e < n && isSpace(s, e)) e++;
      out += '–';
      i = e;
    } else if (e > i) {
      out += s.slice(i, e);                        // a space run with no dash after it: no start inside it matches either
      i = e;
    } else {
      out += s[i];
      i++;
    }
  }
  return out;
}

// /\b(401|403)\b|auth|unauthori[sz]ed|forbidden|credentials|sender.*not.*(allowed|verified)/i.test(s)   (isAuthError)
// 'unauthorised' and 'unauthorized' hold 'auth', so that part never changes the answer. '.' stops at a line end, so the
// last part is: one line holds 'sender', later 'not', later 'allowed' or 'verified'; the first 'sender' and the first
// 'not' after it on that line are the best choice, so each line is read once.
const isWordChar = c => (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f;
export function authErrorText(s, lo = asciiLower(s)) {
  if (lo.includes('auth') || lo.includes('forbidden') || lo.includes('credentials')) return true;
  const n = lo.length;
  for (let i = lo.indexOf('40'); i >= 0; i = lo.indexOf('40', i + 1)) {
    const c = lo.charCodeAt(i + 2);
    if ((c === 0x31 || c === 0x33) && !(i > 0 && isWordChar(lo.charCodeAt(i - 1))) && !isWordChar(lo.charCodeAt(i + 3))) return true;
  }
  const not = forward(lo, 'not'), allowed = forward(lo, 'allowed'), verified = forward(lo, 'verified');
  let end = -1;                                    // the line end after the current 'sender'
  for (let i = lo.indexOf('sender'); i >= 0 && end < n; i = lo.indexOf('sender', end + 1)) {
    if (end < i) { end = i; while (end < n && !isLineEnd(lo.charCodeAt(end))) end++; }
    const j = not(i + 6);
    if (j < 0) return false;                       // no 'not' after this 'sender': none after a later one either
    if (j >= end) continue;                        // not on this line: try the next line's 'sender'
    const a = allowed(j + 3), v = verified(j + 3);
    if ((a >= 0 && a < end) || (v >= 0 && v < end)) return true;
    if (a < 0 && v < 0) return false;
  }
  return false;
}
