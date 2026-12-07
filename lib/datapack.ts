/**
 * Module 8 - data pack: one Excel workbook per project per quarter, for the
 * certifying professionals (architect, engineer, CA) and the promoter's QPR.
 *
 * PROVISIONAL LAYOUT. The sheets follow the information each form needs, not
 * the official GujRERA Excel utility (not supplied yet). Every sheet carries
 * the disclaimer and the provisional label. No buyer personal data is included.
 *
 * Pure function of a plain input object, so it can be unit-tested without a database.
 */
import ExcelJS from "exceljs";
import { DISCLAIMER, PROVISIONAL_LAYOUT } from "./compliance";
import { ISODate, formatDate } from "./dates";
import { Bps, Paise, formatBps, formatINR, sum } from "./money";
import type { PeriodSummary, ReconFlag, SweepBatch } from "./reconcile";
import { FLAG_INFO } from "./reconcile";
import type { BasisResult, WithdrawalCheck } from "./withdrawal";

export interface DataPackInput {
  generatedOn: ISODate;
  generatedAtText: string; // e.g. "07 Dec 2026, 14:05 IST"
  generatedBy: string; // name and role of the person who downloaded it
  project: {
    name: string;
    regNo: string;
    district: string;
    promoter: string;
    registeredOn: ISODate;
    validTill: ISODate;
    extendedTill: ISODate | null;
    estLandCost: Paise;
    estConstructionCost: Paise;
  };
  quarter: { key: string; label: string; months: string; start: ISODate; end: ISODate; status: string; submittedOn: ISODate | null };
  upTo: ISODate; // data cut-off: quarter end, or today if the quarter is still running
  forms: { name: string; issuedBy: string; usedFor: string; status: string; assignedTo: string | null }[];
  progress: { phase: string; floorsPlanned: number; slabsCast: number | null; completionBps: Bps | null; previousBps: Bps | null }[];
  costs: { landToDate: Paise; constructionToDate: Paise; otherToDate: Paise; landInQuarter: Paise; constructionInQuarter: Paise; otherInQuarter: Paise };
  units: {
    unitNo: string;
    phase: string;
    unitType: string;
    carpetAreaSqm: number;
    status: string;
    bookedOn: ISODate | null;
    agreementValue: Paise | null;
    demandedToDate: Paise;
    receivedToDate: Paise;
    receivedInQuarter: Paise;
  }[];
  recon: {
    summary: PeriodSummary;
    accounts: { label: string; branchState: string; balance: Paise }[];
    requiredBranchState: string;
    retentionBps: Bps;
    depositedToRetentionToDate: Paise;
  };
  withdrawals: {
    date: ISODate;
    amount: Paise;
    purpose: string;
    certificateLabel: string | null;
    hasForm3: boolean;
    inQuarter: boolean;
    check: WithdrawalCheck;
  }[];
  headroomAtCutOff: WithdrawalCheck;
  latestCertificateLabel: string | null;
  rulesUsed: string[];
}

export const SHEETS = [
  "Read me",
  "QPR summary (Form 8)",
  "Form 1 - Architect",
  "Form 2 - Engineer",
  "Form 2A - Quality",
  "Form 3 - CA",
  "Units & collections",
  "Bank reconciliation",
  "Withdrawals",
  "Rules used",
] as const;

const INR_FORMAT = "#,##0.00";
const PCT_FORMAT = "0.00%";
const rupees = (p: Paise) => p / 100; // Excel shows rupees; the app keeps integer paise
const pct = (b: Bps | null) => (b === null ? null : b / 10000);

const BASIS_LABEL = { PHYSICAL: "Physical progress basis", COST: "Cost incurred basis" } as const;
const STATUS_TEXT = { WITHIN: "within eligible amount", EXCEEDS: "EXCEEDS eligible amount", NOT_AVAILABLE: "not available" } as const;

type Cell = string | number | null;

