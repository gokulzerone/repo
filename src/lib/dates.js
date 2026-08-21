// Date helpers. The whole product is organised around the *business date*
// (YYYY-MM-DD) rather than timestamps, because that is how a restaurant
// actually operates - one trading day at a time.

export const DAY_MS = 24 * 60 * 60 * 1000;

export function toDate(value) {
  if (value instanceof Date) return new Date(value.getTime());
  // Accepts both a business date and a full timestamp.
  return new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
}

/** YYYY-MM-DD for a Date (UTC) or pass-through for an already formatted string. */
export function iso(value) {
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

export function addDays(value, days) {
  return iso(new Date(toDate(value).getTime() + days * DAY_MS));
}

export function daysBetween(from, to) {
  return Math.round((toDate(to).getTime() - toDate(from).getTime()) / DAY_MS);
}

/** Inclusive list of business dates. */
export function dateRange(from, to) {
  const out = [];
  for (let d = from; daysBetween(d, to) >= 0; d = addDays(d, 1)) out.push(d);
  return out;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function weekday(value) {
  return WEEKDAYS[toDate(value).getUTCDay()];
}

export function isWeekend(value) {
  const day = toDate(value).getUTCDay();
  return day === 0 || day === 6;
}

/** "21 Aug" / "21 Aug 2026" */
export function prettyDate(value, withYear = false) {
  const d = toDate(value);
  const base = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return withYear ? `${base} ${d.getUTCFullYear()}` : base;
}

/** Same weekday, one week earlier - the comparison restaurants actually trust. */
export function sameDayLastWeek(value) {
  return addDays(value, -7);
}

/** Monday-anchored week start. */
export function weekStart(value) {
  const d = toDate(value);
  const shift = (d.getUTCDay() + 6) % 7;
  return addDays(value, -shift);
}

export function monthStart(value) {
  return `${iso(value).slice(0, 7)}-01`;
}

/** The operating phase of the restaurant's day, used by the daily rhythm view. */
export function operatingPhase(hour) {
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  if (hour < 22) return 'evening';
  return 'closing';
}
