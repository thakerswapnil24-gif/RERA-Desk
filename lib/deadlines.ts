/**
 * DEADLINE ENGINE (module 6)
 *
 * Produces dated deadlines for each project from the rules in rules/gujarat.ts:
 *  - QPR: window opens the day after quarter end, due N days after (rule qpr.window)
 *  - QPR late fee: days late × per-day fee (range until slabs are configured)
 *  - Form 5 annual audit: end of the month 6 months after FY end (rule form5.due)
 *  - Registration validity / extension expiry
 * and the alert points (T-15, T-7, T-3, T-0 by default; rule alerts.offsets).
 *
 * Phase 0 shows alerts in-app only. The AlertChannel type is the hook for
 * email (Phase 1) and WhatsApp (later).
 */
import { getRule, ruleRef } from "@/rules/gujarat";
import { ISODate, addDays, daysBetween, endOfMonthAfter, formatDate } from "./dates";
import { FyQuarter, fyEnd, fyLabel, quarterLabel, quarterMonths, quarterRange } from "./fy";
import { Paise } from "./money";

export type DeadlineKind = "QPR" | "FORM_5" | "REGISTRATION";
export type DeadlineStatus = "DONE_ON_TIME" | "DONE_LATE" | "OVERDUE" | "DUE_TODAY" | "WINDOW_OPEN" | "UPCOMING";
export type AlertChannel = "IN_APP" | "EMAIL" | "WHATSAPP";

export interface LateFee {
  daysLate: number;
  accruing: boolean; // still not filed
  minPaise: Paise;
  maxPaise: Paise;
  exactPaise: Paise | null; // only when a slab is configured
  note: string;
}

export interface AlertPoint {
  daysBefore: number;
  date: ISODate;
  state: "TRIGGERED" | "SCHEDULED" | "NOT_NEEDED";
}

export interface Deadline {
  id: string;
  projectId: string;
  kind: DeadlineKind;
  title: string;
  detail: string;
  opensOn: ISODate | null;
  dueOn: ISODate;
  doneOn: ISODate | null;
  status: DeadlineStatus;
  daysLeft: number; // negative when overdue
  lateFee: LateFee | null;
  alerts: AlertPoint[];
  ruleRefs: string[];
}

/** Phase 0: in-app only. Email in Phase 1; WhatsApp later. */
export const ACTIVE_CHANNELS: AlertChannel[] = ["IN_APP"];

export const STATUS_LABEL: Record<DeadlineStatus, string> = {
  DONE_ON_TIME: "Done on time",
  DONE_LATE: "Done late",
  OVERDUE: "Overdue",
  DUE_TODAY: "Due today",
  WINDOW_OPEN: "Window open",
  UPCOMING: "Upcoming",
};

export function isOpen(d: Deadline): boolean {
  return d.status !== "DONE_ON_TIME" && d.status !== "DONE_LATE";
}

function statusFor(opensOn: ISODate | null, dueOn: ISODate, doneOn: ISODate | null, today: ISODate): DeadlineStatus {
  if (doneOn) return doneOn <= dueOn ? "DONE_ON_TIME" : "DONE_LATE";
  if (today > dueOn) return "OVERDUE";
  if (today === dueOn) return "DUE_TODAY";
  if (opensOn && today >= opensOn) return "WINDOW_OPEN";
  return "UPCOMING";
}

function alertsFor(dueOn: ISODate, doneOn: ISODate | null, today: ISODate): AlertPoint[] {
  const offsets = getRule("alerts.offsets", today).value.daysBefore;
  return offsets.map((daysBefore) => {
    const date = addDays(dueOn, -daysBefore);
    const state = doneOn && doneOn <= date ? "NOT_NEEDED" : date <= today ? "TRIGGERED" : "SCHEDULED";
    return { daysBefore, date, state };
  });
}

/** QPR late fee. Days late = days after the due date until filing (or until today if still open). */
export function qprLateFee(dueOn: ISODate, doneOn: ISODate | null, today: ISODate, projectCost: Paise): LateFee | null {
  const end = doneOn ?? today;
  const daysLate = daysBetween(dueOn, end);
  if (daysLate <= 0) return null;
  const rule = getRule("qpr.lateFee", dueOn).value;
  const slab = rule.slabs.find((s) => s.upToProjectCostPaise === null || projectCost <= s.upToProjectCostPaise);
  return {
    daysLate,
    accruing: doneOn === null,
    minPaise: daysLate * rule.perDayMinPaise,
    maxPaise: daysLate * rule.perDayMaxPaise,
    exactPaise: slab ? daysLate * slab.perDayPaise : null,
    note: slab
      ? "Per configured slab."
      : "Fee slab for this project's cost not configured - range shown (unverified rule).",
  };
}

export interface QprInput {
  projectId: string;
  fq: FyQuarter;
  submittedOn: ISODate | null;
  projectCost: Paise;
}

