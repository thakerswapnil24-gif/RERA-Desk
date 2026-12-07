/**
 * Date helpers. All business dates are calendar dates in India (Asia/Kolkata),
 * stored as text "YYYY-MM-DD". Using plain calendar dates (no clock time)
 * means a deadline can never shift by a day because of a server's timezone.
 * Clock timestamps (audit log) are stored in UTC and shown in IST.
 */

export type ISODate = string; // "YYYY-MM-DD"

const MS_PER_DAY = 86_400_000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isISODate(value: string): boolean {
  const m = ISO_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function parts(d: ISODate): [number, number, number] {
  if (!isISODate(d)) throw new Error(`Not a valid date (YYYY-MM-DD): ${d}`);
  return [Number(d.slice(0, 4)), Number(d.slice(5, 7)), Number(d.slice(8, 10))];
}

function dayNumber(d: ISODate): number {
  const [y, m, day] = parts(d);
  return Date.UTC(y, m - 1, day) / MS_PER_DAY;
}

function fromDayNumber(n: number): ISODate {
  return new Date(n * MS_PER_DAY).toISOString().slice(0, 10);
}

export function makeDate(year: number, month: number, day: number): ISODate {
  const d = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (!isISODate(d)) throw new Error(`Invalid date ${d}`);
  return d;
}

/** Today's date in India. Set DEMO_TODAY=YYYY-MM-DD to freeze it for demos. */
export function todayIST(now: Date = new Date()): ISODate {
  const override = process.env.DEMO_TODAY;
  if (override) {
    if (!isISODate(override)) throw new Error(`DEMO_TODAY must be YYYY-MM-DD, got ${override}`);
    return override;
  }
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => Number(p.find((x) => x.type === type)?.value);
  return makeDate(get("year"), get("month"), get("day"));
}

export function addDays(d: ISODate, days: number): ISODate {
  return fromDayNumber(dayNumber(d) + days);
}

/** Whole days from `from` to `to` (positive if `to` is later). */
export function daysBetween(from: ISODate, to: ISODate): number {
  return dayNumber(to) - dayNumber(from);
}

export function lastDayOfMonth(year: number, month: number): ISODate {
  return fromDayNumber(Date.UTC(year, month, 0) / MS_PER_DAY);
}

/** End of the month that is `months` after d's month: (2026-03-31, 6) -> 2026-09-30. */
export function endOfMonthAfter(d: ISODate, months: number): ISODate {
  const [y, m] = parts(d);
  const total = y * 12 + (m - 1) + months;
  return lastDayOfMonth(Math.floor(total / 12), (total % 12) + 1);
}

export function minDate(a: ISODate, b: ISODate): ISODate {
  return a <= b ? a : b;
}

export function maxDate(a: ISODate, b: ISODate): ISODate {
  return a >= b ? a : b;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "07 Dec 2026" */
export function formatDate(d: ISODate | null | undefined): string {
  if (!d) return "-";
  const [y, m, day] = parts(d);
  return `${String(day).padStart(2, "0")} ${MONTHS[m - 1]} ${y}`;
}

/** Timestamp shown in IST: "07 Dec 2026, 14:05 IST" */
export function formatTimestampIST(t: Date): string {
  const s = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(t);
  return `${s} IST`;
}

export function monthName(month: number): string {
  return MONTHS[month - 1];
}
