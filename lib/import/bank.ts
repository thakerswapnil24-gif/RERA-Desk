/**
 * Bank statement import check (feeds module 3 reconciliation). Pure: no database.
 *
 * Rules (strict - any ERROR blocks the import):
 * - every transaction row needs a real date (not in the future) and exactly one of debit / credit
 * - rows already on file for this account (same date, amounts, narration, reference) are skipped
 * - new rows dated in a locked quarter (marked submitted on portal) are refused
 * - if a balance column is mapped, each row's balance must follow from the row before
 * - if the lines above the headings show another of the project's accounts (and not the
 *   chosen one), the file was probably uploaded against the wrong account
 * Blank lines, and total / opening / closing balance lines without a date, are ignored.
 */
import { ISODate, formatDate } from "@/lib/dates";
import { Paise, formatINR, sum } from "@/lib/money";
import type { FieldDef, Mapping } from "./mapping";
import { DateOrder, cellText, parseAmount, parseDate } from "./parse";
import type { RawCell, RawTable } from "./table";

export const BANK_FIELDS: FieldDef[] = [
  {
    key: "date",
    label: "Transaction date",
    required: true,
    synonyms: ["txndate", "transactiondate", "trandate", "trndate", "date", "postingdate", "postdate", "valuedate", "valuedt"],
  },
  {
    key: "narration",
    label: "Narration / description",
    required: true,
    synonyms: ["narration", "description", "particulars", "transactiondetails", "transactionremarks", "transactiondescription", "remarks", "details"],
  },
  {
    key: "reference",
    label: "Reference / cheque no.",
    required: false,
    synonyms: ["chqrefno", "refchqno", "chequeno", "chqno", "chequenumber", "refno", "referenceno", "reference", "utrno", "utr", "instrumentno", "transactionid", "tranid"],
  },
  {
    key: "debit",
    label: "Debit (withdrawal)",
    required: false,
    synonyms: ["withdrawalamt", "withdrawalamount", "withdrawals", "withdrawal", "debitamount", "debitamt", "debit", "dr"],
    hint: "or use a single amount column",
  },
  {
    key: "credit",
    label: "Credit (deposit)",
    required: false,
    synonyms: ["depositamt", "depositamount", "deposits", "deposit", "creditamount", "creditamt", "credit", "cr"],
    hint: "or use a single amount column",
  },
  {
    key: "amount",
    label: "Amount (single column)",
    required: false,
    synonyms: ["amount", "transactionamount", "txnamount", "amountinr", "amountrs", "amt"],
    hint: "only if there are no separate debit/credit columns; negative or Dr = debit",
  },
  {
    key: "drcr",
    label: "Dr / Cr indicator",
    required: false,
    synonyms: ["drcr", "crdr", "debitcredit", "dc", "cd", "txntype", "transactiontype"],
    hint: "only with a single amount column",
  },
  {
    key: "balance",
    label: "Balance after transaction",
    required: false,
    synonyms: ["balance", "closingbalance", "runningbalance", "balanceamt", "balanceinr", "availablebalance", "bal"],
    hint: "optional; used to check that no row is missing",
  },
];

export interface ExistingLine {
  date: ISODate;
  debit: Paise;
  credit: Paise;
  narration: string;
  reference: string | null;
}

export interface LockedRange {
  start: ISODate;
  end: ISODate;
  label: string;
}

export interface AccountRef {
  accountNo: string;
  label: string; // e.g. "Retention a/c"
}

export interface BankCheckOptions {
  dateOrder: DateOrder;
  today: ISODate;
  /** lines already on file for this account (not deleted) */
  existing: ExistingLine[];
  /** quarters marked submitted on portal */
  locked: LockedRange[];
  /** the account chosen for this upload and the project's other accounts (checked against the lines above the headings) */
  account?: { chosen: AccountRef; others: AccountRef[] };
}

