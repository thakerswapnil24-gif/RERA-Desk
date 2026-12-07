/**
 * GET /projects/:id/imports/sample?kind=clean|mistakes
 * A fictitious statement of the project's collection account (demo aid for trying the import).
 * Every download is recorded in the access log.
 */
import ExcelJS from "exceljs";
import { canImport, canSeeProject } from "@/lib/access";
import { writeAccess } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { addDays, todayIST } from "@/lib/dates";
import { accountLabel } from "@/lib/import/bank-batch";
import { SampleKind, SampleLine, sampleStatement, toCsv } from "@/lib/import/sample";
import { fromDb, rupees, sum } from "@/lib/money";
import { currentUser } from "@/lib/session";

/** How far back the sample goes. */
const SAMPLE_DAYS = 45;

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await currentUser();
  if (!canImport(user) || !(await canSeeProject(user, id))) return new Response("Not found", { status: 404 });
  const kind: SampleKind = new URL(request.url).searchParams.get("kind") === "mistakes" ? "mistakes" : "clean";
  const account = await prisma.bankAccount.findFirst({ where: { projectId: id, type: "COLLECTION", deletedAt: null } });
  if (!account) return new Response("This project has no collection account.", { status: 404 });

  const today = todayIST();
  const from = addDays(today, -SAMPLE_DAYS);
  const onFile = await prisma.bankLine.findMany({ where: { bankAccountId: account.id, deletedAt: null } });
  const toLine = (l: (typeof onFile)[number]): SampleLine => ({
    date: l.txnDate,
    narration: l.narration,
    reference: l.reference,
    debit: fromDb(l.debitPaise),
    credit: fromDb(l.creditPaise),
  });
  const before = onFile.filter((l) => l.txnDate < from).map(toLine);
  const lines = onFile.filter((l) => l.txnDate >= from && l.txnDate <= today).map(toLine);
  // One buyer payment that is not on file yet, so the clean sample has something to import.
  const newRef = `DEMOUTR${today.replace(/-/g, "")}77`;
  const newLine: SampleLine | null = onFile.some((l) => l.reference === newRef)
    ? null
    : { date: today, narration: "NEFT CR - BUYER PAYMENT", reference: newRef, debit: 0, credit: rupees(2_50_000) };

  const rows = sampleStatement(
    {
      bankName: account.bankName,
      branch: account.branch,
      accountNo: account.accountNumber,
      accountLabel: accountLabel(account),
      from,
      to: today,
      openingBalance: sum(before.map((l) => l.credit - l.debit)),
      lines,
      newLine,
    },
    kind,
  );
  await writeAccess(user, "Project", id, "EXPORT_SAMPLE_STATEMENT");

  const base = `RERA-Desk_SAMPLE-statement_${kind === "mistakes" ? "with-mistakes_" : ""}${today}`;
  const headers = { "Cache-Control": "no-store" };
  if (kind === "mistakes") {
    return new Response(toCsv(rows), {
      headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${base}.csv"` },
    });
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Statement");
  ws.addRows(rows);
  [12, 12, 40, 22, 14, 14, 16].forEach((width, i) => {
    const c = ws.getColumn(i + 1);
    c.width = width;
    if (i >= 4) c.numFmt = "#,##0.00";
  });
  const buffer = await wb.xlsx.writeBuffer();
  return new Response(new Uint8Array(buffer as ArrayBuffer), {
    headers: {
      ...headers,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${base}.xlsx"`,
    },
  });
}
