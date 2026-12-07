/**
 * THREE-ACCOUNT RECONCILIATION (module 3)
 *
 * Collection account (100% of buyer receipts)
 *     --auto-sweep-->  Retention / separate account (70%)
 *     --auto-sweep-->  Transaction account (30%)
 *
 * What this file checks (pure functions, no database):
 *  1. Every receipt in our collections ledger appears as a credit in the
 *     collection account, and every credit there is in the ledger.
 *  2. Each day's sweep sends at least 70% to the retention account
 *     (a "short sweep" is flagged), and each sweep leg actually arrives in
 *     the destination account.
 *  3. Money does not sit unswept in the collection account for longer than
 *     the configured window, and nothing leaves it except sweeps.
 *  4. Accounts are held at a branch in the required state (Gujarat).
 *  5. Every debit from the retention account is a recorded withdrawal with
 *     a certificate.
 *
 * Amounts are integer paise; dates are "YYYY-MM-DD" (IST).
 */
import { ISODate, addDays, daysBetween, formatDate } from "./dates";
import { Paise, formatINR, mulBps, sum } from "./money";

export type AccountType = "COLLECTION" | "RETENTION" | "TRANSACTION";

export interface ReconAccount {
  id: string;
  type: AccountType;
  label: string;
  accountNo: string;
  branchState: string;
}

export interface ReconLine {
  id: string;
  accountId: string;
  date: ISODate;
  narration: string;
  reference: string | null;
  debit: Paise;
  credit: Paise;
  counterpartyAccountNo: string | null;
}

export interface ReconReceipt {
  id: string;
  date: ISODate;
  amount: Paise;
  reference: string | null;
  label: string; // e.g. "Unit A-301"
}

export interface ReconWithdrawal {
  id: string;
  date: ISODate;
  amount: Paise;
  bankLineId: string | null;
  hasCertificate: boolean;
}

export interface ReconSettings {
  threeAccount: boolean;
  retentionBps: number;
  tolerancePaise: Paise;
  sweepWindowDays: number;
  receiptDateWindowDays: number;
  requiredBranchState: string;
}

export interface ReconInput {
  asOf: ISODate;
  accounts: ReconAccount[];
  lines: ReconLine[];
  receipts: ReconReceipt[];
  withdrawals: ReconWithdrawal[];
  settings: ReconSettings;
}

export type FlagCode =
  | "MISSING_ACCOUNT"
  | "ACCOUNT_OUTSIDE_STATE"
  | "UNMATCHED_RECEIPT"
  | "UNIDENTIFIED_CREDIT"
  | "SHORT_SWEEP"
  | "SWEEP_LEG_MISSING"
  | "NON_SWEEP_DEBIT"
  | "UNSWEPT_FUNDS"
  | "LATE_SWEEP"
  | "RETENTION_DEBIT_UNRECORDED"
  | "WITHDRAWAL_WITHOUT_CERTIFICATE";

export type Severity = "HIGH" | "MEDIUM" | "LOW";

export const FLAG_INFO: Record<FlagCode, { severity: Severity; title: string }> = {
  MISSING_ACCOUNT: { severity: "HIGH", title: "Required RERA account not set up" },
  ACCOUNT_OUTSIDE_STATE: { severity: "HIGH", title: "Account held outside the required state" },
  UNMATCHED_RECEIPT: { severity: "MEDIUM", title: "Receipt in ledger, not found in collection account" },
  UNIDENTIFIED_CREDIT: { severity: "MEDIUM", title: "Credit in collection account, not in ledger" },
  SHORT_SWEEP: { severity: "HIGH", title: "Short sweep to retention account" },
  SWEEP_LEG_MISSING: { severity: "HIGH", title: "Sweep not received in destination account" },
  NON_SWEEP_DEBIT: { severity: "HIGH", title: "Debit from collection account that is not a sweep" },
  UNSWEPT_FUNDS: { severity: "MEDIUM", title: "Funds left unswept in collection account" },
  LATE_SWEEP: { severity: "LOW", title: "Receipt swept later than the expected window" },
  RETENTION_DEBIT_UNRECORDED: { severity: "HIGH", title: "Retention account debit with no withdrawal record" },
  WITHDRAWAL_WITHOUT_CERTIFICATE: { severity: "HIGH", title: "Withdrawal without a linked certificate" },
};

export interface ReconFlag {
  code: FlagCode;
  severity: Severity;
  date: ISODate | null; // null = not tied to a date (e.g. account set-up)
  amount: Paise | null;
  message: string;
  refIds: string[];
}

