// Times as people read them: plant time (IST), never raw UTC or ISO text (owner, 15 Nov 2026). The record keeps the
// exact instant; only what is shown is turned into plant time: worked lines, values read through a link, messages.
export const PLANT_TZ = 'Asia/Kolkata';
// "2026-11-15T18:23:50Z", "2026-11-15T18:23:50.123+05:30", "2026-11-15 17:38:16.254+00" (PostgreSQL text).
const STAMP = /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}(?::?\d{2})?)(?![\d:])/g;

// The browser's and Node's date words write September "Sept" (en-GB, en-IN); every date here says "Sep".
export const sep = (s: string) => s.replace(/\bSept\b/g, 'Sep');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * One instant in plant time, the one format of every screen, PDF and message (all products, 30 Nov 2026):
 * "30 Nov 2026, 14:05 IST": always the year, 24-hour clock, to the minute, never seconds. Built from the parts with
 * the month words above, so September is "Sep". `full` and `now` are kept for older callers; the year is always shown.
 */
export function plantClock(t: string | Date, _full = false, _now: Date = new Date()): string {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return String(t);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: PLANT_TZ, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${Number(p.day)} ${MONTHS[Number(p.month) - 1]} ${p.year}, ${p.hour === '24' ? '00' : p.hour}:${p.minute} IST`;
}

// A calendar date on its own ("2029-10-31": a lot's expiry, a date of manufacture), not inside a code or a time stamp.
const DATE = /(?<![\w-])(\d{4})-(\d{2})-(\d{2})(?![\w-]|[T ]\d{2}:)/g;
/**
 * A calendar date as people read it: "31 Oct 2029" (the date itself, no time zone). An instant (a time stamp or a Date)
 * gives its plant day ("2026-11-30T18:30:00Z" → "1 Dec 2026"); anything else unchanged.
 */
export function plantDate(date: string | Date): string {
  if (date instanceof Date || new RegExp(`^${STAMP.source}$`).test(date)) {
    const d = date instanceof Date ? date : new Date(date.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
    return Number.isNaN(d.getTime()) ? String(date) : plantClock(d).replace(/, \d\d:\d\d IST$/, '');
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month && Number(m[3]) >= 1 && Number(m[3]) <= 31 ? `${Number(m[3])} ${month} ${m[1]}` : date;
}

/**
 * Every time stamp in a text in plant time, as plantClock writes it (`full`: with the year, for the printed record), and
 * every date as "31 Oct 2029". The record keeps the exact instant.
 */
export const plantText = (text: string, full = false) => text.replace(STAMP, (m) => {
  const d = new Date(m.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
  return Number.isNaN(d.getTime()) ? m : plantClock(d, full);
}).replace(DATE, (m) => plantDate(m));

/** A text kept with a record (a batch's source line) with its database time stamps written as plant time with the year:
 *  "completed 2026-11-20 22:42:50.531719+00" → "completed 21 Nov 2026, 04:12 IST". The record keeps its text. */
export const plantTimesIn = (text: string) =>
  text.replace(/\b(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d(?:\.\d+)?)(Z|[+-]\d\d(?::?\d\d)?)\b/g, (_m, d: string, t: string, z: string) => {
    const iso = `${d}T${t}${z === 'Z' ? 'Z' : z.length === 3 ? `${z}:00` : z.includes(':') ? z : `${z.slice(0, 3)}:${z.slice(3)}`}`;
    const x = new Date(iso);
    return Number.isNaN(x.getTime()) ? _m : plantClock(x, true);
  });

/** A source line without an empty "completed" (a batch not finished yet; samples registered before that was left out). */
export const plainSource = (shown: string) => shown.replace(/, completed [—-](?=,|;|$)/g, '');
