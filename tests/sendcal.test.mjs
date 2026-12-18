// Send calendar (src/sendcal.js): every rule in Oliver's scheduling brief (2026-12-18) as a case,
// DST days, and 2026-2045 Swedish holidays against Python's maintained `holidays` library (fixture made once).
// Run: node tests/sendcal.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../src/sendcal.js';

let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }; const ok = (v, m) => { assert.ok(v, m); n++; };
const fx = JSON.parse(readFileSync(new URL('./fixtures/se-holidays-2026-2045.json', import.meta.url), 'utf8')).days;
const isWeekend = d => [0, 6].includes(C.weekday(d));
const toMin = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const inside = (t, wins) => wins.some(([a, b]) => toMin(t) >= toMin(a) && toMin(t) < toMin(b));

// ---- Part 3: holidays, 2026-2045 vs python holidays (SE) ----
for (let y = 2026; y <= 2045; y++) {
  const e = Object.entries(fx).find(([d, l]) => d.startsWith(y) && l.some(x => x.name === 'Påskdagen'))[0];
  eq(C.easter(y), e, `Easter ${y}`);
  const me = Object.entries(fx).find(([d, l]) => d.startsWith(y) && l.some(x => x.name === 'Midsommarafton'))[0];
  eq(C.midsummerEve(y), me, `Midsummer Eve ${y}`);
}
for (const [d, list] of Object.entries(fx)) {
  const info = C.dayInfo(d), names = list.map(x => x.name), cats = list.map(x => x.cat);
  if (cats.includes('public') || cats.includes('de_facto')) ok(info.off, `${d} ${names} must be off`);
  if (names.some(x => /^Skärtorsdagen|^Klämdag|^Påskafton|^Pingstafton/.test(x))) ok(info.off, `${d} ${names} must be off (brief: Maundy Thursday, bridge days)`);
  if (names.some(x => /från kl\. 14\.00/.test(x)) && !names.some(x => /^Skärtorsdagen/.test(x)) && !isWeekend(d)) ok((info.half && !info.off) || info.off.includes('Klämdag'), `${d} ${names} is a half day (or a whole bridge day)`);
}
// Our off weekdays are all in the fixture, except bridge days that follow the rule (weekday between an off day and a weekend).
for (let y = 2026; y <= 2045; y++) for (const [d, sp] of Object.entries(C.specialDays(y))) {
  if (!sp.off || isWeekend(d)) continue;
  if (fx[d]) { ok(true); continue; }
  eq(sp.names, ['Klämdag'], `${d} off but not in the fixture: ${sp.names}`);
  const nb = [[C.addDays(d, -1), C.addDays(d, 1)], [C.addDays(d, 1), C.addDays(d, -1)]];
  ok(nb.some(([a, b]) => C.dayInfo(a).off && !['helg'].includes(C.dayInfo(a).off) && isWeekend(b)), `${d} bridge rule`);
}
eq(C.dayInfo('2028-01-07').off, 'Klämdag', 'Fri after Thu 6 Jan 2028');
eq(C.dayInfo('2026-01-02').off, 'Klämdag', 'Fri after Thu 1 Jan 2026');
ok(C.dayInfo('2029-04-30').off.includes('Klämdag'), 'Mon before Tue 1 May 2029');
eq(C.dayInfo('2026-05-15').off, 'Klämdag', 'Fri after Ascension 2026');
for (const d of ['2026-12-24', '2026-12-31', '2027-06-25', '2027-03-25', '2027-12-24']) eq(C.dayLimit(d, { launchStart: '2026-01-01', launch: [] }), 0, `${d} eve/Maundy Thu: 0`);