export interface ReceiptMatch {
  receiptId: string;
  lineId: string;
  method: "REFERENCE" | "AMOUNT_AND_DATE";
  dayGap: number;
}

export interface SweepBatch {
  date: ISODate;
  total: Paise;
  toRetention: Paise;
  toTransaction: Paise;
  expectedRetention: Paise;
  shortfall: Paise; // positive = retention got less than required
  status: "OK" | "SHORT";
  legsMissing: number;
}

export interface ReconResult {
  matches: ReceiptMatch[];
  unmatchedReceipts: ReconReceipt[];
  unidentifiedCredits: ReconLine[];
  sweeps: SweepBatch[];
  flags: ReconFlag[];
}

function normRef(ref: string | null): string {
  return (ref ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function flag(code: FlagCode, date: ISODate | null, amount: Paise | null, message: string, refIds: string[]): ReconFlag {
  return { code, severity: FLAG_INFO[code].severity, date, amount, message, refIds };
}

const byDateThenId = <T extends { date: ISODate; id: string }>(a: T, b: T) =>
  a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? -1 : 1;

export function reconcile(input: ReconInput): ReconResult {
  const { settings: s, asOf } = input;
  const flags: ReconFlag[] = [];
  const lines = input.lines.filter((l) => l.date <= asOf).sort(byDateThenId);
  const receipts = input.receipts.filter((r) => r.date <= asOf).sort(byDateThenId);

  const account = (type: AccountType) => input.accounts.find((a) => a.type === type);
  const collection = account("COLLECTION");
  const retention = account("RETENTION");
  const transaction = account("TRANSACTION");

  // 0. Account set-up checks
  const required: AccountType[] = s.threeAccount ? ["COLLECTION", "RETENTION", "TRANSACTION"] : ["RETENTION"];
  for (const t of required) {
    if (!account(t)) flags.push(flag("MISSING_ACCOUNT", null, null, `No ${t.toLowerCase()} account recorded for this project.`, []));
  }
  for (const a of input.accounts) {
    if (a.branchState.trim().toLowerCase() !== s.requiredBranchState.trim().toLowerCase()) {
      flags.push(
        flag("ACCOUNT_OUTSIDE_STATE", null, null, `${a.label} is held at a branch in ${a.branchState}, not ${s.requiredBranchState}.`, [a.id]),
      );
    }
  }

  // 1. Match ledger receipts to collection-account credits
  const collCredits = collection ? lines.filter((l) => l.accountId === collection.id && l.credit > 0) : [];
  const usedCredit = new Set<string>();
  const matches: ReceiptMatch[] = [];
  const matchedReceipt = new Set<string>();

  const pick = (r: ReconReceipt, candidates: ReconLine[]) =>
    candidates
      .filter((c) => !usedCredit.has(c.id))
      .sort((a, b) => Math.abs(daysBetween(r.date, a.date)) - Math.abs(daysBetween(r.date, b.date)) || byDateThenId(a, b))[0];

  // pass 1: same reference and amount
  for (const r of receipts) {
    if (!normRef(r.reference)) continue;
    const c = pick(r, collCredits.filter((c) => c.credit === r.amount && normRef(c.reference) === normRef(r.reference)));
    if (c) {
      usedCredit.add(c.id);
      matchedReceipt.add(r.id);
      matches.push({ receiptId: r.id, lineId: c.id, method: "REFERENCE", dayGap: daysBetween(r.date, c.date) });
    }
  }
  // pass 2: same amount, date within the window
  for (const r of receipts) {
    if (matchedReceipt.has(r.id)) continue;
    const c = pick(
      r,
      collCredits.filter((c) => c.credit === r.amount && Math.abs(daysBetween(r.date, c.date)) <= s.receiptDateWindowDays),
    );
    if (c) {
      usedCredit.add(c.id);
      matchedReceipt.add(r.id);
      matches.push({ receiptId: r.id, lineId: c.id, method: "AMOUNT_AND_DATE", dayGap: daysBetween(r.date, c.date) });
    }
  }

  const unmatchedReceipts = receipts.filter((r) => !matchedReceipt.has(r.id));
  const unidentifiedCredits = collCredits.filter((c) => !usedCredit.has(c.id));
  // Only flag once the window has passed (a cheque deposited today may clear tomorrow).
  const windowPassed = (d: ISODate, days: number) => addDays(d, days) < asOf;
  for (const r of unmatchedReceipts) {
    if (windowPassed(r.date, s.receiptDateWindowDays)) {
      flags.push(flag("UNMATCHED_RECEIPT", r.date, r.amount, `${r.label}: receipt of ${formatINR(r.amount)} (ref ${r.reference ?? "-"}) not found in the collection account.`, [r.id]));
    }
  }
  for (const c of unidentifiedCredits) {
    if (windowPassed(c.date, s.receiptDateWindowDays)) {
      flags.push(flag("UNIDENTIFIED_CREDIT", c.date, c.credit, `Credit of ${formatINR(c.credit)} ("${c.narration}") is not in the collections ledger.`, [c.id]));
    }
  }

  // 2. Sweeps out of the collection account
  const sweeps: SweepBatch[] = [];
  const collDebits = collection ? lines.filter((l) => l.accountId === collection.id && l.debit > 0) : [];
  const usedDestCredit = new Set<string>();
  const batches = new Map<ISODate, { r: Paise; t: Paise; missing: number }>();

  for (const d of collDebits) {
    const toRetention = retention && d.counterpartyAccountNo === retention.accountNo;
    const toTransaction = transaction && d.counterpartyAccountNo === transaction.accountNo;
    if (!toRetention && !toTransaction) {
      flags.push(flag("NON_SWEEP_DEBIT", d.date, d.debit, `Debit of ${formatINR(d.debit)} ("${d.narration}") is not a sweep to the project's retention or transaction account.`, [d.id]));
      continue;
    }
    const dest = (toRetention ? retention : transaction)!;
    const b = batches.get(d.date) ?? { r: 0, t: 0, missing: 0 };
    if (toRetention) b.r += d.debit;
    else b.t += d.debit;

    // Did this leg arrive in the destination account?
    const arrival = lines.find(
      (l) =>
        l.accountId === dest.id &&
        l.credit === d.debit &&
        !usedDestCredit.has(l.id) &&
        l.date >= d.date &&
        daysBetween(d.date, l.date) <= s.sweepWindowDays,
    );
    if (arrival) {
      usedDestCredit.add(arrival.id);
    } else if (windowPassed(d.date, s.sweepWindowDays)) {
      b.missing += 1;
      flags.push(flag("SWEEP_LEG_MISSING", d.date, d.debit, `Sweep of ${formatINR(d.debit)} to ${dest.label} on ${formatDate(d.date)} has no matching credit in that account.`, [d.id]));
    }
    batches.set(d.date, b);
  }

  for (const [date, b] of [...batches.entries()].sort(([a], [c]) => (a < c ? -1 : 1))) {
    const total = b.r + b.t;
    const expectedRetention = mulBps(total, s.retentionBps);
    const shortfall = expectedRetention - b.r;
    const status = shortfall > s.tolerancePaise ? "SHORT" : "OK";
    sweeps.push({ date, total, toRetention: b.r, toTransaction: b.t, expectedRetention, shortfall, status, legsMissing: b.missing });
    if (status === "SHORT") {
      flags.push(
        flag("SHORT_SWEEP", date, shortfall, `Sweep of ${formatINR(total)} sent ${formatINR(b.r)} to retention; required ${formatINR(expectedRetention)}. Short by ${formatINR(shortfall)}.`, []),
      );
    }
  }

  // 3. Timeliness (balance test): at the end of each day, the collection account
  //    may only hold money received within the sweep window (today and the
  //    previous window-1 days). Anything more has waited too long.
  //    Cleared later -> LATE_SWEEP; still there on the as-of date -> UNSWEPT_FUNDS.
  if (collection) {
    const collLines = lines.filter((l) => l.accountId === collection.id);
    const net = new Map<ISODate, Paise>();
    const creditsOn = new Map<ISODate, Paise>();
    for (const l of collLines) {
      net.set(l.date, (net.get(l.date) ?? 0) + l.credit - l.debit);
      if (l.credit > 0) creditsOn.set(l.date, (creditsOn.get(l.date) ?? 0) + l.credit);
    }
    let balance = 0;
    let episode: { start: ISODate; max: Paise; last: Paise } | null = null;
    for (let t = collLines[0]?.date ?? asOf; t <= asOf && collLines.length > 0; t = addDays(t, 1)) {
      balance += net.get(t) ?? 0;
      let allowed = 0;
      for (let i = 0; i < s.sweepWindowDays; i++) allowed += creditsOn.get(addDays(t, -i)) ?? 0;
      const aged = balance - allowed;
      if (aged > s.tolerancePaise) {
        if (episode === null) episode = { start: t, max: aged, last: aged };
        else {
          episode.max = Math.max(episode.max, aged);
          episode.last = aged;
        }
      } else if (episode) {
        flags.push(
          flag("LATE_SWEEP", episode.start, episode.max, `Up to ${formatINR(episode.max)} stayed in the collection account longer than ${s.sweepWindowDays} days (from ${formatDate(episode.start)}; cleared by ${formatDate(t)}).`, []),
        );
        episode = null;
      }
    }
    if (episode) {
      flags.push(
        flag("UNSWEPT_FUNDS", episode.start, episode.last, `${formatINR(episode.last)} has been in the collection account longer than ${s.sweepWindowDays} days (since ${formatDate(episode.start)}).`, []),
      );
    }
  }

  // 4. Retention-account debits must be recorded withdrawals with a certificate
  const retDebits = retention ? lines.filter((l) => l.accountId === retention.id && l.debit > 0) : [];
  const usedWithdrawal = new Set<string>();
  for (const d of retDebits) {
    const w =
      input.withdrawals.find((w) => w.bankLineId === d.id) ??
      input.withdrawals.find((w) => !usedWithdrawal.has(w.id) && !w.bankLineId && w.amount === d.debit && Math.abs(daysBetween(w.date, d.date)) <= 2);
    if (w) usedWithdrawal.add(w.id);
    else flags.push(flag("RETENTION_DEBIT_UNRECORDED", d.date, d.debit, `Debit of ${formatINR(d.debit)} ("${d.narration}") from the retention account has no withdrawal record.`, [d.id]));
  }
  for (const w of input.withdrawals) {
    if (w.date <= asOf && !w.hasCertificate) {
      flags.push(flag("WITHDRAWAL_WITHOUT_CERTIFICATE", w.date, w.amount, `Withdrawal of ${formatINR(w.amount)} on ${formatDate(w.date)} has no certificate linked.`, [w.id]));
    }
  }

  return { matches, unmatchedReceipts, unidentifiedCredits, sweeps, flags };
}

// ---------- period view (for one quarter) ----------

export interface PeriodSummary {
  receiptsCount: number;
  receiptsTotal: Paise;
  creditsCount: number;
  creditsTotal: Paise;
  matchedCount: number;
  matchedTotal: Paise;
  unmatchedReceiptsTotal: Paise;
  unidentifiedCreditsTotal: Paise;
  sweptToRetention: Paise;
  sweptToTransaction: Paise;
  expectedRetention: Paise;
  retentionShortfall: Paise;
  closingBalances: { accountId: string; label: string; type: AccountType; balance: Paise }[];
  flags: ReconFlag[];
  sweeps: SweepBatch[];
}

const inPeriod = (d: ISODate, start: ISODate, end: ISODate) => d >= start && d <= end;

export function summarizePeriod(input: ReconInput, result: ReconResult, start: ISODate, end: ISODate): PeriodSummary {
  const collection = input.accounts.find((a) => a.type === "COLLECTION");
  const receipts = input.receipts.filter((r) => inPeriod(r.date, start, end) && r.date <= input.asOf);
  const credits = input.lines.filter((l) => collection && l.accountId === collection.id && l.credit > 0 && inPeriod(l.date, start, end) && l.date <= input.asOf);
  const receiptById = new Map(input.receipts.map((r) => [r.id, r]));
  const matched = result.matches.filter((m) => inPeriod(receiptById.get(m.receiptId)!.date, start, end));
  const sweeps = result.sweeps.filter((sw) => inPeriod(sw.date, start, end));
  const upTo = end < input.asOf ? end : input.asOf;

  return {
    receiptsCount: receipts.length,
    receiptsTotal: sum(receipts.map((r) => r.amount)),
    creditsCount: credits.length,
    creditsTotal: sum(credits.map((c) => c.credit)),
    matchedCount: matched.length,
    matchedTotal: sum(matched.map((m) => receiptById.get(m.receiptId)!.amount)),
    unmatchedReceiptsTotal: sum(result.unmatchedReceipts.filter((r) => inPeriod(r.date, start, end)).map((r) => r.amount)),
    unidentifiedCreditsTotal: sum(result.unidentifiedCredits.filter((c) => inPeriod(c.date, start, end)).map((c) => c.credit)),
    sweptToRetention: sum(sweeps.map((x) => x.toRetention)),
    sweptToTransaction: sum(sweeps.map((x) => x.toTransaction)),
    expectedRetention: sum(sweeps.map((x) => x.expectedRetention)),
    retentionShortfall: sum(sweeps.map((x) => Math.max(0, x.shortfall))),
    closingBalances: input.accounts.map((a) => ({
      accountId: a.id,
      label: a.label,
      type: a.type,
      balance: sum(input.lines.filter((l) => l.accountId === a.id && l.date <= upTo).map((l) => l.credit - l.debit)),
    })),
    flags: result.flags.filter((f) => f.date === null || inPeriod(f.date, start, end)),
    sweeps,
  };
}
