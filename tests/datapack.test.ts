/**
 * Data pack (module 8): every sheet carries the disclaimer and the provisional
 * label, totals add up, amounts convert from paise to rupees exactly, and no
 * buyer personal data can appear.
 */
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { DISCLAIMER, PROVISIONAL_LAYOUT } from "@/lib/compliance";
import { DataPackInput, SHEETS, buildDataPack, dataPackBuffer, dataPackFileName } from "@/lib/datapack";
import { crore, lakh } from "@/lib/money";
import { checkWithdrawal } from "@/lib/withdrawal";

const est = { estimatedLandCost: crore(20), estimatedConstructionCost: crore(30) };
const withdrawalCheck = checkWithdrawal({ ...est, priorWithdrawals: crore(12), amount: crore(5), certifiedCompletionBps: 4000, costIncurredToDate: crore(18) }, "PHYSICAL");
const headroom = checkWithdrawal({ ...est, priorWithdrawals: crore(17), amount: 0, certifiedCompletionBps: 4000, costIncurredToDate: crore(18) }, "PHYSICAL");

const input: DataPackInput = {
  generatedOn: "2026-12-07",
  generatedAtText: "07 Dec 2026, 14:05 IST",
  generatedBy: "Test User (Promoter)",
  project: {
    name: "Test Towers",
    regNo: "PR/GJ/TEST/0001",
    district: "Ahmedabad",
    promoter: "Test Developers",
    registeredOn: "2025-07-15",
    validTill: "2028-12-31",
    extendedTill: null,
    estLandCost: crore(20),
    estConstructionCost: crore(30),
  },
  quarter: { key: "2026-27-Q2", label: "Q2 FY2026-27", months: "Jul-Sep 2026", start: "2026-07-01", end: "2026-09-30", status: "OPEN", submittedOn: null },
  upTo: "2026-09-30",
  forms: [{ name: "Form 1 - Architect's certificate", issuedBy: "ARCHITECT", usedFor: "Withdrawal", status: "Data shared", assignedTo: "Ar. Test, Test Architects" }],
  progress: [{ phase: "Tower A", floorsPlanned: 12, slabsCast: 6, completionBps: 4000, previousBps: 3250 }],
  costs: { landToDate: crore(10), constructionToDate: crore(8), otherToDate: lakh(50), landInQuarter: 0, constructionInQuarter: crore(2), otherInQuarter: lakh(5) },
  units: [
    { unitNo: "A-101", phase: "Tower A", unitType: "2BHK", carpetAreaSqm: 62.5, status: "AGREEMENT_SIGNED", bookedOn: "2026-08-01", agreementValue: 1_234_567, demandedToDate: 1_000_001, receivedToDate: 900_000, receivedInQuarter: 900_000 },
    { unitNo: "A-102", phase: "Tower A", unitType: "3BHK", carpetAreaSqm: 80, status: "AVAILABLE", bookedOn: null, agreementValue: null, demandedToDate: 0, receivedToDate: 0, receivedInQuarter: 0 },
    { unitNo: "A-103", phase: "Tower A", unitType: "2BHK", carpetAreaSqm: 62.5, status: "BOOKED", bookedOn: "2026-09-10", agreementValue: 5_000_000_00, demandedToDate: 50_000_00, receivedToDate: 50_000_00, receivedInQuarter: 50_000_00 },
  ],
  recon: {
    summary: {
      receiptsCount: 2,
      receiptsTotal: 5_900_000,
      creditsCount: 2,
      creditsTotal: 5_900_000,
      matchedCount: 2,
      matchedTotal: 5_900_000,
      unmatchedReceiptsTotal: 0,
      unidentifiedCreditsTotal: 0,
      sweptToRetention: 4_100_000,
      sweptToTransaction: 1_800_000,
      expectedRetention: 4_130_000,
      retentionShortfall: 30_000,
      closingBalances: [],
      flags: [{ code: "SHORT_SWEEP", severity: "HIGH", date: "2026-08-02", amount: 30_000, message: "Retention leg short by ₹300.00", refIds: [] }],
      sweeps: [{ date: "2026-08-02", total: 5_900_000, toRetention: 4_100_000, toTransaction: 1_800_000, expectedRetention: 4_130_000, shortfall: 30_000, status: "SHORT", legsMissing: 0 }],
    },
    accounts: [{ label: "Retention a/c (70%) - Test Bank, Ahmedabad", branchState: "Gujarat", balance: crore(1) }],
    requiredBranchState: "Gujarat",
    retentionBps: 7000,
    depositedToRetentionToDate: crore(18),
  },
  withdrawals: [{ date: "2026-09-15", amount: crore(5), purpose: "Construction payments", certificateLabel: "Form 3 by CA Test", hasForm3: true, inQuarter: true, check: withdrawalCheck }],
  headroomAtCutOff: headroom,
  latestCertificateLabel: "Form 1 dated 30 Sep 2026: 40.00% complete",
  rulesUsed: ["withdrawal.formula @ 2017-05-01 (unverified)"],
};

