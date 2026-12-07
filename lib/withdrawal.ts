/**
 * WITHDRAWAL CHECK (module 4) - run BEFORE a certificate is signed.
 *
 * RERA Act s.4(2)(l)(D): withdrawals from the separate (retention) account must
 * be "in proportion to the percentage of completion of the project", certified
 * by an engineer, an architect and a CA in practice.
 *
 * Two ways of measuring "completion" are shown side by side:
 *
 *  PHYSICAL basis (owner's specification)
 *    Eligible cumulative withdrawal = certified % completion × estimated cost
 *
 *  COST basis (structure of Form 3 in other states, e.g. Haryana / Bihar)
 *    Proportion incurred = land + construction cost incurred ÷ estimated cost
 *    Eligible cumulative withdrawal = estimated cost × proportion (= cost incurred)
 *
 *  For each:  headroom = eligible cumulative - withdrawals already made
 *             after this withdrawal: headroom - amount (negative = EXCESS)
 *
 * The primary basis comes from rules/gujarat.ts ("withdrawal.formula").
 * Prepared for professional review - not a certificate.
 */
import { Bps, Paise, formatBps, formatINR, mulBps, ratioBps } from "./money";

export type Basis = "PHYSICAL" | "COST";

export interface Step {
  ref: string; // letter used in formulas
  label: string;
  formula: string;
  value: number;
  unit: "INR" | "PCT";
}

export interface BasisResult {
  basis: Basis;
  available: boolean;
  unavailableReason?: string;
  steps: Step[];
  eligibleCumulative: Paise;
  headroomBefore: Paise;
  headroomAfter: Paise;
  status: "WITHIN" | "EXCEEDS" | "NOT_AVAILABLE";
  excess: Paise;
}

export interface WithdrawalCheckInput {
  estimatedLandCost: Paise;
  estimatedConstructionCost: Paise;
  priorWithdrawals: Paise;
  amount: Paise;
  certifiedCompletionBps: Bps | null;
  certificateLabel?: string | null;
  costIncurredToDate: Paise | null; // land + construction only
  retentionBalance?: Paise | null; // balance available before this withdrawal
}

export interface WithdrawalCheck {
  primary: Basis;
  physical: BasisResult;
  cost: BasisResult;
  primaryResult: BasisResult;
  /** Lower of the two headrooms after the withdrawal - a cautious view for discussion, not a rule. */
  lowerOfBothAfter: Paise | null;
  balance: { available: Paise; sufficient: boolean } | null;
}

const money = (ref: string, label: string, formula: string, value: Paise): Step => ({ ref, label, formula, value, unit: "INR" });
const pct = (ref: string, label: string, formula: string, value: Bps): Step => ({ ref, label, formula, value, unit: "PCT" });

function finish(basis: Basis, steps: Step[], eligible: Paise, prior: Paise, amount: Paise, letters: [string, string, string, string]): BasisResult {
  const [priorRef, beforeRef, amountRef, afterRef] = letters;
  const eligibleRef = steps[steps.length - 1].ref;
  const before = eligible - prior;
  const after = before - amount;
  steps.push(money(priorRef, "Withdrawals already made from retention account", "from bank statements / withdrawal register", prior));
  steps.push(money(beforeRef, "Headroom before this withdrawal", `${eligibleRef} − ${priorRef}`, before));
  steps.push(money(amountRef, "This withdrawal", "amount requested", amount));
  steps.push(money(afterRef, after >= 0 ? "Headroom remaining after this withdrawal" : "EXCESS over eligible amount", `${beforeRef} − ${amountRef}`, after));
  return {
    basis,
    available: true,
    steps,
    eligibleCumulative: eligible,
    headroomBefore: before,
    headroomAfter: after,
    status: after >= 0 ? "WITHIN" : "EXCEEDS",
    excess: after < 0 ? -after : 0,
  };
}