// ---- Part 1: launch plan ----
const launch = {
  '2026-12-18': 0, '2026-12-21': 10, '2026-12-22': 10, '2026-12-23': 0, '2026-12-24': 0, '2026-12-28': 15, '2026-12-29': 15,
  '2026-12-30': 0, '2027-01-04': 20, '2027-01-05': 20, '2027-01-06': 0, '2027-01-07': 25, '2027-01-14': 25, '2027-01-15': 25,
  '2027-01-18': 40, '2027-01-29': 40,
};
for (const [d, v] of Object.entries(launch)) eq(C.dayLimit(d), v, `launch ${d}`);
// Launch level 1 = top of the range, priority scales it but never below the low end
eq(C.dayLimit('2026-12-22', { launchLevel: 1 }), 15, 'Tue 22 Dec high end');
eq(C.dayLimit('2026-12-21', { launchLevel: 1 }), 12, 'Mon 21 Dec: 15 x medium 80 %');
eq(C.dayLimit('2027-01-15', { launchLevel: 1 }), 25, '15 Jan max 25');
for (let d = '2026-12-21'; d <= '2027-01-31'; d = C.addDays(d, 1)) {
  const row = C.DEFAULT_SETTINGS.launch.find(([a, b]) => d >= a && d <= b);
  for (const lvl of [0, 0.5, 1]) ok(C.dayLimit(d, { launchLevel: lvl }) <= row[3], `${d} never above the launch ceiling`);
}
// Launch replaces the seasonal % (28-29 Dec is 40 % in the season table, but launch says 15-20)
eq(C.seasonPct('2026-12-28'), 40); eq(C.dayLimit('2026-12-28'), 15, 'launch wins over season');

// ---- Part 4: seasonal % (after the launch) ----
for (const [d, p] of [['2027-01-02', 0], ['2028-01-04', 50], ['2028-01-06', 0], ['2028-01-10', 100], ['2027-07-14', 30], ['2027-08-04', 60],
  ['2027-08-10', 100], ['2027-12-08', 100], ['2027-12-17', 50], ['2027-12-24', 0], ['2027-12-28', 40], ['2027-12-30', 0],
  ['2027-03-25', 0], ['2027-03-29', 0], ['2027-06-24', 0], ['2027-06-27', 0], ['2027-06-17', 50], ['2027-06-23', 50], ['2027-06-16', 100]]) eq(C.seasonPct(d), p, `season ${d}`);
// dailyMax 40 x season x priority
for (const [d, v] of [['2027-02-02', 40], ['2027-02-01', 32], ['2027-02-04', 36], ['2027-02-05', 24], ['2027-02-06', 0],
  ['2027-07-05', 9], ['2027-08-04', 24], ['2027-12-17', 12], ['2027-12-28', 16], ['2027-06-23', 20], ['2027-06-24', 0]]) eq(C.dayLimit(d), v, `limit ${d}`);
// Holidays/weekends win over everything, also a manual day limit
eq(C.dayLimit('2027-05-06', { dayLimits: { '2027-05-06': 30 } }), 0, 'Ascension beats a manual limit');
eq(C.dayLimit('2027-02-06', { dayLimits: { '2027-02-06': 30 } }), 0, 'Saturday beats a manual limit');

// ---- Part 10 manual overrides, part 9 stops ----
eq(C.dayLimit('2027-02-02', { dayLimits: { '2027-02-02': 7 } }), 7, 'manual day limit');
eq(C.dayLimit('2027-02-02', { skipDays: ['2027-02-02'] }), 0, 'skip day');
eq(C.dayLimit('2027-02-02', { skipDays: ['2027-02-02'], dayLimits: { '2027-02-02': 7 } }), 0, 'skip beats manual limit');
eq(C.dayLimit('2027-02-02', { paused: true }), 0, 'paused');
eq(C.dayLimit('2027-02-02', { emergencyStop: true }), 0, 'emergency stop');
eq(C.planSlots('2027-02-02', 10, null, { emergencyStop: true }), [], 'no slots on stop');

