/**
 * Worked examples for withdrawal headroom (both bases).
 * Project: land ₹20 cr + construction ₹30 cr = ₹50 cr estimated cost.
 */
import { describe, expect, it } from "vitest";
import { checkHistory, checkWithdrawal } from "@/lib/withdrawal";
import { crore } from "@/lib/money";

const est = { estimatedLandCost: crore(20), estimatedConstructionCost: crore(30) };

describe("withdrawal headroom worked examples", () => {
  it("Example A - within limits on both bases", () => {
    const c = checkWithdrawal(
      { ...est, priorWithdrawals: crore(12), amount: crore(5), certifiedCompletionBps: 4000, costIncurredToDate: crore(18) },
      "PHYSICAL",
    );
    // PHYSICAL: C ₹50 cr × D 40% = E ₹20 cr; less prior ₹12 cr = ₹8 cr; less ₹5 cr = ₹3 cr left
    expect(c.physical.eligibleCumulative).toBe(crore(20));
    expect(c.physical.headroomBefore).toBe(crore(8));
    expect(c.physical.headroomAfter).toBe(crore(3));
    expect(c.physical.status).toBe("WITHIN");
    expect(c.physical.steps.map((s) => s.ref)).toEqual(["A", "B", "C", "D", "E", "F", "G", "H", "I"]);
    // COST: J ₹18 cr incurred = 36% of ₹50 cr; eligible ₹18 cr; less ₹12 cr = ₹6 cr; less ₹5 cr = ₹1 cr
    expect(c.cost.steps.find((s) => s.ref === "K")!.value).toBe(3600);
    expect(c.cost.headroomAfter).toBe(crore(1));
    expect(c.lowerOfBothAfter).toBe(crore(1));
    expect(c.primaryResult.basis).toBe("PHYSICAL");
  });

  it("Example B - excess: ₹9 cr requested against ₹8 cr headroom", () => {
    const c = checkWithdrawal(
      { ...est, priorWithdrawals: crore(12), amount: crore(9), certifiedCompletionBps: 4000, costIncurredToDate: crore(18) },
      "PHYSICAL",
    );
    expect(c.physical.status).toBe("EXCEEDS");
    expect(c.physical.excess).toBe(crore(1));
    expect(c.cost.excess).toBe(crore(3));
    expect(c.lowerOfBothAfter).toBe(-crore(3));
  });

  it("Example C - odd numbers round to the nearest paisa", () => {
    // C = ₹1,00,00,000.00 + ₹2,33,33,333.33 = ₹3,33,33,333.33; 33.33% of it = ₹1,11,09,999.998889 -> ₹1,11,10,000.00
    const c = checkWithdrawal(
      {
        estimatedLandCost: crore(1),
        estimatedConstructionCost: 2_333_333_333, // ₹2,33,33,333.33
        priorWithdrawals: 0,
        amount: 0,
        certifiedCompletionBps: 3333,
        costIncurredToDate: null,
      },
      "PHYSICAL",
    );
    expect(c.physical.eligibleCumulative).toBe(1_111_000_000);
    expect(c.cost.status).toBe("NOT_AVAILABLE");
  });

  it("Example D - no certified % yet: physical check cannot be done", () => {
    const c = checkWithdrawal(
      { ...est, priorWithdrawals: 0, amount: crore(1), certifiedCompletionBps: null, costIncurredToDate: crore(10), retentionBalance: crore(0.5) },
      "PHYSICAL",
    );
    expect(c.primaryResult.status).toBe("NOT_AVAILABLE");
    expect(c.cost.status).toBe("WITHIN");
    expect(c.balance).toEqual({ available: crore(0.5), sufficient: false });
  });

  it("Example E - history: each withdrawal is checked against those before it", () => {
    const rows = checkHistory(
      { land: crore(20), construction: crore(30) },
      [
        { id: "w3", date: "2026-07-10", amount: crore(6), certifiedCompletionBps: 3500, certificateLabel: null, costIncurredToDate: null, retentionBalanceBefore: null },
        { id: "w1", date: "2026-01-10", amount: crore(2), certifiedCompletionBps: 2000, certificateLabel: null, costIncurredToDate: null, retentionBalanceBefore: null },
        { id: "w2", date: "2026-04-10", amount: crore(9), certifiedCompletionBps: 3000, certificateLabel: null, costIncurredToDate: null, retentionBalanceBefore: null },
      ],
      "PHYSICAL",
    );
    expect(rows.map((r) => r.event.id)).toEqual(["w1", "w2", "w3"]);
    // eligible 10 / 15 / 17.5 cr; prior 0 / 2 / 11 cr; after 8 / 4 / 0.5 cr
    expect(rows.map((r) => r.check.physical.headroomAfter)).toEqual([crore(8), crore(4), crore(0.5)]);
  });
});
