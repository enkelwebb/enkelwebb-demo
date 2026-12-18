// Send calendar for automatic outreach (Oliver's scheduling brief, 2026-12-18).
// Pure functions, no imports, no network: which days may send, how many mails, and at which minutes.
// Dates are Stockholm calendar dates as 'YYYY-MM-DD'; times are Stockholm wall-clock 'HH:MM'.
// Every number lives in DEFAULT_SETTINGS and can be changed from the admin (settings row in D1) without code.

export const DEFAULT_SETTINGS = {
  launchStart: '2026-12-21',
  // Launch plan (brief part 1): [from, to, low, high] inclusive. 0/0 = paused. Limits are ceilings, never targets.
  launch: [
    ['2026-12-21', '2026-12-22', 10, 15],
    ['2026-12-23', '2026-12-27', 0, 0],
    ['2026-12-28', '2026-12-29', 15, 20],
    ['2026-12-30', '2027-01-03', 0, 0],
    ['2027-01-04', '2027-01-05', 20, 25],
    ['2027-01-06', '2027-01-06', 0, 0],
    ['2027-01-07', '2027-01-14', 25, 40],
    ['2027-01-15', '2027-01-17', 25, 25],
    ['2027-01-18', '2027-01-31', 40, 50],
  ],
  followUps: 0,         // reminders after the first mail (0-2). Oliver 2026-12-18: mail each company ONCE, no reminders
  launchLevel: 0,       // 0 = low end of each launch range, 1 = high end (S4 steps it up only when bounces and replies justify it)
  dailyMax: 40,         // after the launch ("February: by performance"): ceiling before season % and weekday priority
  priorityPct: { highest: 100, high: 90, medium: 80, low: 60 },
  // Weekly windows (brief part 2). 1 = Monday ... 5 = Friday; Saturday/Sunday have none.
  weekdays: {
    1: { priority: 'medium', windows: [['09:30', '11:00'], ['13:00', '14:00']] },
    2: { priority: 'highest', windows: [['08:00', '09:30'], ['13:00', '14:30']] },
    3: { priority: 'highest', windows: [['08:00', '09:30'], ['13:00', '14:30']] },
    4: { priority: 'high', windows: [['08:00', '09:30'], ['13:00', '14:00']] },
    5: { priority: 'low', windows: [['08:30', '10:00']] },
  },
  morningPct: 70,       // share of the day's mails in morning windows (start before 12:00)
  // Industry windows (brief part 5, hypotheses): replace the weekday hours for that industry, same days and holidays.
  useIndustryWindows: true,
  industryWindows: {
    salon: ['08:00', '09:00'], barber: ['08:00', '09:00'], beauty: ['08:00', '09:30'],
    trades: ['07:00', '08:00'], plumbing: ['07:00', '08:00'], painting: ['07:00', '08:00'],
    restaurant: ['09:00', '10:30'], cleaning: ['08:00', '09:30'], car: ['07:30', '08:30'],
    consultant: ['09:00', '10:30'], retail: ['08:30', '09:30'],
  },
  closedWeekdays: {},   // known closing days per industry, e.g. { salon: [1] } = salons get no mail on Mondays
  // Seasonal % (brief part 4), fixed dates as MM-DD inclusive. Easter and Midsummer are computed each year below.
  season: [
    ['01-01', '01-03', 0], ['01-04', '01-05', 50], ['01-06', '01-06', 0],
    ['07-01', '07-31', 30], ['08-01', '08-09', 60],
    ['12-16', '12-22', 50], ['12-23', '12-27', 0], ['12-28', '12-29', 40], ['12-30', '12-31', 0],
  ],
  easterPct: 0,         // Maundy Thursday to Easter Monday
  preMidsummerPct: 50,  // the 7 days before the Midsummer Thursday [Atlas's reading of "week before Midsummer"]
  midsummerPct: 0,      // Midsummer Thursday to Sunday
  halfDayEnd: '14:00',  // days "från kl. 14.00" (Trettondagsafton, Valborg, day before Ascension ...): windows end here
  skipDays: [],         // manual: no mail on these dates
  dayLimits: {},        // manual: { 'YYYY-MM-DD': n } replaces the computed limit (holidays and weekends still 0)
  paused: false,        // pause/resume from the dashboard
  emergencyStop: false, // global stop
};