// ---- Part 2: weekly windows, 70/30, even spread, never outside ----
for (let d = '2027-02-01'; d <= '2027-02-07'; d = C.addDays(d, 1)) {
  const wd = C.weekday(d), wins = C.windowsFor(d, null);
  if (wd === 0 || wd === 6) { eq(wins, [], `${d} weekend has no windows`); eq(C.planSlots(d, 5), [], `${d} no slots`); continue; }
  eq(wins, C.DEFAULT_SETTINGS.weekdays[wd].windows, `${d} windows`);
  const lim = C.dayLimit(d), slots = C.planSlots(d, 999);
  eq(slots.length, lim, `${d} capped at the limit`);
  ok(slots.every(s => inside(s.time, wins)), `${d} inside windows`);
  const morn = slots.filter(s => toMin(s.time) < 720).length;
  if (wd === 5) eq(morn, lim, 'Friday: no afternoon');
  else eq(morn, Math.round(lim * 0.7), `${d} 70 % morning`);
  for (const half of [slots.filter(s => toMin(s.time) < 720), slots.filter(s => toMin(s.time) >= 720)]) {
    const gaps = half.slice(1).map((s, i) => toMin(s.time) - toMin(half[i].time));
    if (gaps.length) ok(Math.max(...gaps) - Math.min(...gaps) <= 1, `${d} even spread ${gaps}`);
  }
  ok(slots.every((s, i) => !i || s.at >= slots[i - 1].at), `${d} sorted`);
}
eq(C.planSlots('2027-02-02', 0), [], 'zero mails');
eq(C.planSlots('2027-02-02', 1).map(s => s.time), ['08:45'], 'one mail mid-morning');
// Half days: windows end 14:00 (day before Ascension is a Wednesday, 13:00-14:30 -> 13:00-14:00)
eq(C.windowsFor('2027-05-05', null), [['08:00', '09:30'], ['13:00', '14:00']], 'half day trims the afternoon');
ok(C.planSlots('2027-05-05', 99).every(s => toMin(s.time) < 840), 'half day: nothing at or after 14:00');

// ---- Part 5: industry windows ----
eq(C.windowsFor('2027-02-01', 'salon'), [['08:00', '09:00']], 'hair overrides Monday hours');
eq(C.windowsFor('2027-02-01', 'trades'), [['07:00', '08:00']], 'electricians 07-08');
eq(C.windowsFor('2027-02-06', 'salon'), [], 'industry window never on a weekend');
eq(C.windowsFor('2027-05-06', 'plumbing'), [], 'industry window never on a holiday');
eq(C.windowsFor('2027-02-01', 'salon', { useIndustryWindows: false }), C.DEFAULT_SETTINGS.weekdays[1].windows, 'industry windows can be turned off');
eq(C.windowsFor('2027-02-01', 'salon', { closedWeekdays: { salon: [1] } }), [], 'known closing day');

// ---- planDay: carry-forward capped at the day's limit, industries in their own windows ----
const items = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, industry: ['salon', 'trades', 'beauty', null][i % 4] }));
const p1 = C.planDay('2026-12-22', items);
eq(p1.limit, 10); eq(p1.slots.length, 10); eq(p1.carried.length, 20, 'rest carried');
eq(p1.slots.map(s => s.id).sort((a, b) => a - b), items.slice(0, 10).map(i => i.id), 'priority order kept');
for (const s of p1.slots) ok(inside(s.time, C.windowsFor('2026-12-22', s.industry)), `slot ${s.id} ${s.industry} ${s.time}`);
const next = C.nextSendDay('2026-12-22'); eq(next, '2026-12-28', 'next send day skips the Christmas pause');
const p2 = C.planDay(next, items.filter(i => p1.carried.includes(i.id)));
eq(p2.slots.length, 15, 'carried mails never exceed the next day limit'); eq(p2.carried.length, 5);
const closed = C.planDay('2027-02-01', [{ id: 1, industry: 'salon' }, { id: 2, industry: 'trades' }], { closedWeekdays: { salon: [1] } });
eq(closed.slots.map(s => s.id), [2]); eq(closed.carried, [1], 'closed industry carried');
eq(C.planDay('2026-12-24', items).slots, [], 'nothing on Christmas Eve');

// ---- Part 6: follow-up spacing in eligible business days ----
eq(C.addSendDays('2026-12-21', 5), '2027-01-05', 'FU1: 22, 28, 29 Dec, 4, 5 Jan');
eq(C.addSendDays('2027-01-05', 10), '2027-01-20', 'FU2: 10 eligible days after FU1');
eq(C.addSendDays('2027-03-22', 5), '2027-04-01', 'Easter Thu-Mon skipped: 23, 24, 30, 31 Mar, 1 Apr');
ok(!C.isSendDay('2027-03-25') && !C.isSendDay('2027-03-29') && C.isSendDay('2027-03-30'), 'Easter week');

