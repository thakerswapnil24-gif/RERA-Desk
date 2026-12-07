/**
 * Loads a project from the database and runs every engine on it
 * (reconciliation, withdrawal check, deadlines, tracker, issues).
 * Used by the pages, the data-pack export and the seed's self-check.
 */
import type { Prisma } from "@/generated/prisma/client";
import { RuleKey, formInfo, getRule, ruleRef } from "@/rules/gujarat";
import type { FormCode, FormInfo } from "@/rules/gujarat";
import { prisma } from "./db";
import { ISODate, formatDate } from "./dates";
import {
  Deadline,
  InAppAlert,
  form5Deadline,
  inAppAlerts,
  nextOpenDeadline,
  qprDeadline,
  registrationDeadline,
} from "./deadlines";
import { FyQuarter, QuarterNo, fyStartYearOf, quarterKey, quarterLabel, quarterMonths } from "./fy";
import { Paise, fromDb, sum } from "./money";
import { AccountType, ReconFlag, ReconInput, ReconResult, reconcile } from "./reconcile";
import { WithdrawalCheck, WithdrawalEvent, checkHistory, checkWithdrawal } from "./withdrawal";

export const projectInclude = {
  firm: true,
  phases: { where: { deletedAt: null }, orderBy: { name: "asc" }, include: { progress: true } },
  units: {
    where: { deletedAt: null },
    orderBy: { unitNo: "asc" },
    include: { buyer: true, demands: { where: { deletedAt: null } }, receipts: { where: { deletedAt: null } } },
  },
  bankAccounts: { where: { deletedAt: null }, orderBy: { type: "asc" }, include: { lines: { where: { deletedAt: null } } } },
  withdrawals: {
    where: { deletedAt: null },
    orderBy: { withdrawnOn: "asc" },
    include: { certificate: { include: { professional: true } } },
  },
  costEntries: { where: { deletedAt: null } },
  quarters: {
    orderBy: [{ fyStartYear: "asc" }, { q: "asc" }],
    include: {
      assignments: { where: { deletedAt: null }, include: { professional: true } },
      formStatuses: { include: { certificate: { include: { professional: true } } } },
      progress: true,
    },
  },
  certificates: { where: { deletedAt: null }, orderBy: { issuedOn: "asc" }, include: { professional: true } },
  annualAudits: { orderBy: { fyStartYear: "asc" }, include: { auditor: true } },
} satisfies Prisma.ProjectInclude;

export type ProjectBundle = Prisma.ProjectGetPayload<{ include: typeof projectInclude }>;

export async function loadProjects(ids: string[]): Promise<ProjectBundle[]> {
  return prisma.project.findMany({
    where: { id: { in: ids }, deletedAt: null },
    orderBy: { name: "asc" },
    include: projectInclude,
  });
}

export async function loadProject(id: string): Promise<ProjectBundle | null> {
  return (await loadProjects([id]))[0] ?? null;
}

export const ACCOUNT_LABEL: Record<AccountType, string> = {
  COLLECTION: "Collection a/c (100%)",
  RETENTION: "Retention a/c (70%)",
  TRANSACTION: "Transaction a/c (30%)",
};

export const ACCOUNT_SHORT_LABEL: Record<AccountType, string> = {
  COLLECTION: "Collection a/c",
  RETENTION: "Retention a/c",
  TRANSACTION: "Transaction a/c",
};

export const FORM_STATUS_LABEL: Record<string, string> = {
  NOT_STARTED: "Not started",
  DATA_SHARED: "Data shared",
  RECEIVED: "Received",
  UPLOADED_BY_PROMOTER: "Uploaded on portal (by promoter)",
};

export interface FormRow {
  code: FormCode;
  info: FormInfo;
  status: string;
  formStatusId: string | null;
  certificateFile: string | null;
}

export interface QuarterView {
  id: string;
  fq: FyQuarter;
  key: string;
  label: string;
  months: string;
  status: string; // OPEN | SUBMITTED_ON_PORTAL
  submittedOn: ISODate | null;
  locked: boolean;
  forms: FormRow[];
  uploadedCount: number;
  assignments: ProjectBundle["quarters"][number]["assignments"];
  qpr: Deadline | null;
}

