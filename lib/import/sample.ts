/**
 * Fictitious sample bank statements, so the import can be tried without a real statement (demo aid).
 * Built from the lines already on file for the account and laid out the way banks commonly
 * export statements: a few title lines, a heading row, a running balance and a total line.
 *
 * - "clean": newest first, Excel; every row is already on file except one new buyer credit
 * - "mistakes": oldest first, CSV, with planted mistakes the check must catch:
 *   a row left out (the next balance does not follow) and a date written month-first.
 */
import { ISODate } from "@/lib/dates";
import { Paise, sum } from "@/lib/money";
import type { RawCell } from "./table";

export interface SampleLine {
  date: ISODate;
  narration: string;
  reference: string | null;
  debit: Paise;
  credit: Paise;
}

export interface SampleInput {
  bankName: string;
  branch: string;
  accountNo: string;
  accountLabel: string; // e.g. "Collection a/c"
  from: ISODate;
  to: ISODate;
  openingBalance: Paise; // balance before `from`
  lines: SampleLine[]; // on file between from and to
  newLine: SampleLine | null; // a line that is not on file yet (clean sample only)
}

export type SampleKind = "clean" | "mistakes";

const dmy = (d: ISODate) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const mdy = (d: ISODate) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;

/** 1234567 paise -> "12345.67" (no grouping: how most bank CSV files write amounts). */
export function rupeeText(p: Paise): string {
  const sign = p < 0 ? "-" : "";
  const a = Math.abs(p);
  return `${sign}${Math.trunc(a / 100)}.${String(a % 100).padStart(2, "0")}`;
}

/** Same day: credits before debits (sweeps run at the end of the day). */
function chronological(lines: SampleLine[]): SampleLine[] {
  return [...lines].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : (b.credit > 0 ? 1 : 0) - (a.credit > 0 ? 1 : 0)));
}

export function sampleStatement(input: SampleInput, kind: SampleKind): RawCell[][] {
  const lines = chronological(kind === "clean" && input.newLine ? [...input.lines, input.newLine] : input.lines);
  let balance = input.openingBalance;
  const withBalance = lines.map((l) => {
    balance += l.credit - l.debit;
    return { ...l, balance };
  });
  const totalDebit = sum(lines.map((l) => l.debit));
  const totalCredit = sum(lines.map((l) => l.credit));
  const digits = input.accountNo.replace(/\D/g, "");

  if (kind === "clean") {
    const amount = (p: Paise): RawCell => (p === 0 ? null : p / 100);
    return [
      [`${input.bankName} - SAMPLE ACCOUNT STATEMENT (FICTITIOUS, FOR TRYING RERA DESK IMPORTS)`],
      [`Branch: ${input.branch}`],
      [`Account No: ${input.accountNo}`],
      [`Account: RERA ${input.accountLabel}`],
      [`Statement period: ${dmy(input.from)} to ${dmy(input.to)}`],
      [],
      ["Txn Date", "Value Date", "Description", "Ref No./Cheque No.", "Debit", "Credit", "Balance"],
      ...[...withBalance].reverse().map((l) => [dmy(l.date), dmy(l.date), l.narration, l.reference, amount(l.debit), amount(l.credit), l.balance / 100]),
      [null, null, "Total", null, totalDebit / 100, totalCredit / 100, null],
    ];
  }

  // Mistakes: leave out one row from the middle (balances still include it), and write one date month-first.
  const left = withBalance.length >= 3 ? Math.floor(withBalance.length / 2) : -1;
  const candidates = withBalance.map((_, i) => i).filter((i) => i !== left && i !== left + 1);
  const swapped = candidates.find((i) => Number(withBalance[i].date.slice(8, 10)) > 12) ?? candidates[0] ?? -1;
  const dateText = (l: (typeof withBalance)[number], i: number) =>
    i !== swapped ? dmy(l.date) : Number(l.date.slice(8, 10)) > 12 ? mdy(l.date) : `31/02/${l.date.slice(0, 4)}`;
  return [
    [`${input.bankName} - SAMPLE STATEMENT WITH DELIBERATE MISTAKES (FICTITIOUS)`],
    [`Account No: XXXXXXXX${digits.slice(-4)}`],
    [`Period: ${dmy(input.from)} to ${dmy(input.to)}`],
    ["Date", "Particulars", "Cheque/Ref No", "Withdrawals", "Deposits", "Balance"],
    ...withBalance
      .map((l, i) => ({ l, i }))
      .filter(({ i }) => i !== left)
      .map(({ l, i }) => [dateText(l, i), l.narration, l.reference, l.debit ? rupeeText(l.debit) : null, l.credit ? rupeeText(l.credit) : null, rupeeText(l.balance)]),
    [null, "Total", null, rupeeText(totalDebit), rupeeText(totalCredit), null],
  ];
}

/**
 * CSV text: fields with a comma, quote or line break are quoted. Text that a spreadsheet
 * would run as a formula (starting with = + @ or -, other than a plain number) gets a
 * leading apostrophe, because narrations on file can come from imported statements.
 */
export function toCsv(rows: RawCell[][]): string {
  const field = (c: RawCell) => {
    let t = c === null ? "" : String(c);
    if (typeof c === "string" && (/^[=+@\t\r]/.test(t) || (t.startsWith("-") && !/^-\d+(\.\d+)?$/.test(t)))) t = `'${t}`;
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return rows.map((r) => r.map(field).join(",")).join("\r\n") + "\r\n";
}
