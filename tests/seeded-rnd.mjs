// Shared seeded generator for the fuzz tests (EW-COLDREV-LOWS, 2026-12-25, cold review LOW 3). Not a test file itself.
// An LCG with Math.imul (a plain * loses low bits past 2^53) on a 31-bit state, read from its high bits (the low bits of an
// LCG repeat with a short period; S-TEST-RNG-LOWBITS). One draw gives 15 bits (0..32767), so for n over 32768 the old
// one-liner `(seed >>> 16) % n` could never return the top values. Now: n up to 32768 uses one draw exactly as before
// (every existing test sees the same inputs), larger n combines two draws (30 bits), and n over 2^30 is refused.
export function seededRnd(seed) {
  let s = seed;
  const draw = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s >>> 16; };
  return n => {
    if (!Number.isInteger(n) || n < 1 || n > 0x40000000) throw new RangeError('seededRnd: n must be an integer from 1 to 2^30, got ' + n);
    return n <= 0x8000 ? draw() % n : (draw() * 0x8000 + draw()) % n;
  };
}