export interface SameCaWarning {
  fyStartYear: number;
  entity: string;
  message: string;
}

export interface WithdrawalRow {
  id: string;
  date: ISODate;
  amount: Paise;
  purpose: string;
  certificateLabel: string | null;
  hasForm3: boolean;
  check: WithdrawalCheck;
}

export interface ProjectAnalysis {
  today: ISODate;
  estimatedCost: Paise;
  recon: { input: ReconInput; result: ReconResult };
  withdrawals: WithdrawalRow[];
  current: WithdrawalCheck; // headroom today (amount 0)
  latestCertifiedBps: number | null;
  costIncurredToday: Paise;
  retentionBalance: Paise;
  deadlines: Deadline[];
  next: Deadline | null;
  alerts: InAppAlert[];
  quarters: QuarterView[];
  activeQuarter: QuarterView | null;
  sameCa: SameCaWarning[];
  ruleGaps: string[];
  collections: { units: number; booked: number; agreementValue: Paise; demanded: Paise; received: Paise; dues: Paise };
  issues: { high: number; medium: number; low: number; overdue: number; exceeding: number; sameCa: number; total: number };
  rulesUsed: string[];
}

function costIncurredTo(b: ProjectBundle, date: ISODate, categories: readonly string[]): Paise {
  return sum(b.costEntries.filter((c) => c.entryDate <= date && categories.includes(c.category)).map((c) => fromDb(c.amountPaise)));
}