async function roundTrip(): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await dataPackBuffer(input)).buffer);
  return wb;
}

/** Finds the first row whose column-1 value equals `label` (or column-2 for Form 3 refs). */
function rowWhere(ws: ExcelJS.Worksheet, col: number, label: string): ExcelJS.Row {
  let found: ExcelJS.Row | undefined;
  ws.eachRow((r) => {
    if (!found && r.getCell(col).value === label) found = r;
  });
  if (!found) throw new Error(`row "${label}" not found in ${ws.name}`);
  return found;
}

describe("data pack", () => {
  it("has every sheet, each starting with the disclaimer and the provisional label", async () => {
    const wb = await roundTrip();
    expect(wb.worksheets.map((w) => w.name)).toEqual([...SHEETS]);
    for (const ws of wb.worksheets) {
      expect(ws.getCell("A1").value).toBe(DISCLAIMER);
      expect(ws.getCell("A2").value).toBe(PROVISIONAL_LAYOUT);
    }
  });

  it("converts paise to rupees exactly and totals the units sheet", async () => {
    const ws = (await roundTrip()).getWorksheet("Units & collections")!;
    const a101 = rowWhere(ws, 1, "A-101");
    expect(a101.getCell(7).value).toBe(12345.67); // 1,234,567 paise
    expect(a101.getCell(7).numFmt).toBe("#,##0.00");
    expect(a101.getCell(11).value).toBe(1000.01); // due = 1,000,001 - 900,000 paise
    const total = rowWhere(ws, 1, "Total");
    expect(total.getCell(7).value).toBe(12345.67 + 5_000_000);
    expect(total.getCell(9).value).toBe(9000 + 50_000);
  });

  it("Form 3 sheet: C = A + B and F as a share of C; headroom matches the engine", async () => {
    const ws = (await roundTrip()).getWorksheet("Form 3 - CA")!;
    expect(rowWhere(ws, 1, "C").getCell(3).value).toBe(50_00_00_000); // ₹50 cr in rupees
    const f = rowWhere(ws, 1, "F");
    expect(f.getCell(3).value).toBe(18_00_00_000);
    expect(f.getCell(4).value).toBeCloseTo(0.36, 10);
    // headroom at cut-off on the physical basis: 40% × ₹50 cr − ₹17 cr = ₹3 cr
    expect(headroom.physical.headroomAfter).toBe(crore(3));
    const values: unknown[] = [];
    ws.eachRow((r) => values.push(r.getCell(4).value));
    expect(values).toContain(3_00_00_000);
  });

  it("contains no buyer personal data", async () => {
    const wb = await roundTrip();
    const pan = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/;
    const email = /[^\s@]+@[^\s@]+\.[^\s@]+/;
    const phone = /\b[6-9][0-9]{9}\b/;
    for (const ws of wb.worksheets) {
      ws.eachRow((r) =>
        r.eachCell((c) => {
          const v = String(c.value ?? "");
          expect(pan.test(v), `${ws.name} ${c.address}: ${v}`).toBe(false);
          expect(email.test(v), `${ws.name} ${c.address}: ${v}`).toBe(false);
          expect(phone.test(v), `${ws.name} ${c.address}: ${v}`).toBe(false);
        }),
      );
    }
    const header = rowWhere(wb.getWorksheet("Units & collections")!, 1, "Unit");
    const cols = (header.values as unknown[]).map(String).join("|").toLowerCase();
    for (const word of ["buyer", "name", "pan", "phone", "email"]) expect(cols).not.toContain(word);
  });

  it("marks partial data when the quarter is still running", async () => {
    const wb = await buildDataPack({ ...input, upTo: "2026-09-12" });
    const ws = wb.getWorksheet("Read me")!;
    expect(String(rowWhere(ws, 1, "Data up to").getCell(2).value)).toContain("quarter still running");
  });

  it("builds a safe file name that says provisional", () => {
    expect(dataPackFileName(input)).toBe("RERA-Desk_DataPack_PR-GJ-TEST-0001_2026-27-Q2_PROVISIONAL.xlsx");
  });
});