class Sheet {
  ws: ExcelJS.Worksheet;
  row = 4;
  constructor(wb: ExcelJS.Workbook, name: string, widths: number[]) {
    this.ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 2 }] });
    widths.forEach((w, i) => (this.ws.getColumn(i + 1).width = w));
    const last = Math.max(widths.length, 4);
    for (const [r, text, fill] of [
      [1, DISCLAIMER, "FFFFF4D6"],
      [2, PROVISIONAL_LAYOUT, "FFFADEDE"],
    ] as const) {
      this.ws.mergeCells(r, 1, r, last);
      const c = this.ws.getCell(r, 1);
      c.value = text;
      c.font = { bold: true };
      c.alignment = { wrapText: true, vertical: "middle" };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
      this.ws.getRow(r).height = 32;
    }
  }
  title(text: string) {
    this.ws.getCell(this.row, 1).value = text;
    this.ws.getCell(this.row, 1).font = { bold: true, size: 13 };
    this.row += 1;
  }
  note(text: string) {
    this.ws.getCell(this.row, 1).value = text;
    this.ws.getCell(this.row, 1).font = { italic: true, color: { argb: "FF666666" } };
    this.row += 1;
  }
  gap() {
    this.row += 1;
  }
  header(cols: string[]) {
    const r = this.ws.getRow(this.row);
    cols.forEach((c, i) => {
      const cell = r.getCell(i + 1);
      cell.value = c;
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFEFEF" } };
      cell.border = { bottom: { style: "thin" } };
    });
    this.row += 1;
  }
  /** One row; `formats` sets the number format per column (rupees or %). */
  line(values: Cell[], formats: ("inr" | "pct" | undefined)[] = [], bold = false) {
    const r = this.ws.getRow(this.row);
    values.forEach((v, i) => {
      const cell = r.getCell(i + 1);
      cell.value = v;
      if (formats[i] === "inr") cell.numFmt = INR_FORMAT;
      if (formats[i] === "pct") cell.numFmt = PCT_FORMAT;
      if (bold) cell.font = { bold: true };
    });
    this.row += 1;
  }
  /** label | value row */
  kv(label: string, value: Cell) {
    this.line([label, value]);
  }
}

function basisRows(s: Sheet, r: BasisResult) {
  s.line([BASIS_LABEL[r.basis], r.available ? STATUS_TEXT[r.status] : `not available: ${r.unavailableReason ?? ""}`], [], true);
  s.header(["Step", "Item", "Formula", "Value"]);
  for (const st of r.steps) {
    s.line([st.ref, st.label, st.formula, st.unit === "INR" ? rupees(st.value) : st.value / 10000], [undefined, undefined, undefined, st.unit === "INR" ? "inr" : "pct"]);
  }
}

const flagRow = (f: ReconFlag): Cell[] => [f.severity.toLowerCase(), FLAG_INFO[f.code].title, f.date ? formatDate(f.date) : "all periods", f.amount === null ? null : rupees(f.amount), f.message];

