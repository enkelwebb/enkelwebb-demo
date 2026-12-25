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
