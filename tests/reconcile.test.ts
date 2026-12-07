/**
 * Worked examples for the three-account reconciliation.
 * Accounts: Collection (C1), Retention (R1), Transaction (T1), all in Gujarat.
 * Split 70/30, tolerance ₹1, sweep window 2 days, receipt date window 3 days.
 */
import { describe, expect, it } from "vitest";
import { ReconInput, ReconLine, reconcile, summarizePeriod } from "@/lib/reconcile";
import { lakh, mulBps, rupees } from "@/lib/money";

const accounts = [
  { id: "col", type: "COLLECTION" as const, label: "Collection a/c", accountNo: "C1", branchState: "Gujarat" },
  { id: "ret", type: "RETENTION" as const, label: "Retention a/c", accountNo: "R1", branchState: "Gujarat" },
  { id: "txn", type: "TRANSACTION" as const, label: "Transaction a/c", accountNo: "T1", branchState: "Gujarat" },
];
const settings = {
  threeAccount: true,
  retentionBps: 7000,
  tolerancePaise: 100,
  sweepWindowDays: 2,
  receiptDateWindowDays: 3,
  requiredBranchState: "Gujarat",
};

let n = 0;
const line = (accountId: string, date: string, o: Partial<ReconLine>): ReconLine => ({
  id: `L${++n}`,
  accountId,
  date,
  narration: o.narration ?? "",
  reference: o.reference ?? null,
  debit: o.debit ?? 0,
  credit: o.credit ?? 0,
  counterpartyAccountNo: o.counterpartyAccountNo ?? null,
});

/** A credit into collection plus a same-day 70/30 sweep that arrives in both accounts. */
function cleanDay(date: string, amount: number, reference: string | null = null): ReconLine[] {
  const r = mulBps(amount, 7000);
  const t = amount - r;
  return [
    line("col", date, { credit: amount, reference, narration: "Buyer payment" }),
    line("col", date, { debit: r, counterpartyAccountNo: "R1", narration: "Sweep to retention" }),
    line("col", date, { debit: t, counterpartyAccountNo: "T1", narration: "Sweep to transaction" }),
    line("ret", date, { credit: r, counterpartyAccountNo: "C1" }),
    line("txn", date, { credit: t, counterpartyAccountNo: "C1" }),
  ];
}

const base = (o: Partial<ReconInput>): ReconInput => ({
  asOf: "2026-04-30",
  accounts,
  lines: [],
  receipts: [],
  withdrawals: [],
  settings,
  ...o,
});