export async function buildDataPack(input: DataPackInput): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "RERA Desk (data pack - provisional layout)";
  wb.created = new Date(`${input.generatedOn}T00:00:00+05:30`);
  const p = input.project;
  const q = input.quarter;
  const running = input.upTo < q.end;
  const C = p.estLandCost + p.estConstructionCost;

  // ---- Read me ----
  {
    const s = new Sheet(wb, SHEETS[0], [34, 80]);
    s.title(`Data pack - ${p.name} - ${q.label} (${q.months})`);
    s.kv("Project", p.name);
    s.kv("GujRERA registration no.", p.regNo);
    s.kv("Promoter", p.promoter);
    s.kv("District", p.district);
    s.kv("Quarter", `${q.label}: ${formatDate(q.start)} to ${formatDate(q.end)}`);
    s.kv("Data up to", `${formatDate(input.upTo)}${running ? " (quarter still running - figures are partial)" : ""}`);
    s.kv("Quarter status in RERA Desk", q.status === "SUBMITTED_ON_PORTAL" ? `Marked submitted on portal by promoter on ${formatDate(q.submittedOn)}` : "Open");
    s.kv("Generated", `${input.generatedAtText} by ${input.generatedBy}`);
    s.gap();
    s.title("How to use this file");
    for (const t of [
      "1. Each sheet collects the promoter's records that a professional needs for one form. Figures are the promoter's records, not certified values.",
      "2. The architect, engineer and CA check these figures against their own work and issue their certificates themselves.",
      "3. The promoter submits on the GujRERA portal. RERA Desk does not log in to or submit anything on the portal.",
      "4. Amounts are in rupees. Percentages are shown as %.",
      "5. Regulatory parameters used (see 'Rules used') have NOT yet been verified against official GujRERA / RERA Act text.",
      "6. No buyer personal data (names, PAN, phone, email) is included.",
    ])
      s.note(t);
    s.gap();
    s.title("Sheets");
    for (const name of SHEETS.slice(1)) s.line([name]);
  }

  // ---- QPR summary (Form 8) ----
  {
    const s = new Sheet(wb, SHEETS[1], [44, 22, 22, 22, 30]);
    s.title("Quarterly progress report - data for the promoter's Form 8 (self-certified QPR)");
    s.note("Reported position (not verified): from 1 Jan 2025 the QPR is filed in Form 8 by the promoter; Forms 1, 2 and 3 are used for withdrawals and registration changes.");
    s.gap();
    const booked = input.units.filter((u) => u.status === "BOOKED" || u.status === "AGREEMENT_SIGNED");
    const bookedInQ = booked.filter((u) => u.bookedOn && u.bookedOn >= q.start && u.bookedOn <= input.upTo);
    s.header(["Item", "This quarter", "Cumulative to date"]);
    s.line(["Units booked", bookedInQ.length, booked.length]);
    s.line(["Units in project", null, input.units.length]);
    s.line(["Agreement value of booked units", sum(bookedInQ.map((u) => u.agreementValue ?? 0)) / 100, sum(booked.map((u) => u.agreementValue ?? 0)) / 100], [undefined, "inr", "inr"]);
    s.line(["Amount received from allottees", sum(input.units.map((u) => u.receivedInQuarter)) / 100, sum(input.units.map((u) => u.receivedToDate)) / 100], [undefined, "inr", "inr"]);
    s.line(["Construction cost incurred", rupees(input.costs.constructionInQuarter), rupees(input.costs.constructionToDate)], [undefined, "inr", "inr"]);
    s.line(["Land cost incurred", rupees(input.costs.landInQuarter), rupees(input.costs.landToDate)], [undefined, "inr", "inr"]);
    s.line(["Withdrawals from retention account", rupees(sum(input.withdrawals.filter((w) => w.inQuarter).map((w) => w.amount))), rupees(sum(input.withdrawals.map((w) => w.amount)))], [undefined, "inr", "inr"]);
    s.gap();
    s.title("Physical progress by phase (promoter's records)");
    progressTable(s, input);
    s.gap();
    s.title("Forms and professionals this quarter");
    s.header(["Form", "Issued by", "Assigned to", "Status in RERA Desk", "Used for"]);
    for (const f of input.forms) s.line([f.name, f.issuedBy.toLowerCase(), f.assignedTo ?? "not assigned", f.status, f.usedFor]);
  }

  // ---- Form 1 - Architect ----
  {
    const s = new Sheet(wb, SHEETS[2], [30, 16, 16, 22, 22, 18]);
    s.title("Form 1 - Architect's certificate: physical progress (promoter's records)");
    s.note("Percentages are the promoter's records for the architect to verify on site. They are not certified values.");
    s.gap();
    progressTable(s, input);
    s.gap();
    s.kv("Latest certified completion on file", input.latestCertificateLabel ?? "none on file");
  }

  // ---- Form 2 - Engineer ----
  {
    const s = new Sheet(wb, SHEETS[3], [48, 22, 16]);
    s.title("Form 2 - Engineer's certificate: construction cost and progress (promoter's records)");
    s.note("Cost figures come from the promoter's cost register; the engineer certifies the estimate and the work done.");
    s.gap();
    s.header(["Item", "Amount (Rs)", "% of estimate"]);
    s.line(["Estimated construction cost (as registered)", rupees(p.estConstructionCost), null], [undefined, "inr"]);
    s.line(["Construction cost incurred to date", rupees(input.costs.constructionToDate), p.estConstructionCost > 0 ? input.costs.constructionToDate / p.estConstructionCost : null], [undefined, "inr", "pct"]);
    s.line(["Construction cost incurred this quarter", rupees(input.costs.constructionInQuarter), null], [undefined, "inr"]);
    s.line(["Balance construction cost to complete (estimate)", rupees(Math.max(0, p.estConstructionCost - input.costs.constructionToDate)), null], [undefined, "inr"]);
    s.gap();
    s.title("Physical progress by phase");
    progressTable(s, input);
  }

  // ---- Form 2A - Quality ----
  {
    const s = new Sheet(wb, SHEETS[4], [36, 26, 22, 30]);
    s.title("Form 2A - Engineer's quality certificate");
    s.note("No quality data is captured in this demo. The content of Form 2A is not confirmed from official text (only an unofficial guide was found).");
    s.note("Blank checklist for the engineer to complete outside RERA Desk:");
    s.gap();
    s.header(["Item / material / test", "Standard or specification", "Result", "Remarks"]);
    for (let i = 0; i < 8; i++) s.line(["", "", "", ""]);
  }

  // ---- Form 3 - CA ----
  {
    const s = new Sheet(wb, SHEETS[5], [8, 56, 22, 16]);
    s.title("Form 3 - CA certificate: costs, collections and withdrawals (promoter's records)");
    s.note(`Position at ${formatDate(input.upTo)}. Cost categories counted: land and construction.`);
    s.gap();
    s.header(["Ref", "Item", "Amount (Rs)", "% of total"]);
    const F = input.costs.landToDate + input.costs.constructionToDate;
    const rows: [string, string, Paise, number | null][] = [
      ["A", "Estimated cost of land", p.estLandCost, null],
      ["B", "Estimated cost of construction", p.estConstructionCost, null],
      ["C", "Total estimated cost (A + B)", C, null],
      ["D", "Land cost incurred to date", input.costs.landToDate, null],
      ["E", "Construction cost incurred to date", input.costs.constructionToDate, null],
      ["F", "Total cost incurred to date (D + E)", F, C > 0 ? F / C : null],
      ["H", "Amount received from allottees to date", sum(input.units.map((u) => u.receivedToDate)), null],
      ["I", `Amount reaching the retention account to date (required ${formatBps(input.recon.retentionBps)} of receipts)`, input.recon.depositedToRetentionToDate, null],
      ["J", "Withdrawals from the retention account to date", sum(input.withdrawals.map((w) => w.amount)), null],
    ];
    for (const [ref, label, amt, share] of rows) s.line([ref, label, rupees(amt), share], [undefined, undefined, "inr", "pct"]);
    s.gap();
    s.title(`Withdrawal headroom at ${formatDate(input.upTo)} (both bases shown; primary: ${BASIS_LABEL[input.headroomAtCutOff.primary].toLowerCase()})`);
    s.note(`Certified completion used: ${input.latestCertificateLabel ?? "none on file"}.`);
    basisRows(s, input.headroomAtCutOff.physical);
    s.gap();
    basisRows(s, input.headroomAtCutOff.cost);
    if (input.headroomAtCutOff.lowerOfBothAfter !== null) {
      s.gap();
      s.line(["", "Lower of both headrooms (cautious view for discussion, not a rule)", rupees(input.headroomAtCutOff.lowerOfBothAfter)], [undefined, undefined, "inr"], true);
    }
  }

  // ---- Units & collections ----
  {
    const s = new Sheet(wb, SHEETS[6], [10, 16, 10, 14, 18, 14, 20, 20, 20, 20, 18]);
    s.title("Units and collections (no buyer personal data)");
    s.note(`Position at ${formatDate(input.upTo)}. Status is as recorded today; units booked after that date are shown as available.`);
    s.gap();
    s.header(["Unit", "Phase", "Type", "Carpet area (sq m)", "Status", "Booked on", "Agreement value", "Demanded to date", "Received to date", "Received this quarter", "Due (demanded - received)"]);
    const f: ("inr" | undefined)[] = [undefined, undefined, undefined, undefined, undefined, undefined, "inr", "inr", "inr", "inr", "inr"];
    for (const u of input.units) {
      s.line(
        [u.unitNo, u.phase, u.unitType, u.carpetAreaSqm, u.status.toLowerCase().replace("_", " "), u.bookedOn ? formatDate(u.bookedOn) : null, u.agreementValue === null ? null : rupees(u.agreementValue), rupees(u.demandedToDate), rupees(u.receivedToDate), rupees(u.receivedInQuarter), rupees(Math.max(0, u.demandedToDate - u.receivedToDate))],
        f,
      );
    }
    s.line(
      ["Total", null, null, null, null, null, rupees(sum(input.units.map((u) => u.agreementValue ?? 0))), rupees(sum(input.units.map((u) => u.demandedToDate))), rupees(sum(input.units.map((u) => u.receivedToDate))), rupees(sum(input.units.map((u) => u.receivedInQuarter))), rupees(sum(input.units.map((u) => Math.max(0, u.demandedToDate - u.receivedToDate))))],
      f,
      true,
    );
  }

  // ---- Bank reconciliation ----
  {
    const r = input.recon.summary;
    const s = new Sheet(wb, SHEETS[7], [30, 40, 16, 20, 70]);
    s.title(`Three-account reconciliation - ${q.label}`);
    s.note(`Collection a/c (100%) -> Retention a/c (${formatBps(input.recon.retentionBps)}) + Transaction a/c. Accounts must be at a branch in ${input.recon.requiredBranchState}.`);
    s.gap();
    s.header(["Item", "Count", "Amount (Rs)"]);
    s.line(["Receipts in collections ledger", r.receiptsCount, rupees(r.receiptsTotal)], [undefined, undefined, "inr"]);
    s.line(["Credits in collection account", r.creditsCount, rupees(r.creditsTotal)], [undefined, undefined, "inr"]);
    s.line(["Matched", r.matchedCount, rupees(r.matchedTotal)], [undefined, undefined, "inr"]);
    s.line(["In ledger, not in bank", null, rupees(r.unmatchedReceiptsTotal)], [undefined, undefined, "inr"]);
    s.line(["In bank, not in ledger", null, rupees(r.unidentifiedCreditsTotal)], [undefined, undefined, "inr"]);
    s.line(["Swept to retention account", r.sweeps.length, rupees(r.sweptToRetention)], [undefined, undefined, "inr"]);
    s.line(["Swept to transaction account", null, rupees(r.sweptToTransaction)], [undefined, undefined, "inr"]);
    s.line(["Required to retention account", null, rupees(r.expectedRetention)], [undefined, undefined, "inr"]);
    s.line(["Retention shortfall", null, rupees(r.retentionShortfall)], [undefined, undefined, "inr"], r.retentionShortfall > 0);
    s.gap();
    s.title(`Account balances at ${formatDate(input.upTo)}`);
    s.header(["Account", "Branch state", "Balance (Rs)"]);
    for (const a of input.recon.accounts) s.line([a.label, a.branchState, rupees(a.balance)], [undefined, undefined, "inr"]);
    s.gap();
    s.title(`Flags this quarter (${r.flags.length})`);
    if (r.flags.length === 0) s.note("No gaps found by the checks.");
    else {
      s.header(["Severity", "Check", "Date", "Amount (Rs)", "Detail"]);
      for (const fl of r.flags) s.line(flagRow(fl), [undefined, undefined, undefined, "inr"]);
    }
    s.gap();
    const short = r.sweeps.filter((x: SweepBatch) => x.status === "SHORT" || x.legsMissing > 0);
    s.title(`Sweep days with a short or missing leg (${short.length} of ${r.sweeps.length})`);
    if (short.length > 0) {
      s.header(["Date", "Swept", "To retention", "Required to retention", "Result"]);
      for (const x of short)
        s.line([formatDate(x.date), rupees(x.total), rupees(x.toRetention), rupees(x.expectedRetention), [x.status === "SHORT" ? `short by ${formatINR(x.shortfall)}` : "", x.legsMissing > 0 ? "leg missing" : ""].filter(Boolean).join("; ")], [undefined, "inr", "inr", "inr"]);
    }
  }

  // ---- Withdrawals ----
  {
    const s = new Sheet(wb, SHEETS[8], [14, 18, 34, 40, 14, 26, 20, 26, 20]);
    s.title("Withdrawals from the retention account to date");
    s.gap();
    s.header(["Date", "Amount (Rs)", "Purpose", "Certificate relied on", "This quarter", "Physical basis", "Headroom after (Rs)", "Cost basis", "Headroom after (Rs)"]);
    for (const w of input.withdrawals) {
      const ph = w.check.physical;
      const co = w.check.cost;
      s.line(
        [formatDate(w.date), rupees(w.amount), w.purpose, (w.certificateLabel ?? "none") + (w.hasForm3 ? "" : " - no Form 3 linked"), w.inQuarter ? "yes" : "", STATUS_TEXT[ph.status], ph.available ? rupees(ph.headroomAfter) : null, STATUS_TEXT[co.status], co.available ? rupees(co.headroomAfter) : null],
        [undefined, "inr", undefined, undefined, undefined, undefined, "inr", undefined, "inr"],
      );
    }
    for (const w of input.withdrawals.filter((x) => x.inQuarter)) {
      s.gap();
      s.title(`Steps - withdrawal of ${formatINR(w.amount)} on ${formatDate(w.date)}`);
      basisRows(s, w.check.physical);
      s.gap();
      basisRows(s, w.check.cost);
    }
  }

  // ---- Rules used ----
  {
    const s = new Sheet(wb, SHEETS[9], [90]);
    s.title("Regulatory parameters used (rules/gujarat.ts)");
    s.note("'unverified' = not yet checked against official GujRERA / RERA Act text. See the Rules page in RERA Desk for sources.");
    s.gap();
    for (const r of input.rulesUsed) s.line([r]);
  }

  return wb;
}

function progressTable(s: Sheet, input: DataPackInput) {
  s.header(["Phase / building", "Floors planned", "Slabs cast", "% complete (this quarter)", "% complete (previous quarter)", "Change"]);
  for (const r of input.progress) {
    s.line(
      [r.phase, r.floorsPlanned, r.slabsCast, pct(r.completionBps), pct(r.previousBps), r.completionBps !== null && r.previousBps !== null ? (r.completionBps - r.previousBps) / 10000 : null],
      [undefined, undefined, undefined, "pct", "pct", "pct"],
    );
  }
}

export async function dataPackBuffer(input: DataPackInput): Promise<Uint8Array<ArrayBuffer>> {
  const wb = await buildDataPack(input);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

export function dataPackFileName(input: DataPackInput): string {
  const safe = (t: string) => t.replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-|-$/g, "");
  return `RERA-Desk_DataPack_${safe(input.project.regNo)}_${input.quarter.key}_PROVISIONAL.xlsx`;
}