export function settingsWith(over = {}) {
  const s = { ...DEFAULT_SETTINGS, ...over };
  for (const k of ['priorityPct', 'weekdays', 'industryWindows', 'closedWeekdays', 'dayLimits'])
    s[k] = { ...DEFAULT_SETTINGS[k], ...(over[k] || {}) };
  return s;
}

// ---- dates ----
const pad = n => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const parse = date => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fmt = dt => iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
export const addDays = (date, n) => { const d = parse(date); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
export const weekday = date => parse(date).getUTCDay(); // 0 = Sunday ... 6 = Saturday
const toMin = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const toHM = min => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

// Easter Sunday, anonymous Gregorian algorithm (Meeus/Jones/Butcher).
export function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(year, month, day);
}
// First date from `from` (inclusive) that falls on weekday `wd`.
const firstOn = (from, wd) => addDays(from, (wd - weekday(from) + 7) % 7);
export const midsummerEve = year => firstOn(iso(year, 6, 19), 5); // Friday 19-25 June

const cache = new Map();
// All special days of a year: { date: { name, off: true|false, half: true|false } }.
// off = no mail (public holidays, the big eves, Maundy Thursday, bridge days); half = windows end at halfDayEnd.
export function specialDays(year) {
  if (cache.has(year)) return cache.get(year);
  const e = easter(year), mids = midsummerEve(year), saints = firstOn(iso(year, 10, 31), 6);
  const asc = addDays(e, 39), pent = addDays(e, 49);
  const out = {};
  const put = (date, name, off, half = false) => { out[date] ??= { names: [], off: false, half: false }; out[date].names.push(name); out[date].off ||= off; out[date].half ||= half; };
  // Public holidays (helgdagar)
  put(iso(year, 1, 1), 'Nyårsdagen', true); put(iso(year, 1, 6), 'Trettondedag jul', true);
  put(addDays(e, -2), 'Långfredagen', true); put(e, 'Påskdagen', true); put(addDays(e, 1), 'Annandag påsk', true);
  put(iso(year, 5, 1), 'Första maj', true); put(asc, 'Kristi himmelsfärdsdag', true); put(pent, 'Pingstdagen', true);
  put(iso(year, 6, 6), 'Nationaldagen', true); put(addDays(mids, 1), 'Midsommardagen', true);
  put(saints, 'Alla helgons dag', true); put(iso(year, 12, 25), 'Juldagen', true); put(iso(year, 12, 26), 'Annandag jul', true);
  // Eves that are off in practice (brief part 3)
  put(addDays(e, -3), 'Skärtorsdagen', true); put(mids, 'Midsommarafton', true);
  put(iso(year, 12, 24), 'Julafton', true); put(iso(year, 12, 31), 'Nyårsafton', true);
  put(addDays(e, -1), 'Påskafton', true); put(addDays(pent, -1), 'Pingstafton', true);
  // Half days: offices close at 14:00
  put(iso(year, 1, 5), 'Trettondagsafton', false, true); put(iso(year, 4, 30), 'Valborgsmässoafton', false, true);
  put(addDays(asc, -1), 'Dag före Kristi himmelsfärdsdag', false, true); put(addDays(pent, -2), 'Dag före Pingstafton', false, true);
  put(addDays(mids, -1), 'Dag före Midsommarafton', false, true); put(addDays(saints, -1), 'Allahelgonsafton', false, true);
  put(iso(year, 12, 23), 'Dag före Julafton', false, true); put(iso(year, 12, 30), 'Dag före Nyårsafton', false, true);
  // Bridge days (klämdagar): a weekday squeezed between an off day and a weekend.
  for (const d of Object.keys(out)) {
    if (!out[d].off) continue;
    for (const [mid, far] of [[addDays(d, 1), addDays(d, 2)], [addDays(d, -1), addDays(d, -2)]]) {
      const wd = weekday(mid);
      if (wd >= 1 && wd <= 5 && !out[mid]?.off && (weekday(far) === 0 || weekday(far) === 6) && mid.startsWith(String(year))) put(mid, 'Klämdag', true);
    }
  }
  cache.set(year, out);
  return out;
}

