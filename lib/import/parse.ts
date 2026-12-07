/**
 * Turns cells into amounts (integer paise) and dates (YYYY-MM-DD), with a
 * plain-English reason when a cell cannot be read. No floating-point maths on
 * text amounts: "1,23,456.78" is converted digit by digit.
 */
import { ISODate, addDays, makeDate } from "@/lib/dates";
import type { Paise } from "@/lib/money";
import type { RawCell } from "./table";

export function cellText(c: RawCell): string {
  return c === null ? "" : String(c);
}

// ---------- amounts ----------

export type AmountResult =
  | { kind: "empty" }
  | { kind: "ok"; paise: Paise; negative: boolean; marker: "DR" | "CR" | null }
  | { kind: "error"; message: string };

/**
 * Accepts 123456.78, "1,23,456.78", "₹ 1,234", "Rs. 1,234.50", "1,234.00 Cr", "Dr 500",
 * "(1,234.00)", "-1234", "1234-". Blank, "-" and dashes mean empty.
 */
export function parseAmount(cell: RawCell): AmountResult {
  if (cell === null) return { kind: "empty" };
  if (typeof cell === "number") {
    if (!Number.isFinite(cell)) return { kind: "error", message: "is not a number" };
    const abs = Math.abs(cell);
    const paise = Math.round(abs * 100);
    if (Math.abs(abs * 100 - paise) > 1e-6) return { kind: "error", message: "has more than 2 decimal places" };
    if (!Number.isSafeInteger(paise)) return { kind: "error", message: "is too large" };
    return { kind: "ok", paise, negative: cell < 0, marker: null };
  }
  let s = cell.trim();
  if (s === "" || /^[-–—]+$/.test(s)) return { kind: "empty" };
  let marker: "DR" | "CR" | null = null;
  const suffix = /\s*\(?\s*(dr|cr)\.?\s*\)?\s*$/i.exec(s);
  if (suffix && suffix.index > 0) {
    marker = suffix[1].toUpperCase() as "DR" | "CR";
    s = s.slice(0, suffix.index).trim();
  } else {
    const prefix = /^(dr|cr)\.?\s+/i.exec(s);
    if (prefix) {
      marker = prefix[1].toUpperCase() as "DR" | "CR";
      s = s.slice(prefix[0].length).trim();
    }
  }
  s = s.replace(/₹|\bINR|\bRs\.?/gi, "").trim();
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.endsWith("-")) {
    negative = !negative;
    s = s.slice(0, -1).trim();
  } else if (s.startsWith("+")) s = s.slice(1).trim();
  s = s.replace(/[,\s]/g, "");
  const m = /^(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[1] === "" && !m[2])) return { kind: "error", message: "is not a number" };
  const frac = m[2] ?? "";
  if (frac.length > 2) return { kind: "error", message: "has more than 2 decimal places" };
  const whole = m[1] === "" ? 0 : Number(m[1]);
  const paise = whole * 100 + Number(frac.padEnd(2, "0") || "0");
  if (!Number.isSafeInteger(paise)) return { kind: "error", message: "is too large" };
  return { kind: "ok", paise, negative, marker };
}

// ---------- dates ----------

export type DateOrder = "DMY" | "MDY" | "YMD";
export const DATE_ORDER_LABEL: Record<DateOrder, string> = {
  DMY: "day/month/year (31/03/2026)",
  MDY: "month/day/year (03/31/2026)",
  YMD: "year-month-day (2026-03-31)",
};

export type DateResult = { kind: "empty" } | { kind: "ok"; date: ISODate } | { kind: "error"; message: string };

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

function build(y: number, m: number, d: number): DateResult {
  if (y < 1990 || y > 2100) return { kind: "error", message: "has a year outside 1990-2100" };
  try {
    return { kind: "ok", date: makeDate(y, m, d) };
  } catch {
    return { kind: "error", message: "is not a real calendar date" };
  }
}

const year = (t: string) => (t.length === 2 ? 2000 + Number(t) : Number(t));

/** Excel day number (1 = 1 Jan 1900; base 30 Dec 1899 is correct for all dates after Feb 1900). */
function fromExcelSerial(n: number): DateResult {
  if (n < 32874 || n > 73051) return { kind: "error", message: "is a number, not a date" };
  return { kind: "ok", date: addDays("1899-12-30", Math.floor(n)) };
}

/** Reads a date cell. `order` settles 04/05/2026 (DMY = 4 May). Any time part is ignored. */
export function parseDate(cell: RawCell, order: DateOrder): DateResult {
  if (cell === null) return { kind: "empty" };
  if (typeof cell === "number") return fromExcelSerial(cell);
  const s = cell.trim();
  if (s === "") return { kind: "empty" };
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return build(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:\s.*)?$/.exec(s);
  if (m) {
    const [a, b, y] = [Number(m[1]), Number(m[2]), year(m[3])];
    return order === "MDY" ? build(y, a, b) : build(y, b, a);
  }
  m = /^(\d{1,2})[-/\s.]+([A-Za-z]{3,9})\.?[-/\s.,]+(\d{2}|\d{4})(?:\s.*)?$/.exec(s);
  if (m) {
    const mo = MONTHS[m[2].toLowerCase()];
    return mo ? build(year(m[3]), mo, Number(m[1])) : { kind: "error", message: "has an unknown month name" };
  }
  m = /^([A-Za-z]{3,9})\.?[-/\s]+(\d{1,2}),?[-/\s]+(\d{4})(?:\s.*)?$/.exec(s);
  if (m) {
    const mo = MONTHS[m[1].toLowerCase()];
    return mo ? build(Number(m[3]), mo, Number(m[2])) : { kind: "error", message: "has an unknown month name" };
  }
  if (/^\d{5}(\.\d+)?$/.test(s)) return fromExcelSerial(Number(s));
  return { kind: "error", message: "is not a recognised date" };
}

/**
 * Works out whether numeric dates are day-first or month-first.
 * certain = false when nothing in the column settles it (then day-first is assumed, as Indian banks use).
 */
export function detectDateOrder(cells: RawCell[]): { order: DateOrder; certain: boolean } {
  let dayFirst = 0;
  let monthFirst = 0;
  let numeric = 0;
  for (const c of cells) {
    if (typeof c !== "string") continue;
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})/.exec(c.trim());
    if (!m) continue;
    numeric++;
    if (Number(m[1]) > 12) dayFirst++;
    if (Number(m[2]) > 12) monthFirst++;
  }
  if (dayFirst > 0 && monthFirst === 0) return { order: "DMY", certain: true };
  if (monthFirst > 0 && dayFirst === 0) return { order: "MDY", certain: true };
  return { order: "DMY", certain: numeric === 0 };
}