export function analyseProject(b: ProjectBundle, today: ISODate): ProjectAnalysis {
  const structure = getRule("bank.accountStructure", today).value;
  const branch = getRule("bank.branchState", today).value;
  const tol = getRule("recon.tolerance", today).value;
  const formula = getRule("withdrawal.formula", today).value;
  const rulesUsed: RuleKey[] = ["bank.accountStructure", "bank.branchState", "recon.tolerance", "withdrawal.formula"];

  // ---- reconciliation ----
  const input: ReconInput = {
    asOf: today,
    accounts: b.bankAccounts.map((a) => ({
      id: a.id,
      type: a.type as AccountType,
      label: `${ACCOUNT_LABEL[a.type as AccountType]} - ${a.bankName}, ${a.branch}`,
      accountNo: a.accountNumber,
      branchState: a.branchState,
    })),
    lines: b.bankAccounts.flatMap((a) =>
      a.lines.map((l) => ({
        id: l.id,
        accountId: a.id,
        date: l.txnDate,
        narration: l.narration,
        reference: l.reference,
        debit: fromDb(l.debitPaise),
        credit: fromDb(l.creditPaise),
        counterpartyAccountNo: l.counterpartyAccountNo,
      })),
    ),
    receipts: b.units.flatMap((u) =>
      u.receipts.map((r) => ({ id: r.id, date: r.receivedOn, amount: fromDb(r.amountPaise), reference: r.reference, label: `Unit ${u.unitNo}` })),
    ),
    withdrawals: b.withdrawals.map((w) => ({
      id: w.id,
      date: w.withdrawnOn,
      amount: fromDb(w.amountPaise),
      bankLineId: w.bankLineId,
      hasCertificate: Boolean(w.certificateId),
    })),
    settings: {
      threeAccount: structure.accounts.includes("COLLECTION"),
      retentionBps: structure.retentionBps,
      tolerancePaise: tol.amountPaise,
      sweepWindowDays: tol.sweepWindowDays,
      receiptDateWindowDays: tol.receiptDateWindowDays,
      requiredBranchState: branch.requiredState,
    },
  };
  const result = reconcile(input);

  // ---- withdrawals ----
  const est = { land: fromDb(b.estLandCostPaise), construction: fromDb(b.estConstructionCostPaise) };
  const form1 = b.certificates.filter((c) => c.form === "FORM_1" && c.completionBps !== null);
  const latestForm1 = (date: ISODate) => [...form1].reverse().find((c) => c.issuedOn <= date) ?? null;
  const retention = b.bankAccounts.find((a) => a.type === "RETENTION");
  const retentionLines = retention ? retention.lines : [];
  const retentionBalanceBefore = (date: ISODate) =>
    sum(retentionLines.filter((l) => l.txnDate < date).map((l) => fromDb(l.creditPaise) - fromDb(l.debitPaise))) +
    sum(retentionLines.filter((l) => l.txnDate === date).map((l) => fromDb(l.creditPaise)));

  const events: WithdrawalEvent[] = b.withdrawals.map((w) => {
    let completion: number | null = w.certificate?.completionBps ?? null;
    let label: string | null = w.certificate
      ? `Form 3 by ${w.certificate.professional?.name ?? "CA"} dated ${formatDate(w.certificate.issuedOn)}`
      : null;
    if (completion === null) {
      const f1 = latestForm1(w.withdrawnOn);
      if (f1) {
        completion = f1.completionBps;
        label = `latest Form 1 dated ${formatDate(f1.issuedOn)} (no Form 3 linked)`;
      }
    }
    return {
      id: w.id,
      date: w.withdrawnOn,
      amount: fromDb(w.amountPaise),
      certifiedCompletionBps: completion,
      certificateLabel: label,
      costIncurredToDate: costIncurredTo(b, w.withdrawnOn, formula.costCategories),
      retentionBalanceBefore: retentionBalanceBefore(w.withdrawnOn),
    };
  });
  const history = checkHistory(est, events, formula.primaryBasis);
  const withdrawals: WithdrawalRow[] = history.map(({ event, check }) => {
    const w = b.withdrawals.find((x) => x.id === event.id)!;
    return { id: w.id, date: event.date, amount: event.amount, purpose: w.purpose, certificateLabel: event.certificateLabel, hasForm3: Boolean(w.certificateId), check };
  });
  const totalWithdrawn = sum(withdrawals.map((w) => w.amount));
  const latest = latestForm1(today);
  const costIncurredToday = costIncurredTo(b, today, formula.costCategories);
  const retentionBalance = sum(retentionLines.filter((l) => l.txnDate <= today).map((l) => fromDb(l.creditPaise) - fromDb(l.debitPaise)));
  const current = checkWithdrawal(
    {
      estimatedLandCost: est.land,
      estimatedConstructionCost: est.construction,
      priorWithdrawals: totalWithdrawn,
      amount: 0,
      certifiedCompletionBps: latest?.completionBps ?? null,
      certificateLabel: latest ? `Form 1 dated ${formatDate(latest.issuedOn)}` : null,
      costIncurredToDate: costIncurredToday,
      retentionBalance,
    },
    formula.primaryBasis,
  );

  // ---- deadlines ----
  const ruleGaps: string[] = [];
  const projectCost = est.land + est.construction;
  const deadlines: Deadline[] = [];
  const qprById = new Map<string, Deadline>();
  for (const q of b.quarters) {
    const fq: FyQuarter = { fyStartYear: q.fyStartYear, q: q.q as QuarterNo };
    try {
      const d = qprDeadline({ projectId: b.id, fq, submittedOn: q.submittedOn, projectCost }, today);
      deadlines.push(d);
      qprById.set(q.id, d);
    } catch (e) {
      ruleGaps.push(`QPR ${quarterLabel(fq)}: ${(e as Error).message}`);
    }
  }
  for (let fy = fyStartYearOf(b.registeredOn); fy <= fyStartYearOf(today); fy++) {
    const audit = b.annualAudits.find((a) => a.fyStartYear === fy);
    deadlines.push(form5Deadline({ projectId: b.id, fyStartYear: fy, filedOn: audit?.filedOn ?? null }, today));
  }
  deadlines.push(
    registrationDeadline(
      { projectId: b.id, regNo: b.regNo, validTill: b.validTill, extendedTill: b.extendedTill, extensionAppliedOn: b.extensionAppliedOn },
      today,
    ),
  );
  deadlines.sort((x, y) => (x.dueOn < y.dueOn ? -1 : 1));
  rulesUsed.push("qpr.window", "qpr.lateFee", "qpr.form", "form5.due", "registration.validity", "alerts.offsets");

  // ---- quarter tracker ----
  const quarters: QuarterView[] = b.quarters.map((q) => {
    const fq: FyQuarter = { fyStartYear: q.fyStartYear, q: q.q as QuarterNo };
    const tracked = getRule("tracker.forms", q.endDate).value.perQuarter;
    const forms: FormRow[] = tracked.map((code) => {
      const fs = q.formStatuses.find((f) => f.form === code);
      return {
        code,
        info: formInfo(code, q.endDate),
        status: fs?.status ?? "NOT_STARTED",
        formStatusId: fs?.id ?? null,
        certificateFile: fs?.certificate?.fileName ?? null,
      };
    });
    return {
      id: q.id,
      fq,
      key: quarterKey(fq),
      label: quarterLabel(fq),
      months: quarterMonths(fq),
      status: q.status,
      submittedOn: q.submittedOn,
      locked: q.lockedAt !== null,
      forms,
      uploadedCount: forms.filter((f) => f.status === "UPLOADED_BY_PROMOTER").length,
      assignments: q.assignments,
      qpr: qprById.get(q.id) ?? null,
    };
  });
  const activeQuarter = quarters.find((q) => q.status === "OPEN") ?? quarters[quarters.length - 1] ?? null;
  rulesUsed.push("tracker.forms");

  // ---- same CA for Form 3 and Form 5 ----
  const sameCa: SameCaWarning[] = [];
  if (getRule("tracker.sameCaWarning", today).value.enabled) {
    for (const audit of b.annualAudits) {
      if (!audit.auditor) continue;
      const form3Quarters = b.quarters.filter(
        (q) => q.fyStartYear === audit.fyStartYear && q.assignments.some((a) => a.role === "CA" && a.professional.entityKey === audit.auditor!.entityKey),
      );
      if (form3Quarters.length > 0) {
        sameCa.push({
          fyStartYear: audit.fyStartYear,
          entity: audit.auditor.firmName,
          message: `${audit.auditor.firmName} is both the Form 5 auditor and the Form 3 CA in ${form3Quarters
            .map((q) => quarterLabel({ fyStartYear: q.fyStartYear, q: q.q as QuarterNo }))
            .join(", ")}.`,
        });
      }
    }
    rulesUsed.push("tracker.sameCaWarning");
  }

  // ---- collections ----
  const bookedUnits = b.units.filter((u) => u.status === "BOOKED" || u.status === "AGREEMENT_SIGNED");
  const demanded = sum(b.units.flatMap((u) => u.demands.filter((d) => d.raisedOn <= today).map((d) => fromDb(d.amountPaise))));
  const received = sum(b.units.flatMap((u) => u.receipts.filter((r) => r.receivedOn <= today).map((r) => fromDb(r.amountPaise))));

  // ---- issues ----
  const count = (sev: string) => result.flags.filter((f: ReconFlag) => f.severity === sev).length;
  const overdue = deadlines.filter((d) => d.status === "OVERDUE").length;
  const exceeding = withdrawals.filter((w) => w.check.primaryResult.status === "EXCEEDS").length;
  const issues = {
    high: count("HIGH"),
    medium: count("MEDIUM"),
    low: count("LOW"),
    overdue,
    exceeding,
    sameCa: sameCa.length,
    total: result.flags.length + overdue + exceeding + sameCa.length + ruleGaps.length,
  };

  return {
    today,
    estimatedCost: projectCost,
    recon: { input, result },
    withdrawals,
    current,
    latestCertifiedBps: latest?.completionBps ?? null,
    costIncurredToday,
    retentionBalance,
    deadlines,
    next: nextOpenDeadline(deadlines),
    alerts: inAppAlerts(deadlines),
    quarters,
    activeQuarter,
    sameCa,
    ruleGaps,
    collections: {
      units: b.units.length,
      booked: bookedUnits.length,
      agreementValue: sum(bookedUnits.map((u) => fromDb(u.agreementValuePaise))),
      demanded,
      received,
      dues: Math.max(0, demanded - received),
    },
    issues,
    rulesUsed: [...new Set(rulesUsed)].map((k) => ruleRef(k, today)),
  };
}