export interface StatementRow {
  rowNumber: number; // row number in the file, as Excel shows it
  date: ISODate;
  narration: string;
  reference: string | null;
  debit: Paise;
  credit: Paise;
  balance: Paise | null;
}

export interface RowIssue {
  rowNumber: number | null; // null = about the mapping or the file as a whole
  column: string | null;
  value: string;
  message: string;
  level: "ERROR" | "WARNING";
}

export interface BankCheck {
  rows: StatementRow[]; // all transaction rows read, oldest first
  toImport: StatementRow[];
  duplicates: StatementRow[];
  issues: RowIssue[];
  errors: number;
  warnings: number;
  ignoredLines: number;
  newestFirst: boolean;
  period: { from: ISODate; to: ISODate } | null;
  totals: { debit: Paise; credit: Paise };
  canImport: boolean;
}

const SUMMARY_RE = /^(total|grand\s*total|sub\s*total|opening\s*bal|closing\s*bal|balance\s*(b\s*\/?\s*f|c\s*\/?\s*f|brought|carried))/i;

const normText = (s: string) => s.toUpperCase().replace(/\s+/g, " ").trim();
const normRef = (s: string | null) => (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const exactKey = (x: { date: ISODate; debit: Paise; credit: Paise; narration: string; reference: string | null }) =>
  [x.date, x.debit, x.credit, normText(x.narration), normRef(x.reference)].join("|");
const looseKey = (x: { date: ISODate; debit: Paise; credit: Paise }) => [x.date, x.debit, x.credit].join("|");

function indicator(c: RawCell): "DR" | "CR" | null {
  const t = cellText(c).toUpperCase().replace(/[^A-Z]/g, "");
  if (["DR", "D", "DEBIT", "WDL", "WITHDRAWAL"].includes(t)) return "DR";
  if (["CR", "C", "CREDIT", "DEP", "DEPOSIT"].includes(t)) return "CR";
  return null;
}

function reference(c: RawCell): string | null {
  if (c === null) return null;
  const t = typeof c === "number" ? (Number.isInteger(c) ? String(c) : String(c)) : c.trim();
  return t === "" || /^[-0]+$/.test(t) ? null : t;
}

function empty(issues: RowIssue[]): BankCheck {
  return {
    rows: [],
    toImport: [],
    duplicates: [],
    issues,
    errors: issues.filter((i) => i.level === "ERROR").length,
    warnings: issues.filter((i) => i.level === "WARNING").length,
    ignoredLines: 0,
    newestFirst: false,
    period: null,
    totals: { debit: 0, credit: 0 },
    canImport: false,
  };
}

export function checkBankStatement(table: RawTable, headerRow: number, headers: string[], mapping: Mapping, opts: BankCheckOptions): BankCheck {
  const issues: RowIssue[] = [];
  const add = (level: RowIssue["level"], rowNumber: number | null, column: string | null, value: string, message: string) =>
    issues.push({ level, rowNumber, column, value, message });
  const col = (key: string): number | null => mapping[key] ?? null;
  const name = (key: string) => headers[col(key) ?? -1] ?? key;

  // ---- the account: banks print the account number above the headings ----
  if (opts.account) {
    const above = table.rows.slice(0, headerRow).flat().map(cellText).join(" ");
    const { chosen, others } = opts.account;
    const shown = mentionsAccount(above, chosen.accountNo) ? [] : others.filter((o) => mentionsAccount(above, o.accountNo));
    if (shown.length === 1) {
      add(
        "ERROR",
        null,
        null,
        maskAccount(shown[0].accountNo),
        `The top of the file shows account ${maskAccount(shown[0].accountNo)}, which is this project's ${shown[0].label}, but the file is being imported into the ${chosen.label} (${maskAccount(chosen.accountNo)}). Choose the right account.`,
      );
    }
  }

  // ---- the mapping itself ----
  const accountIssues = issues.length;
  if (col("date") === null) add("ERROR", null, null, "", "Choose the column that holds the transaction date.");
  if (col("narration") === null) add("ERROR", null, null, "", "Choose the column that holds the narration / description.");
  const separate = col("debit") !== null || col("credit") !== null;
  const single = col("amount") !== null;
  if (!separate && !single) add("ERROR", null, null, "", "Choose the debit and credit columns, or a single amount column.");
  if (separate && single) add("ERROR", null, null, "", "Choose either debit/credit columns or a single amount column, not both.");
  if (col("drcr") !== null && !single) add("ERROR", null, null, "", "A Dr/Cr column is only used with a single amount column.");
  const chosen = Object.entries(mapping).filter(([, v]) => v !== null) as [string, number][];
  for (const [k, v] of chosen) {
    const other = chosen.find(([k2, v2]) => k2 < k && v2 === v);
    if (other) add("ERROR", null, headers[v] ?? null, "", `The same column is chosen for two fields (${other[0]} and ${k}).`);
  }
  if (issues.length > accountIssues) return empty(issues); // the rows cannot be read until the columns are chosen

  // ---- read rows ----
  const parsed: StatementRow[] = [];
  // Every transaction row in file order, with the balance the bank printed on it (also for rows with
  // errors), so the balance check compares each row with the row just before it and a single bad row
  // does not set off errors on the rows after it.
  const txnRows: { rowNumber: number; balance: Paise | null }[] = [];
  let ignored = 0;
  let lastParsedRowNumber = -1;
  for (let i = headerRow + 1; i < table.rows.length; i++) {
    const r = table.rows[i];
    const rowNumber = i + 1;
    const get = (key: string): RawCell => {
      const c = col(key);
      return c === null ? null : (r[c] ?? null);
    };
    if (r.every((c) => c === null)) continue;
    const printedBalance = (): Paise | null => {
      const b = parseAmount(get("balance"));
      return b.kind === "ok" ? (b.negative || b.marker === "DR" ? -b.paise : b.paise) : null;
    };
    const failed = () => txnRows.push({ rowNumber, balance: printedBalance() });
    const dateCell = get("date");
    const date = parseDate(dateCell, opts.dateOrder);
    const amountCells = separate ? [get("debit"), get("credit")] : [get("amount")];
    const hasAmount = amountCells.some((c) => parseAmount(c).kind !== "empty");

    if (date.kind !== "ok" && r.some((c) => typeof c === "string" && SUMMARY_RE.test(c.trim()))) {
      add("WARNING", rowNumber, null, cellText(r.find((c) => typeof c === "string" && SUMMARY_RE.test(c.trim())) ?? null), "Ignored: looks like a total or balance line.");
      ignored++;
      continue;
    }
    if (date.kind === "empty" && !hasAmount) {
      const text = cellText(get("narration"));
      if (text !== "" && get("balance") === null && lastParsedRowNumber === rowNumber - 1) {
        parsed[parsed.length - 1].narration = `${parsed[parsed.length - 1].narration} ${text}`.trim(); // narration wrapped onto the next line
        lastParsedRowNumber = rowNumber;
      } else ignored++;
      continue;
    }
    if (date.kind !== "ok") {
      add("ERROR", rowNumber, name("date"), cellText(dateCell), date.kind === "empty" ? "Date is missing." : `Date ${date.message}.`);
      failed();
      continue;
    }

    let debit = 0;
    let credit = 0;
    let ok = true;
    if (separate) {
      for (const [key, label] of [["debit", "Debit"], ["credit", "Credit"]] as const) {
        if (col(key) === null) continue;
        const a = parseAmount(get(key));
        if (a.kind === "error") {
          add("ERROR", rowNumber, name(key), cellText(get(key)), `${label} ${a.message}.`);
          ok = false;
        } else if (a.kind === "ok") {
          if (key === "debit") debit = a.paise;
          else credit = a.paise;
        }
      }
    } else {
      const a = parseAmount(get("amount"));
      if (a.kind === "error") {
        add("ERROR", rowNumber, name("amount"), cellText(get("amount")), `Amount ${a.message}.`);
        ok = false;
      } else if (a.kind === "ok") {
        let side = a.marker;
        if (col("drcr") !== null) {
          side = indicator(get("drcr"));
          if (side === null) {
            add("ERROR", rowNumber, name("drcr"), cellText(get("drcr")), "Dr/Cr value is not recognised (expected Dr or Cr).");
            ok = false;
          }
        }
        if (ok) {
          if ((side ?? (a.negative ? "DR" : "CR")) === "DR") debit = a.paise;
          else credit = a.paise;
        }
      }
    }
    if (!ok) {
      failed();
      continue;
    }
    if (debit > 0 && credit > 0) {
      add("ERROR", rowNumber, `${name("debit")} / ${name("credit")}`, `${formatINR(debit)} / ${formatINR(credit)}`, "Row has both a debit and a credit.");
      failed();
      continue;
    }
    if (debit === 0 && credit === 0) {
      add("WARNING", rowNumber, null, "", "Ignored: amount is zero or blank.");
      ignored++;
      continue;
    }
    if (date.date > opts.today) {
      add("ERROR", rowNumber, name("date"), cellText(dateCell), `Date ${formatDate(date.date)} is in the future.`);
      failed();
      continue;
    }
    let balance: Paise | null = null;
    if (col("balance") !== null) {
      const b = parseAmount(get("balance"));
      if (b.kind === "error") {
        add("ERROR", rowNumber, name("balance"), cellText(get("balance")), `Balance ${b.message}.`);
        failed();
        continue;
      }
      if (b.kind === "ok") balance = b.negative || b.marker === "DR" ? -b.paise : b.paise;
    }
    const narration = cellText(get("narration")).replace(/\s+/g, " ").trim();
    if (narration === "") add("WARNING", rowNumber, name("narration"), "", "Narration is blank.");
    parsed.push({ rowNumber, date: date.date, narration, reference: col("reference") === null ? null : reference(get("reference")), debit, credit, balance });
    txnRows.push({ rowNumber, balance });
    lastParsedRowNumber = rowNumber;
  }

  if (parsed.length === 0 && !issues.some((x) => x.level === "ERROR")) {
    add("ERROR", null, null, "", "No transactions found below the header row. Check the header row and the column choices.");
  }

  // ---- order: statements are often newest first ----
  const newestFirst = parsed.length > 1 && parsed[0].date > parsed[parsed.length - 1].date;
  if (newestFirst) parsed.reverse();
  const inOrder = parsed.every((p, i) => i === 0 || parsed[i - 1].date <= p.date);
  if (!inOrder) add("WARNING", null, null, "", "Dates are not in order; balances are checked in the order of the file.");

  // ---- running balance: each row against the balance printed on the row before it in time ----
  const timeOrder = newestFirst ? [...txnRows].reverse() : txnRows;
  const position = new Map(timeOrder.map((t, i) => [t.rowNumber, i]));
  for (const cur of parsed) {
    const i = position.get(cur.rowNumber) ?? 0;
    const prev = i > 0 ? timeOrder[i - 1] : null;
    if (prev === null || prev.balance === null || cur.balance === null) continue;
    const expected = prev.balance + cur.credit - cur.debit;
    if (expected !== cur.balance) {
      add(
        "ERROR",
        cur.rowNumber,
        name("balance"),
        formatINR(cur.balance),
        `Balance does not follow from row ${prev.rowNumber}: expected ${formatINR(expected)}. A row may be missing, or debit and credit may be swapped.`,
      );
    }
  }

  // ---- already on file? ----
  const exact = new Map<string, number>();
  const loose = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string, by: number) => m.set(k, (m.get(k) ?? 0) + by);
  for (const e of opts.existing) {
    bump(exact, exactKey(e), 1);
    bump(loose, looseKey(e), 1);
  }
  const toImport: StatementRow[] = [];
  const duplicates: StatementRow[] = [];
  for (const row of parsed) {
    const k = exactKey(row);
    if ((exact.get(k) ?? 0) > 0) {
      bump(exact, k, -1);
      bump(loose, looseKey(row), -1);
      duplicates.push(row);
      continue;
    }
    if ((loose.get(looseKey(row)) ?? 0) > 0) {
      add("WARNING", row.rowNumber, null, "", "Possible duplicate: a line with the same date and amount is already on file with a different narration or reference. It will be imported.");
    }
    toImport.push(row);
  }

  // ---- locked quarters ----
  for (const row of toImport) {
    const lock = opts.locked.find((l) => row.date >= l.start && row.date <= l.end);
    if (lock) {
      add("ERROR", row.rowNumber, name("date"), formatDate(row.date), `${lock.label} is locked (marked submitted on portal); this row is not on file yet. Remove it or ask the promoter to review the quarter.`);
    }
  }

  const errors = issues.filter((x) => x.level === "ERROR").length;
  return {
    rows: parsed,
    toImport,
    duplicates,
    issues: issues.sort((a, b) => (a.rowNumber ?? 0) - (b.rowNumber ?? 0)),
    errors,
    warnings: issues.length - errors,
    ignoredLines: ignored,
    newestFirst,
    period: parsed.length ? { from: parsed.reduce((m, p) => (p.date < m ? p.date : m), parsed[0].date), to: parsed.reduce((m, p) => (p.date > m ? p.date : m), parsed[0].date) } : null,
    totals: { debit: sum(toImport.map((r) => r.debit)), credit: sum(toImport.map((r) => r.credit)) },
    canImport: errors === 0 && toImport.length > 0,
  };
}