// What a date is: { date, weekday, off: reason or '', half, names }.
export function dayInfo(date) {
  const wd = weekday(date), sp = specialDays(+date.slice(0, 4))[date];
  const off = wd === 0 || wd === 6 ? 'helg' : sp?.off ? sp.names.join(', ') : '';
  return { date, weekday: wd, off, half: !!sp?.half && !off, names: sp?.names || [] };
}

// Seasonal percentage (brief part 4). Holidays and weekends are handled by dayInfo and always win.
export function seasonPct(date, settings = DEFAULT_SETTINGS) {
  const s = settingsWith(settings), y = +date.slice(0, 4), md = date.slice(5);
  const e = easter(y);
  if (date >= addDays(e, -3) && date <= addDays(e, 1)) return s.easterPct;
  const thu = addDays(midsummerEve(y), -1);
  if (date >= thu && date <= addDays(thu, 3)) return s.midsummerPct;
  if (date >= addDays(thu, -7) && date < thu) return s.preMidsummerPct;
  for (const [from, to, pct] of s.season) if (md >= from && md <= to) return pct;
  return 100;
}

const launchRow = (date, s) => s.launch.find(([from, to]) => date >= from && date <= to);
const launchEnd = s => s.launch.reduce((m, r) => (r[1] > m ? r[1] : m), '');

// The day's ceiling before the weekday priority: launch table during the launch, dailyMax x season % after it.
// Returns { ceiling, why }.
export function dayCeiling(date, settings = DEFAULT_SETTINGS) {
  const s = settingsWith(settings), info = dayInfo(date);
  if (s.emergencyStop) return { ceiling: 0, why: 'nödstopp' };
  if (s.paused) return { ceiling: 0, why: 'pausat' };
  if (info.off) return { ceiling: 0, why: info.off };
  if (s.skipDays.includes(date)) return { ceiling: 0, why: 'hoppas över (manuellt)' };
  if (date < s.launchStart) return { ceiling: 0, why: 'före start' };
  const row = launchRow(date, s);
  if (row) {
    const [, , lo, hi] = row, lvl = Math.min(1, Math.max(0, Number(s.launchLevel) || 0));
    return { ceiling: Math.round(lo + lvl * (hi - lo)), floor: lo, why: hi ? `lansering ${lo}-${hi}` : 'lansering: paus' };
  }
  if (date <= launchEnd(s)) return { ceiling: 0, why: 'lansering: inget planerat' };
  const pct = seasonPct(date, s);
  return { ceiling: Math.floor(s.dailyMax * pct / 100), why: `säsong ${pct} %` };
}

// How many mails (first mails and follow-ups together) may go out on this date.
export function dayLimit(date, settings = DEFAULT_SETTINGS) {
  const s = settingsWith(settings), { ceiling, floor = 0 } = dayCeiling(date, s);
  if (!ceiling && !(date in s.dayLimits)) return 0;
  const info = dayInfo(date);
  if (info.off || s.paused || s.emergencyStop || s.skipDays.includes(date)) return 0;
  if (date in s.dayLimits) return Math.max(0, Math.floor(Number(s.dayLimits[date]) || 0));
  const prio = s.weekdays[info.weekday]?.priority;
  // Weekday priority scales the ceiling, but during the launch never below the range's low end.
  return Math.max(Math.min(floor, ceiling), Math.floor(ceiling * (s.priorityPct[prio] ?? 100) / 100));
}

// A day that counts for follow-up spacing ("eligible business days"): mail could go out at all.
export const isSendDay = (date, settings = DEFAULT_SETTINGS) => dayCeiling(date, settings).ceiling > 0 || (!dayInfo(date).off && date in settingsWith(settings).dayLimits);
export function addSendDays(date, n, settings = DEFAULT_SETTINGS) {
  let d = date;
  for (let i = 0; i < n;) { d = addDays(d, 1); if (isSendDay(d, settings)) i++; if (d > addDays(date, 800)) return null; }
  return d;
}
export function nextSendDay(date, settings = DEFAULT_SETTINGS) { return addSendDays(date, 1, settings); }