function notAvailable(basis: Basis, reason: string, steps: Step[]): BasisResult {
  return { basis, available: false, unavailableReason: reason, steps, eligibleCumulative: 0, headroomBefore: 0, headroomAfter: 0, status: "NOT_AVAILABLE", excess: 0 };
}

export function checkWithdrawal(input: WithdrawalCheckInput, primary: Basis): WithdrawalCheck {
  const A = input.estimatedLandCost;
  const B = input.estimatedConstructionCost;
  const C = A + B;
  const base = (): Step[] => [
    money("A", "Estimated land cost", "project estimate", A),
    money("B", "Estimated construction cost", "project estimate", B),
    money("C", "Estimated project cost (land + construction)", "A + B", C),
  ];

  // PHYSICAL basis
  let physical: BasisResult;
  if (input.certifiedCompletionBps === null) {
    physical = notAvailable("PHYSICAL", "No certified % completion linked to this withdrawal.", base());
  } else {
    const D = input.certifiedCompletionBps;
    const E = mulBps(C, D);
    const steps = base();
    steps.push(pct("D", "Certified % completion", input.certificateLabel ? `per ${input.certificateLabel}` : "per certificate", D));
    steps.push(money("E", "Eligible cumulative withdrawal", "C × D", E));
    physical = finish("PHYSICAL", steps, E, input.priorWithdrawals, input.amount, ["F", "G", "H", "I"]);
  }

  // COST basis
  let cost: BasisResult;
  if (input.costIncurredToDate === null || C === 0) {
    cost = notAvailable("COST", "No cost-incurred figure available.", base());
  } else {
    const J = input.costIncurredToDate;
    const K = ratioBps(J, C);
    const steps = base();
    steps.push(money("J", "Land + construction cost incurred to date", "cost tracker (land + construction only)", J));
    steps.push(pct("K", "Proportion of estimated cost incurred", "J ÷ C (shown rounded)", K));
    // C × (J ÷ C) is exactly J; we use J so rounding of K never changes the money.
    steps.push(money("L", "Eligible cumulative withdrawal", "C × K (= J)", J));
    cost = finish("COST", steps, J, input.priorWithdrawals, input.amount, ["F", "M", "H", "N"]);
  }

  const primaryResult = primary === "PHYSICAL" ? physical : cost;
  const lowerOfBothAfter =
    physical.available && cost.available ? Math.min(physical.headroomAfter, cost.headroomAfter) : null;
  const balance =
    input.retentionBalance === null || input.retentionBalance === undefined
      ? null
      : { available: input.retentionBalance, sufficient: input.retentionBalance >= input.amount };

  return { primary, physical, cost, primaryResult, lowerOfBothAfter, balance };
}

// ---------- history: check every past withdrawal in date order ----------

export interface WithdrawalEvent {
  id: string;
  date: string;
  amount: Paise;
  certifiedCompletionBps: Bps | null;
  certificateLabel: string | null;
  costIncurredToDate: Paise | null;
  retentionBalanceBefore: Paise | null;
}

export function checkHistory(
  estimate: { land: Paise; construction: Paise },
  events: WithdrawalEvent[],
  primary: Basis,
): { event: WithdrawalEvent; check: WithdrawalCheck }[] {
  const sorted = [...events].sort((a, b) => (a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? -1 : 1));
  let prior = 0;
  return sorted.map((event) => {
    const check = checkWithdrawal(
      {
        estimatedLandCost: estimate.land,
        estimatedConstructionCost: estimate.construction,
        priorWithdrawals: prior,
        amount: event.amount,
        certifiedCompletionBps: event.certifiedCompletionBps,
        certificateLabel: event.certificateLabel,
        costIncurredToDate: event.costIncurredToDate,
        retentionBalance: event.retentionBalanceBefore,
      },
      primary,
    );
    prior += event.amount;
    return { event, check };
  });
}

/** One-line description of a step's value for tables and Excel. */
export function stepValueText(step: Step): string {
  return step.unit === "INR" ? formatINR(step.value) : formatBps(step.value);
}
