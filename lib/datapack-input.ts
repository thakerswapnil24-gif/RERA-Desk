/** Builds the plain data-pack input for one quarter from a loaded project (no buyer personal data). */
import { getRule } from "@/rules/gujarat";
import type { DataPackInput } from "./datapack";
import { formatDate, formatTimestampIST, minDate } from "./dates";
import { formatBps, fromDb, sum } from "./money";
import type { ProjectAnalysis, ProjectBundle } from "./project-data";
import { FORM_STATUS_LABEL } from "./project-data";
import { summarizePeriod } from "./reconcile";
import { checkWithdrawal } from "./withdrawal";

/** Returns null for an unknown quarter or one that has not started yet. */
export function dataPackInput(b: ProjectBundle, a: ProjectAnalysis, quarterKey: string, generatedBy: string, now: Date): DataPackInput | null {
  const qv = a.quarters.find((q) => q.key === quarterKey);
  if (!qv) return null;
  const idx = b.quarters.findIndex((x) => x.id === qv.id);
  const qRow = b.quarters[idx];
  const prevRow = idx > 0 ? b.quarters[idx - 1] : null;
  const start = qRow.startDate;
  const upTo = minDate(a.today, qRow.endDate);
  if (upTo < start) return null;
  const inQ = (d: string) => d >= start && d <= upTo;
  const formula = getRule("withdrawal.formula", upTo).value;

  const cost = (cat: string, from: string | null) =>
    sum(b.costEntries.filter((c) => c.category === cat && c.entryDate <= upTo && (from === null || c.entryDate >= from)).map((c) => fromDb(c.amountPaise)));

  const retention = a.recon.input.accounts.find((x) => x.type === "RETENTION");
  const retentionLines = a.recon.input.lines.filter((l) => retention && l.accountId === retention.id && l.date <= upTo);
  const withdrawals = a.withdrawals.filter((w) => w.date <= upTo);

  const form1 = b.certificates.filter((c) => c.form === "FORM_1" && c.completionBps !== null && c.issuedOn <= upTo);
  const latest = form1[form1.length - 1] ?? null;
  const latestLabel = latest ? `Form 1 dated ${formatDate(latest.issuedOn)}: ${formatBps(latest.completionBps!)} complete` : null;
  const headroom = checkWithdrawal(
    {
      estimatedLandCost: fromDb(b.estLandCostPaise),
      estimatedConstructionCost: fromDb(b.estConstructionCostPaise),
      priorWithdrawals: sum(withdrawals.map((w) => w.amount)),
      amount: 0,
      certifiedCompletionBps: latest?.completionBps ?? null,
      certificateLabel: latestLabel,
      costIncurredToDate: sum(formula.costCategories.map((c) => cost(c, null))),
      retentionBalance: sum(retentionLines.map((l) => l.credit - l.debit)),
    },
    formula.primaryBasis,
  );

  const summary = summarizePeriod(a.recon.input, a.recon.result, start, qRow.endDate);
  return {
    generatedOn: a.today,
    generatedAtText: formatTimestampIST(now),
    generatedBy,
    project: {
      name: b.name,
      regNo: b.regNo,
      district: b.district,
      promoter: b.firm.name,
      registeredOn: b.registeredOn,
      validTill: b.validTill,
      extendedTill: b.extendedTill,
      estLandCost: fromDb(b.estLandCostPaise),
      estConstructionCost: fromDb(b.estConstructionCostPaise),
    },
    quarter: { key: qv.key, label: qv.label, months: qv.months, start, end: qRow.endDate, status: qv.status, submittedOn: qv.submittedOn },
    upTo,
    forms: qv.forms.map((f) => {
      const asg = qv.assignments.find((x) => x.role === f.info.issuedBy);
      return {
        name: f.info.name,
        issuedBy: f.info.issuedBy,
        usedFor: f.info.usedFor,
        status: FORM_STATUS_LABEL[f.status] ?? f.status,
        assignedTo: f.info.issuedBy === "PROMOTER" ? b.firm.name : asg ? `${asg.professional.name}, ${asg.professional.firmName}` : null,
      };
    }),
    progress: b.phases.map((ph) => {
      const cur = ph.progress.find((pp) => pp.quarterId === qv.id);
      const prev = prevRow ? ph.progress.find((pp) => pp.quarterId === prevRow.id) : undefined;
      return { phase: ph.name, floorsPlanned: ph.floorsPlanned, slabsCast: cur?.slabsCast ?? null, completionBps: cur?.completionBps ?? null, previousBps: prev?.completionBps ?? null };
    }),
    costs: {
      landToDate: cost("LAND", null),
      constructionToDate: cost("CONSTRUCTION", null),
      otherToDate: cost("OTHER", null),
      landInQuarter: cost("LAND", start),
      constructionInQuarter: cost("CONSTRUCTION", start),
      otherInQuarter: cost("OTHER", start),
    },
    units: b.units.map((u) => {
      // A unit booked after the cut-off was still available at the cut-off.
      const bookedLater = u.bookedOn !== null && u.bookedOn > upTo;
      return {
        unitNo: u.unitNo,
        phase: b.phases.find((ph) => ph.id === u.phaseId)?.name ?? "-",
        unitType: u.unitType,
        carpetAreaSqm: u.carpetAreaSqm,
        status: bookedLater ? "AVAILABLE" : u.status,
        bookedOn: bookedLater ? null : u.bookedOn,
        agreementValue: bookedLater || u.agreementValuePaise === null ? null : fromDb(u.agreementValuePaise),
        demandedToDate: sum(u.demands.filter((d) => d.raisedOn <= upTo).map((d) => fromDb(d.amountPaise))),
        receivedToDate: sum(u.receipts.filter((r) => r.receivedOn <= upTo).map((r) => fromDb(r.amountPaise))),
        receivedInQuarter: sum(u.receipts.filter((r) => inQ(r.receivedOn)).map((r) => fromDb(r.amountPaise))),
      };
    }),
    recon: {
      summary,
      accounts: summary.closingBalances.map((c) => ({
        label: c.label,
        branchState: a.recon.input.accounts.find((x) => x.id === c.accountId)?.branchState ?? "-",
        balance: c.balance,
      })),
      requiredBranchState: a.recon.input.settings.requiredBranchState,
      retentionBps: a.recon.input.settings.retentionBps,
      depositedToRetentionToDate: sum(retentionLines.map((l) => l.credit)),
    },
    withdrawals: withdrawals.map((w) => ({
      date: w.date,
      amount: w.amount,
      purpose: w.purpose,
      certificateLabel: w.certificateLabel,
      hasForm3: w.hasForm3,
      inQuarter: inQ(w.date),
      check: w.check,
    })),
    headroomAtCutOff: headroom,
    latestCertificateLabel: latestLabel,
    rulesUsed: a.rulesUsed,
  };
}