// The windows a mail of this industry may use on this date: [['HH:MM','HH:MM'], ...] (empty = none).
export function windowsFor(date, industry, settings = DEFAULT_SETTINGS) {
  const s = settingsWith(settings), info = dayInfo(date);
  if (info.off) return [];
  const wd = s.weekdays[info.weekday];
  if (!wd) return [];
  if (industry && (s.closedWeekdays[industry] || []).includes(info.weekday)) return [];
  let wins = s.useIndustryWindows && industry && s.industryWindows[industry] ? [s.industryWindows[industry]] : wd.windows;
  if (info.half) wins = wins.map(([a, b]) => [a, toMin(b) > toMin(s.halfDayEnd) ? s.halfDayEnd : b]).filter(([a, b]) => toMin(a) < toMin(b));
  return wins;
}

// ---- Stockholm time (EU rule: summer time from the last Sunday of March 01:00 UTC to the last Sunday of October 01:00 UTC) ----
const lastSunday = (y, m) => { const d = new Date(Date.UTC(y, m, 0)); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); return d; };
function offsetAt(utcMs) {
  const y = new Date(utcMs).getUTCFullYear();
  const start = lastSunday(y, 3).getTime() + 3600e3, end = lastSunday(y, 10).getTime() + 3600e3;
  return utcMs >= start && utcMs < end ? 2 : 1;
}
// Stockholm wall-clock date + 'HH:MM' -> UTC Date.
export function stockholmToUtc(date, hm) {
  const guess = parse(date).getTime() + toMin(hm) * 60e3;
  let utc = guess - 3600e3;                                   // try winter time
  if (offsetAt(utc) === 2) utc = guess - 2 * 3600e3;          // it is summer time
  return new Date(utc);
}
// UTC Date -> { date, time } in Stockholm.
export function stockholmParts(utc = new Date()) {
  const ms = +utc, local = new Date(ms + offsetAt(ms) * 3600e3);
  return { date: fmt(local), time: `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}` };
}

// Spread n mails evenly over the windows: morning windows (start before 12:00) get morningPct %, the rest the afternoon.
// Returns [{ time: 'HH:MM', at: ISO UTC }], sorted. n is capped at the day's limit.
export function planSlots(date, n, industry = null, settings = DEFAULT_SETTINGS) {
  const s = settingsWith(settings);
  n = Math.min(n, dayLimit(date, s));
  const wins = windowsFor(date, industry, s);
  if (n <= 0 || !wins.length) return [];
  const morn = wins.filter(w => toMin(w[0]) < 720), aft = wins.filter(w => toMin(w[0]) >= 720);
  let nm = morn.length && aft.length ? Math.round(n * s.morningPct / 100) : morn.length ? n : 0;
  const out = [...spread(morn, nm), ...spread(aft, n - nm)];
  return out.sort((a, b) => a - b).map(m => ({ time: toHM(m), at: stockholmToUtc(date, toHM(m)).toISOString() }));
}
// k minutes evenly over a group of windows (by total length), each at the middle of its share.
function spread(wins, k) {
  if (k <= 0 || !wins.length) return [];
  const parts = wins.map(([a, b]) => [toMin(a), toMin(b)]), total = parts.reduce((t, [a, b]) => t + b - a, 0);
  const out = [];
  for (let i = 0; i < k; i++) {
    let x = (i + 0.5) * total / k;
    for (const [a, b] of parts) { if (x < b - a) { out.push(a + Math.floor(x)); break; } x -= b - a; }
  }
  return out;
}

// The day's plan for a queue: items = [{ id, industry }] in priority order (follow-ups first if wanted).
// Sends at most dayLimit; each industry keeps its own window; the rest carry forward to the next send day.
// Returns { date, limit, slots: [{ id, industry, time, at }], carried: [ids] }.
export function planDay(date, items, settings = DEFAULT_SETTINGS) {
  const s = settingsWith(settings), limit = dayLimit(date, s);
  const take = [], carried = [];
  for (const it of items) {
    if (take.length < limit && windowsFor(date, it.industry, s).length) take.push(it); else carried.push(it.id);
  }
  const groups = new Map();
  for (const it of take) { const k = s.useIndustryWindows && s.industryWindows[it.industry] ? it.industry : ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
  const slots = [];
  for (const [k, list] of groups) {
    const times = planSlotsUncapped(date, list.length, k || null, s);
    list.forEach((it, i) => slots.push({ id: it.id, industry: it.industry ?? null, ...times[i] }));
  }
  slots.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return { date, limit, slots, carried };
}
// planDay already capped the total; spread each group without capping it again.
function planSlotsUncapped(date, n, industry, s) {
  return planSlots(date, n, industry, { ...s, dayLimits: { ...s.dayLimits, [date]: n } });
}

// Next 30 days for the dashboard: [{ date, limit, why, windows }].
export function calendar(from, days = 30, settings = DEFAULT_SETTINGS) {
  const s = settingsWith(settings), out = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i), c = dayCeiling(d, s), info = dayInfo(d);
    out.push({ date: d, limit: dayLimit(d, s), why: s.dayLimits[d] != null && !info.off ? 'manuellt' : c.why, names: info.names, half: info.half, windows: windowsFor(d, null, s) });
  }
  return out;
}