export function qprDeadline(input: QprInput, today: ISODate): Deadline {
  const { end } = quarterRange(input.fq);
  const firstDay = addDays(end, 1);
  const w = getRule("qpr.window", firstDay).value;
  const opensOn = addDays(end, w.opensDaysAfterQuarterEnd);
  const dueOn = addDays(end, w.dueDaysAfterQuarterEnd);
  const formCode = getRule("qpr.form", firstDay).value.promoterForm.replace("FORM_", "Form ");
  return {
    id: `${input.projectId}:QPR:${input.fq.fyStartYear}-Q${input.fq.q}`,
    projectId: input.projectId,
    kind: "QPR",
    title: `QPR ${quarterLabel(input.fq)}`,
    detail: `Quarterly progress report (${formCode}) for ${quarterMonths(input.fq)}. Window ${formatDate(opensOn)} to ${formatDate(dueOn)}.`,
    opensOn,
    dueOn,
    doneOn: input.submittedOn,
    status: statusFor(opensOn, dueOn, input.submittedOn, today),
    daysLeft: daysBetween(today, dueOn),
    lateFee: qprLateFee(dueOn, input.submittedOn, today, input.projectCost),
    alerts: alertsFor(dueOn, input.submittedOn, today),
    ruleRefs: [ruleRef("qpr.window", firstDay), ruleRef("qpr.lateFee", dueOn), ruleRef("qpr.form", firstDay)],
  };
}

export interface Form5Input {
  projectId: string;
  fyStartYear: number;
  filedOn: ISODate | null;
}

export function form5Deadline(input: Form5Input, today: ISODate): Deadline {
  const end = fyEnd(input.fyStartYear);
  const rule = getRule("form5.due", end).value;
  const dueOn = endOfMonthAfter(end, rule.monthsAfterFyEnd);
  const opensOn = addDays(end, 1);
  return {
    id: `${input.projectId}:FORM_5:${input.fyStartYear}`,
    projectId: input.projectId,
    kind: "FORM_5",
    title: `Form 5 FY${fyLabel(input.fyStartYear)}`,
    detail: `Annual audit report on the project accounts for FY${fyLabel(input.fyStartYear)} (within ${rule.monthsAfterFyEnd} months of ${formatDate(end)}).`,
    opensOn,
    dueOn,
    doneOn: input.filedOn,
    status: statusFor(opensOn, dueOn, input.filedOn, today),
    daysLeft: daysBetween(today, dueOn),
    lateFee: null,
    alerts: alertsFor(dueOn, input.filedOn, today),
    ruleRefs: [ruleRef("form5.due", end)],
  };
}

export interface RegistrationInput {
  projectId: string;
  regNo: string;
  validTill: ISODate;
  extendedTill: ISODate | null;
  extensionAppliedOn: ISODate | null;
}

export function registrationDeadline(input: RegistrationInput, today: ISODate): Deadline {
  const dueOn = input.extendedTill ?? input.validTill;
  const ext = input.extendedTill
    ? ` Extended till ${formatDate(input.extendedTill)} (originally ${formatDate(input.validTill)}).`
    : input.extensionAppliedOn
      ? ` Extension applied on ${formatDate(input.extensionAppliedOn)} - awaiting order.`
      : " No extension applied.";
  return {
    id: `${input.projectId}:REGISTRATION`,
    projectId: input.projectId,
    kind: "REGISTRATION",
    title: input.extendedTill ? "Registration (extended) expires" : "Registration expires",
    detail: `Registration ${input.regNo} valid till ${formatDate(dueOn)}.${ext}`,
    opensOn: null,
    dueOn,
    doneOn: null,
    status: statusFor(null, dueOn, null, today),
    daysLeft: daysBetween(today, dueOn),
    lateFee: null,
    alerts: alertsFor(dueOn, null, today),
    ruleRefs: [ruleRef("registration.validity", today), ruleRef("registration.extension", today)],
  };
}

/** Earliest deadline that still needs action. */
export function nextOpenDeadline(list: Deadline[]): Deadline | null {
  return [...list].filter(isOpen).sort((a, b) => (a.dueOn < b.dueOn ? -1 : 1))[0] ?? null;
}

export interface InAppAlert {
  deadlineId: string;
  projectId: string;
  title: string;
  dueOn: ISODate;
  daysLeft: number;
  label: string; // "T-7" or "Overdue"
  channels: AlertChannel[];
}

/** Alerts that have fired (or are overdue) for deadlines still open. */
export function inAppAlerts(list: Deadline[]): InAppAlert[] {
  const out: InAppAlert[] = [];
  for (const d of list.filter(isOpen)) {
    const fired = d.alerts.filter((a) => a.state === "TRIGGERED").sort((a, b) => a.daysBefore - b.daysBefore)[0];
    if (d.status === "OVERDUE" || fired) {
      out.push({
        deadlineId: d.id,
        projectId: d.projectId,
        title: d.title,
        dueOn: d.dueOn,
        daysLeft: d.daysLeft,
        label: d.status === "OVERDUE" ? "Overdue" : `T-${fired!.daysBefore}`,
        channels: ACTIVE_CHANNELS,
      });
    }
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft);
}