/** "…4521": last 4 digits only, for screens and messages. */
export function maskAccount(accountNo: string): string {
  const digits = accountNo.replace(/\D/g, "");
  return `…${(digits || accountNo).slice(-4)}`;
}

/** True if the text shows the account number in full, or masked with its last 4+ digits (XXXXXX4521). */
function mentionsAccount(text: string, accountNo: string): boolean {
  const acc = accountNo.replace(/\D/g, "");
  if (acc.length < 6) return false;
  const numbers = text.match(/\d{6,}/g) ?? [];
  const masked = [...text.matchAll(/[Xx*]{2,}\s*(\d{4,})/g)].map((m) => m[1]);
  return numbers.some((n) => n === acc) || masked.some((t) => acc.endsWith(t));
}

/**
 * Finds which of the project's other RERA accounts a transfer went to, from the narration or reference:
 * the full account number, or a masked one such as XXXXXX4521. Null if none or more than one match.
 * Used so reconciliation can recognise sweeps in imported statements.
 */
export function detectCounterparty(narration: string, ref: string | null, others: { accountNo: string }[]): string | null {
  const text = `${narration} ${ref ?? ""}`;
  const hits = others.filter((o) => mentionsAccount(text, o.accountNo));
  return hits.length === 1 ? hits[0].accountNo : null;
}

/**
 * Why an import cannot be undone (empty list = it can):
 * rows dated in a quarter that is now locked, or rows a withdrawal record points to.
 */
export function undoBlockers(lines: { date: ISODate; withdrawalId: string | null }[], locked: LockedRange[]): string[] {
  const reasons: string[] = [];
  const inLocked = lines.filter((l) => locked.some((q) => l.date >= q.start && l.date <= q.end));
  if (inLocked.length > 0) {
    const labels = [...new Set(inLocked.map((l) => locked.find((q) => l.date >= q.start && l.date <= q.end)!.label))];
    reasons.push(
      `${inLocked.length} ${inLocked.length === 1 ? "row is" : "rows are"} dated in ${labels.join(", ")}, which ${labels.length === 1 ? "is" : "are"} locked (marked submitted on portal).`,
    );
  }
  const linked = lines.filter((l) => l.withdrawalId !== null).length;
  if (linked > 0) reasons.push(`${linked} ${linked === 1 ? "row is" : "rows are"} linked to a withdrawal record.`);
  return reasons;
}