describe("reconciliation worked examples", () => {
  it("Example 1 - clean quarter: everything matches, no flags", () => {
    const input = base({
      receipts: [
        { id: "r1", date: "2026-04-06", amount: lakh(10), reference: "UTR001", label: "A-101" },
        { id: "r2", date: "2026-04-10", amount: lakh(5), reference: "CHQ 4411", label: "A-102" },
      ],
      // cheque clears a day later; bank writes the reference without a space
      lines: [...cleanDay("2026-04-06", lakh(10), "UTR001"), ...cleanDay("2026-04-11", lakh(5), "CHQ4411")],
    });
    const res = reconcile(input);
    expect(res.flags).toEqual([]);
    expect(res.matches.map((m) => m.method)).toEqual(["REFERENCE", "REFERENCE"]);
    expect(res.matches[1].dayGap).toBe(1);

    const p = summarizePeriod(input, res, "2026-04-01", "2026-06-30");
    expect(p.receiptsTotal).toBe(lakh(15));
    expect(p.sweptToRetention).toBe(lakh(10.5)); // 70% of ₹15 lakh
    expect(p.sweptToTransaction).toBe(lakh(4.5));
    expect(p.closingBalances.find((b) => b.type === "COLLECTION")!.balance).toBe(0);
  });

  it("Example 2 - short sweep: ₹10 lakh swept 65/35 is short by ₹50,000", () => {
    const res = reconcile(
      base({
        lines: [
          line("col", "2026-04-06", { credit: lakh(10) }),
          line("col", "2026-04-06", { debit: lakh(6.5), counterpartyAccountNo: "R1" }),
          line("col", "2026-04-06", { debit: lakh(3.5), counterpartyAccountNo: "T1" }),
          line("ret", "2026-04-06", { credit: lakh(6.5) }),
          line("txn", "2026-04-06", { credit: lakh(3.5) }),
        ],
        receipts: [{ id: "r1", date: "2026-04-06", amount: lakh(10), reference: null, label: "A-101" }],
      }),
    );
    expect(res.sweeps[0]).toMatchObject({ expectedRetention: lakh(7), toRetention: lakh(6.5), shortfall: lakh(0.5), status: "SHORT" });
    expect(res.flags.map((f) => [f.code, f.amount])).toEqual([["SHORT_SWEEP", rupees(50_000)]]);
  });

  it("Example 3 - a 1 paisa rounding difference is within the ₹1 tolerance", () => {
    // 70% of ₹1,000.01 = ₹700.007 -> expected ₹700.01; bank sent ₹700.00
    const res = reconcile(
      base({
        lines: [
          line("col", "2026-04-06", { credit: 100001 }),
          line("col", "2026-04-06", { debit: 70000, counterpartyAccountNo: "R1" }),
          line("col", "2026-04-06", { debit: 30001, counterpartyAccountNo: "T1" }),
          line("ret", "2026-04-06", { credit: 70000 }),
          line("txn", "2026-04-06", { credit: 30001 }),
        ],
        receipts: [{ id: "r1", date: "2026-04-06", amount: 100001, reference: null, label: "A-101" }],
      }),
    );
    expect(res.sweeps[0]).toMatchObject({ expectedRetention: 70001, shortfall: 1, status: "OK" });
    expect(res.flags).toEqual([]);
  });

  it("Example 4 - receipt missing from bank, bank credit missing from ledger", () => {
    const res = reconcile(
      base({
        asOf: "2026-05-31",
        receipts: [
          { id: "r1", date: "2026-05-02", amount: lakh(2), reference: "UTR9", label: "B-201" },
          // recorded yesterday - may not have reached the bank yet: not flagged
          { id: "r2", date: "2026-05-30", amount: lakh(1), reference: "UTR10", label: "B-202" },
        ],
        lines: cleanDay("2026-05-03", lakh(3), "NEFT FROM UNKNOWN"),
      }),
    );
    expect(res.flags.map((f) => [f.code, f.amount])).toEqual([
      ["UNMATCHED_RECEIPT", lakh(2)],
      ["UNIDENTIFIED_CREDIT", lakh(3)],
    ]);
    expect(res.unmatchedReceipts.map((r) => r.id)).toEqual(["r1", "r2"]);
  });

  it("Example 5 - transaction account at a branch outside Gujarat", () => {
    const res = reconcile(base({ accounts: accounts.map((a) => (a.id === "txn" ? { ...a, branchState: "Maharashtra" } : a)) }));
    expect(res.flags.map((f) => f.code)).toEqual(["ACCOUNT_OUTSIDE_STATE"]);
  });

  it("Example 6 - money paid out of the collection account and funds left unswept", () => {
    const res = reconcile(
      base({
        asOf: "2026-06-20",
        lines: [
          ...cleanDay("2026-06-01", lakh(4)),
          line("col", "2026-06-10", { credit: lakh(1), narration: "Buyer payment" }),
          line("col", "2026-06-12", { debit: rupees(50_000), counterpartyAccountNo: "VENDOR", narration: "Cheque to contractor" }),
        ],
        receipts: [
          { id: "r1", date: "2026-06-01", amount: lakh(4), reference: null, label: "C-1" },
          { id: "r2", date: "2026-06-10", amount: lakh(1), reference: null, label: "C-2" },
        ],
      }),
    );
    // ₹50,000 left via a cheque; the other ₹50,000 of the 10 June credit was never swept
    expect(res.flags.map((f) => [f.code, f.amount])).toEqual([
      ["NON_SWEEP_DEBIT", rupees(50_000)],
      ["UNSWEPT_FUNDS", rupees(50_000)],
    ]);
  });

  it("Example 7 - sweep leg that never reached the transaction account", () => {
    const res = reconcile(
      base({
        asOf: "2026-07-10",
        lines: [
          line("col", "2026-07-01", { credit: lakh(2) }),
          line("col", "2026-07-01", { debit: lakh(1.4), counterpartyAccountNo: "R1" }),
          line("col", "2026-07-01", { debit: lakh(0.6), counterpartyAccountNo: "T1" }),
          line("ret", "2026-07-01", { credit: lakh(1.4) }),
        ],
        receipts: [{ id: "r1", date: "2026-07-01", amount: lakh(2), reference: null, label: "D-1" }],
      }),
    );
    expect(res.flags.map((f) => [f.code, f.amount])).toEqual([["SWEEP_LEG_MISSING", rupees(60_000)]]);
    expect(res.sweeps[0].legsMissing).toBe(1);
  });

  it("Example 8 - receipt swept 5 days later than received", () => {
    const res = reconcile(
      base({
        asOf: "2026-08-31",
        lines: [
          line("col", "2026-08-01", { credit: lakh(1) }),
          line("col", "2026-08-06", { debit: lakh(0.7), counterpartyAccountNo: "R1" }),
          line("col", "2026-08-06", { debit: lakh(0.3), counterpartyAccountNo: "T1" }),
          line("ret", "2026-08-06", { credit: lakh(0.7) }),
          line("txn", "2026-08-06", { credit: lakh(0.3) }),
        ],
        receipts: [{ id: "r1", date: "2026-08-01", amount: lakh(1), reference: null, label: "E-1" }],
      }),
    );
    expect(res.flags.map((f) => f.code)).toEqual(["LATE_SWEEP"]);
  });

  it("Example 9 - retention debits must be recorded, certified withdrawals", () => {
    const debit1 = line("ret", "2026-09-15", { debit: lakh(5), narration: "Withdrawal 1" });
    const res = reconcile(
      base({
        asOf: "2026-09-30",
        lines: [
          line("ret", "2026-09-01", { credit: lakh(20) }),
          debit1,
          line("ret", "2026-09-20", { debit: lakh(1), narration: "Unexplained transfer" }),
          line("ret", "2026-09-25", { debit: lakh(2), narration: "Withdrawal 2" }),
        ],
        withdrawals: [
          { id: "w1", date: "2026-09-15", amount: lakh(5), bankLineId: debit1.id, hasCertificate: true },
          { id: "w2", date: "2026-09-25", amount: lakh(2), bankLineId: null, hasCertificate: false },
        ],
      }),
    );
    expect(res.flags.map((f) => [f.code, f.amount])).toEqual([
      ["RETENTION_DEBIT_UNRECORDED", lakh(1)],
      ["WITHDRAWAL_WITHOUT_CERTIFICATE", lakh(2)],
    ]);
  });
});