// ---- Stockholm time and DST ----
eq(C.stockholmToUtc('2027-03-26', '08:00').toISOString(), '2027-03-26T07:00:00.000Z', 'winter');
eq(C.stockholmToUtc('2027-03-29', '08:00').toISOString(), '2027-03-29T06:00:00.000Z', 'summer from 28 Mar 2027');
eq(C.stockholmToUtc('2027-10-29', '08:00').toISOString(), '2027-10-29T06:00:00.000Z', 'still summer 29 Oct');
eq(C.stockholmToUtc('2027-11-01', '08:00').toISOString(), '2027-11-01T07:00:00.000Z', 'winter from 31 Oct 2027');
eq(C.stockholmToUtc('2027-03-28', '09:00').toISOString(), '2027-03-28T07:00:00.000Z', 'DST day itself, after the switch');
eq(C.stockholmToUtc('2027-10-31', '09:00').toISOString(), '2027-10-31T08:00:00.000Z', 'DST end day, after the switch');
const intl = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
for (let d = '2026-01-01'; d <= '2045-12-31'; d = C.addDays(d, 7)) for (const t of ['07:00', '08:30', '14:29']) {
  const u = C.stockholmToUtc(d, t), p = intl.formatToParts(u), g = k => p.find(x => x.type === k).value;
  eq(`${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}`, `${d} ${t}`, `Intl agrees ${d} ${t}`);
  eq(C.stockholmParts(u), { date: d, time: t }, `round trip ${d} ${t}`);
}
eq(C.stockholmParts(new Date('2026-12-31T23:30:00Z')), { date: '2027-01-01', time: '00:30' }, 'UTC evening is the next Stockholm day');

// ---- dashboard calendar ----
const cal = C.calendar('2026-12-18', 30);
eq(cal.length, 30); eq(cal[3], { date: '2026-12-21', limit: 10, why: 'lansering 10-15', names: [], half: false, windows: C.DEFAULT_SETTINGS.weekdays[1].windows });
eq(cal.find(c => c.date === '2026-12-24').why, 'Julafton');
eq(C.calendar('2027-02-02', 1, { dayLimits: { '2027-02-02': 3 } })[0].why, 'manuellt');

// Settings the admin may change (S3 part 2)
const P = (b, cur) => C.cleanSettingsPatch(b, cur);
eq(P({ dailyMax: 35, launchLevel: 0.5, morningPct: 70, price: 3000, useIndustryWindows: false }).patch, { dailyMax: 35, launchLevel: 0.5, morningPct: 70, price: 3000, useIndustryWindows: false });
for (const bad of [{ dailyMax: 500 }, { dailyMax: -1 }, { dailyMax: 2.5 }, { dailyMax: '' }, { launchLevel: 2 }, { morningPct: 101 }, { useIndustryWindows: 'ja' },
  { skipDays: ['2027-02-30'] }, { skipDays: 'x' }, { dayLimits: { '2027-01-07': 101 } }, { dayLimits: { 'igår': 3 } }, { dayLimits: [] },
  { refill: { factor: 0 } }, { refill: { groups: [] } }, { refill: { on: 'ja' } }, { paused: false }, { emergencyStop: false }, { launch: [] }, { weekdays: {} }])
  eq(P(bad).ok, false, 'refused: ' + JSON.stringify(bad));
ok(/Kan inte ändras här: paused/.test(P({ paused: false }).errors[0]), 'pause only through its own buttons');
eq(P({ skipDays: ['2027-01-08', '2027-01-08', '2027-01-05'] }).patch.skipDays, ['2027-01-05', '2027-01-08'], 'sorted, no doubles');
eq(P({ dayLimits: { '2027-01-07': 12 } }, { dayLimits: { '2027-01-05': 3 } }).patch.dayLimits, { '2027-01-05': 3, '2027-01-07': 12 }, 'merged with stored days');
eq(P({ dayLimits: { '2027-01-05': null } }, { dayLimits: { '2027-01-05': 3 } }).patch.dayLimits, {}, 'null removes a day');
eq(P({ refill: { factor: 4, on: false } }, { refill: { maxPagesPerNight: 10 } }).patch.refill, { maxPagesPerNight: 10, factor: 4, on: false }, 'refill merged');
eq(C.dayLimit('2027-01-08', C.settingsWith(P({ skipDays: ['2027-01-08'] }).patch)), 0, 'a skip day sends nothing');
eq(C.dayLimit('2027-01-07', C.settingsWith(P({ dayLimits: { '2027-01-07': 12 } }).patch)), 12, 'own limit used');

console.log(`sendcal: ${n} checks ok`);
