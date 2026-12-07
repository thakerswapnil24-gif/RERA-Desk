/**
 * Indian financial year (April-March) and its quarters.
 *   FY 2026-27 = 1 Apr 2026 to 31 Mar 2027 (fyStartYear = 2026)
 *   Q1 Apr-Jun, Q2 Jul-Sep, Q3 Oct-Dec, Q4 Jan-Mar
 */
import { ISODate, lastDayOfMonth, makeDate, monthName } from "./dates";

export type QuarterNo = 1 | 2 | 3 | 4;
export interface FyQuarter {
  fyStartYear: number;
  q: QuarterNo;
}

export function fyLabel(fyStartYear: number): string {
  return `${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, "0")}`;
}

/** First calendar month (1-12) and its year for a quarter. */
function firstMonth(fq: FyQuarter): { year: number; month: number } {
  const month = [4, 7, 10, 1][fq.q - 1];
  const year = fq.q === 4 ? fq.fyStartYear + 1 : fq.fyStartYear;
  return { year, month };
}

export function quarterRange(fq: FyQuarter): { start: ISODate; end: ISODate } {
  const { year, month } = firstMonth(fq);
  return { start: makeDate(year, month, 1), end: lastDayOfMonth(year, month + 2) };
}

export function quarterOf(d: ISODate): FyQuarter {
  const year = Number(d.slice(0, 4));
  const month = Number(d.slice(5, 7));
  if (month >= 4) {
    return { fyStartYear: year, q: (Math.floor((month - 4) / 3) + 1) as QuarterNo };
  }
  return { fyStartYear: year - 1, q: 4 };
}

export function addQuarters(fq: FyQuarter, n: number): FyQuarter {
  const index = fq.fyStartYear * 4 + (fq.q - 1) + n;
  return { fyStartYear: Math.floor(index / 4), q: ((index % 4) + 1) as QuarterNo };
}

/** "Q3 FY2026-27" */
export function quarterLabel(fq: FyQuarter): string {
  return `Q${fq.q} FY${fyLabel(fq.fyStartYear)}`;
}

/** "Oct-Dec 2026" */
export function quarterMonths(fq: FyQuarter): string {
  const { year, month } = firstMonth(fq);
  return `${monthName(month)}-${monthName(month + 2)} ${year}`;
}

/** Stable key used in URLs: "2026-27-Q3" */
export function quarterKey(fq: FyQuarter): string {
  return `${fyLabel(fq.fyStartYear)}-Q${fq.q}`;
}

export function fyEnd(fyStartYear: number): ISODate {
  return makeDate(fyStartYear + 1, 3, 31);
}

export function fyStartYearOf(d: ISODate): number {
  return quarterOf(d).fyStartYear;
}

export function sameQuarter(a: FyQuarter, b: FyQuarter): boolean {
  return a.fyStartYear === b.fyStartYear && a.q === b.q;
}