// ---- settings the admin may change (S3 part 2) ----
// Only these keys, each checked; anything else is refused with a Swedish reason. `current` = the stored override
// object, so nested maps (dayLimits, refill) are merged and a null value removes an entry.
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = d => typeof d === 'string' && DATE_RE.test(d) && fmt(parse(d)) === d;
export function cleanSettingsPatch(body, current = {}) {
  const out = {}, errors = [];
  const num = (k, lo, hi, label, int = true) => {
    if (!(k in body)) return;
    const v = Number(body[k]);
    if (body[k] === '' || body[k] == null || !Number.isFinite(v) || (int && !Number.isInteger(v)) || v < lo || v > hi) errors.push(`${label} ska vara ${int ? 'ett heltal' : 'ett tal'} mellan ${lo} och ${hi}.`);
    else out[k] = v;
  };
  num('launchLevel', 0, 1, 'Nivån i lanseringen', false);
  num('dailyMax', 0, 100, 'Högst per dag efter lanseringen');
  num('morningPct', 0, 100, 'Andelen på morgonen');
  num('price', 0, 100000, 'Priset');
  if ('useIndustryWindows' in body) {
    if (typeof body.useIndustryWindows !== 'boolean') errors.push('Branschtider ska vara på eller av.'); else out.useIndustryWindows = body.useIndustryWindows;
  }
  if ('skipDays' in body) {
    const list = Array.isArray(body.skipDays) ? body.skipDays : null;
    if (!list || list.length > 100 || !list.every(isDate)) errors.push('Lediga dagar ska vara datum (ÅÅÅÅ-MM-DD), högst 100.');
    else out.skipDays = [...new Set(list)].sort();
  }
  if ('dayLimits' in body) {
    const m = body.dayLimits && typeof body.dayLimits === 'object' && !Array.isArray(body.dayLimits) ? body.dayLimits : null;
    const merged = { ...(current.dayLimits || {}) };
    let bad = !m;
    for (const [d, v] of Object.entries(m || {})) {
      if (!isDate(d)) { bad = true; break; }
      if (v === null) { delete merged[d]; continue; }
      if (!Number.isInteger(v) || v < 0 || v > 100) { bad = true; break; }
      merged[d] = v;
    }
    if (bad || Object.keys(merged).length > 100) errors.push('En egen gräns ska vara ett datum och ett heltal mellan 0 och 100 (högst 100 dagar).');
    else out.dayLimits = merged;
  }
  if ('refill' in body) {
    const r = body.refill && typeof body.refill === 'object' && !Array.isArray(body.refill) ? body.refill : null;
    const merged = { ...(current.refill || {}) };
    const lim = { factor: [1, 10], minTarget: [0, 500], maxPagesPerNight: [0, 100] };
    let bad = !r;
    for (const [k, v] of Object.entries(r || {})) {
      if (k === 'on' && typeof v === 'boolean') merged.on = v;
      else if (lim[k] && Number.isInteger(v) && v >= lim[k][0] && v <= lim[k][1]) merged[k] = v;
      else { bad = true; break; }
    }
    if (bad) errors.push('Påfyllningen: på/av, faktor 1-10, lägsta mål 0-500, SCB-sidor per natt 0-100.');
    else out.refill = merged;
  }
  const known = ['launchLevel', 'dailyMax', 'morningPct', 'price', 'useIndustryWindows', 'skipDays', 'dayLimits', 'refill'];
  const unknown = Object.keys(body || {}).filter(k => !known.includes(k));
  if (unknown.length) errors.push('Kan inte ändras här: ' + unknown.join(', ') + '.');
  return errors.length ? { ok: false, errors } : { ok: true, patch: out };
}
