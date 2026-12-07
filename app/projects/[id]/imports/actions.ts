"use server";
/**
 * Bank statement import actions: upload, choose columns, import, cancel, undo.
 * Each one checks the user's role and project access, keeps the strict rules
 * (any error blocks the import; nothing is added to or removed from a locked
 * quarter), writes the audit log, and returns to the page with a message.
 */
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { back } from "@/lib/action-helpers";
import { canImport, canSeeProject } from "@/lib/access";
import { auditEntry, writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { formatDate, todayIST } from "@/lib/dates";
import { BANK_FIELDS, detectCounterparty, undoBlockers } from "@/lib/import/bank";
import { accountName, batchTable, lockedRanges, runBankCheck } from "@/lib/import/bank-batch";
import { Mapping, detectHeaderRow, headersOf, mappingFromNames, mappingToNames, suggestMapping } from "@/lib/import/mapping";
import { DateOrder, detectDateOrder } from "@/lib/import/parse";
import { ImportFileError, MAX_FILE_BYTES, RawTable, readTable } from "@/lib/import/table";
import { toDb } from "@/lib/money";
import { currentUser } from "@/lib/session";

const KIND = "BANK_STATEMENT";
const DATE_ORDERS: DateOrder[] = ["DMY", "MDY", "YMD"];
const listPath = (projectId: string) => `/projects/${projectId}/imports`;
const batchPath = (projectId: string, batchId: string) => `/projects/${projectId}/imports/${batchId}`;
const rows = (n: number) => `${n} ${n === 1 ? "row" : "rows"}`;

/** A refusal found inside a transaction; its message is shown to the user. */
class Refused extends Error {}

/** Heading row, columns and date order for a file: the mapping saved for this account if the file has those headings, else suggestions. */
async function guessLayout(table: RawTable, bankAccountId: string, headerRow?: number) {
  const row = headerRow ?? detectHeaderRow(table.rows, BANK_FIELDS);
  const headers = headersOf(table, row);
  const template = await prisma.importTemplate.findUnique({ where: { kind_scopeId: { kind: KIND, scopeId: bankAccountId } } });
  const fromSaved = template ? mappingFromNames(headers, JSON.parse(template.mappingJson) as Record<string, string>, BANK_FIELDS) : null;
  const mapping = fromSaved ?? suggestMapping(headers, BANK_FIELDS);
  const dateCol = mapping["date"] ?? null;
  const detected = detectDateOrder(dateCol === null ? [] : table.rows.slice(row + 1).map((r) => r[dateCol] ?? null));
  const dateOrder = detected.certain || !fromSaved || !template ? detected.order : (template.dateOrder as DateOrder);
  return { headerRow: row, mapping, dateOrder };
}

async function loadBatch(formData: FormData) {
  const user = await currentUser();
  const batch = await prisma.importBatch.findUnique({ where: { id: String(formData.get("batchId") ?? "") } });
  if (!batch || !(await canSeeProject(user, batch.projectId))) back("/", { error: "Not allowed." });
  const returnTo = batchPath(batch.projectId, batch.id);
  if (!canImport(user)) back(returnTo, { error: "Your role can view imports but not change them." });
  return { user, batch, returnTo };
}

export async function uploadBankStatement(formData: FormData) {
  const projectId = String(formData.get("projectId") ?? "");
  const user = await currentUser();
  if (!(await canSeeProject(user, projectId))) back("/", { error: "Not allowed." });
  const returnTo = listPath(projectId);
  if (!canImport(user)) back(returnTo, { error: "Your role can view imports but not upload files." });
  const account = await prisma.bankAccount.findFirst({ where: { id: String(formData.get("bankAccountId") ?? ""), projectId, deletedAt: null } });
  if (!account) back(returnTo, { error: "Choose the bank account this statement belongs to." });
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) back(returnTo, { error: "Choose a CSV or Excel (.xlsx) file to upload." });
  if (file.size > MAX_FILE_BYTES) back(returnTo, { error: "The file is larger than 5 MB. Split it into smaller periods." });
  const bytes = new Uint8Array(await file.arrayBuffer());
  let table: RawTable;
  try {
    table = await readTable(file.name, bytes);
  } catch (e) {
    if (e instanceof ImportFileError) back(returnTo, { error: e.message });
    throw e;
  }
  const layout = await guessLayout(table, account.id);
  const fileName = file.name.slice(0, 200);
  const batch = await prisma.importBatch.create({
    data: {
      projectId,
      kind: KIND,
      bankAccountId: account.id,
      fileName,
      fileBytes: file.size,
      fileSha256: createHash("sha256").update(bytes).digest("hex"),
      format: table.format,
      sheetName: table.sheetName,
      tableJson: JSON.stringify(table),
      headerRow: layout.headerRow,
      mappingJson: JSON.stringify(layout.mapping),
      dateOrder: layout.dateOrder,
      createdByUserId: user.id,
    },
  });
  await writeAudit(user, "IMPORT_FILE_UPLOADED", "ImportBatch", batch.id, projectId, null, {
    account: accountName(account),
    file: fileName,
    sha256: batch.fileSha256,
    linesInFile: table.rows.length,
  });
  revalidatePath(returnTo);
  redirect(batchPath(projectId, batch.id));
}

export async function setImportHeaderRow(formData: FormData) {
  const { batch, returnTo } = await loadBatch(formData);
  if (batch.status !== "DRAFT") back(returnTo, { error: "This upload is closed (imported or cancelled)." });
  const table = batchTable(batch);
  const row = Number(formData.get("headerRow")) - 1;
  if (!Number.isInteger(row) || row < 0 || row >= table.rows.length) back(returnTo, { error: "Pick a row of the file." });
  const layout = await guessLayout(table, batch.bankAccountId ?? "", row);
  await prisma.importBatch.update({
    where: { id: batch.id },
    data: { headerRow: row, mappingJson: JSON.stringify(layout.mapping), dateOrder: layout.dateOrder },
  });
  back(returnTo, { ok: `Headings now taken from row ${row + 1}. Check the column choices.` });
}

export async function updateImportMapping(formData: FormData) {
  const { batch, returnTo } = await loadBatch(formData);
  if (batch.status !== "DRAFT") back(returnTo, { error: "This upload is closed (imported or cancelled)." });
  const width = headersOf(batchTable(batch), batch.headerRow).length;
  const mapping: Mapping = {};
  for (const f of BANK_FIELDS) {
    const raw = String(formData.get(`col_${f.key}`) ?? "");
    const n = raw === "" ? null : Number(raw);
    mapping[f.key] = n !== null && Number.isInteger(n) && n >= 0 && n < width ? n : null;
  }
  const dateOrder = String(formData.get("dateOrder") ?? "") as DateOrder;
  const account = await prisma.bankAccount.findFirst({
    where: { id: String(formData.get("bankAccountId") ?? ""), projectId: batch.projectId, deletedAt: null },
  });
  if (!account) back(returnTo, { error: "Choose the bank account this statement belongs to." });
  await prisma.importBatch.update({
    where: { id: batch.id },
    data: {
      mappingJson: JSON.stringify(mapping),
      dateOrder: DATE_ORDERS.includes(dateOrder) ? dateOrder : batch.dateOrder,
      bankAccountId: account.id,
    },
  });
  back(returnTo, { ok: "Choices saved. The check below has been run again." });
}

export async function commitImport(formData: FormData) {
  const { user, batch, returnTo } = await loadBatch(formData);
  const today = todayIST();
  let result: { imported: number; skipped: number };
  try {
    // Everything is re-read and re-checked inside one transaction, so what is imported is exactly what passed the check.
    result = await prisma.$transaction(
      async (tx) => {
        const fresh = await tx.importBatch.findUnique({ where: { id: batch.id } });
        if (!fresh || fresh.status !== "DRAFT") throw new Refused("This upload has already been imported or cancelled.");
        const { check, chosen, others, headers, mapping } = await runBankCheck(fresh, today, tx);
        if (!chosen) throw new Refused("Choose the bank account this statement belongs to.");
        if (check.errors > 0) throw new Refused(`Import blocked: ${check.errors} ${check.errors === 1 ? "error" : "errors"} to fix first (listed below).`);
        if (check.toImport.length === 0) throw new Refused("Nothing new to import: every transaction in this file is already on file.");
        const otherAccounts = others.map((a) => ({ accountNo: a.accountNumber }));
        await tx.bankLine.createMany({
          data: check.toImport.map((r) => ({
            bankAccountId: chosen.id,
            txnDate: r.date,
            narration: r.narration,
            reference: r.reference,
            debitPaise: toDb(r.debit),
            creditPaise: toDb(r.credit),
            balancePaise: r.balance === null ? null : toDb(r.balance),
            counterpartyAccountNo: detectCounterparty(r.narration, r.reference, otherAccounts),
            source: fresh.format === "CSV" ? "CSV" : "EXCEL",
            importBatchId: fresh.id,
            sourceRow: r.rowNumber,
          })),
        });
        await tx.importBatch.update({
          where: { id: fresh.id },
          data: {
            status: "IMPORTED",
            tableJson: null, // the file's cells are not kept once imported
            importedAt: new Date(),
            closedByUserId: user.id,
            rowsRead: check.rows.length,
            rowsImported: check.toImport.length,
            rowsSkipped: check.duplicates.length,
            linesIgnored: check.ignoredLines,
            warnings: check.warnings,
            periodFrom: check.period?.from ?? null,
            periodTo: check.period?.to ?? null,
          },
        });
        const savedMapping = JSON.stringify(mappingToNames(headers, mapping));
        await tx.importTemplate.upsert({
          where: { kind_scopeId: { kind: KIND, scopeId: chosen.id } },
          create: { kind: KIND, scopeId: chosen.id, mappingJson: savedMapping, dateOrder: fresh.dateOrder, updatedByUserId: user.id },
          update: { mappingJson: savedMapping, dateOrder: fresh.dateOrder, updatedByUserId: user.id },
        });
        await tx.auditLog.create({
          data: auditEntry(user, "IMPORT_BANK_STATEMENT", "ImportBatch", fresh.id, fresh.projectId, null, {
            account: accountName(chosen),
            file: fresh.fileName,
            sha256: fresh.fileSha256,
            period: check.period ? `${formatDate(check.period.from)} to ${formatDate(check.period.to)}` : "-",
            rowsImported: check.toImport.length,
            rowsAlreadyOnFile: check.duplicates.length,
          }),
        });
        return { imported: check.toImport.length, skipped: check.duplicates.length };
      },
      { timeout: 30_000 },
    );
  } catch (e) {
    if (e instanceof Refused) back(returnTo, { error: e.message });
    throw e;
  }
  revalidatePath("/", "layout");
  back(returnTo, {
    ok: `Imported ${rows(result.imported)}.${result.skipped ? ` ${rows(result.skipped)} already on file ${result.skipped === 1 ? "was" : "were"} skipped.` : ""} Reconciliation now includes ${result.imported === 1 ? "it" : "them"}.`,
  });
}

export async function cancelImport(formData: FormData) {
  const { user, batch, returnTo } = await loadBatch(formData);
  if (batch.status !== "DRAFT") back(returnTo, { error: "Only an upload that has not been imported can be cancelled." });
  const res = await prisma.importBatch.updateMany({
    where: { id: batch.id, status: "DRAFT" },
    data: { status: "CANCELLED", tableJson: null, closedByUserId: user.id },
  });
  if (res.count === 1) await writeAudit(user, "IMPORT_CANCELLED", "ImportBatch", batch.id, batch.projectId, null, { file: batch.fileName });
  revalidatePath(listPath(batch.projectId));
  back(listPath(batch.projectId), { ok: `Upload of ${batch.fileName} cancelled. Nothing was imported and the file's contents were discarded.` });
}

export async function undoImport(formData: FormData) {
  const { user, batch, returnTo } = await loadBatch(formData);
  let removed: number;
  try {
    removed = await prisma.$transaction(async (tx) => {
      const fresh = await tx.importBatch.findUnique({ where: { id: batch.id } });
      if (!fresh || fresh.status !== "IMPORTED") throw new Refused("Only an imported file can be undone.");
      const lines = await tx.bankLine.findMany({
        where: { importBatchId: fresh.id, deletedAt: null },
        select: { txnDate: true, withdrawal: { select: { id: true, deletedAt: true } } },
      });
      const blockers = undoBlockers(
        lines.map((l) => ({ date: l.txnDate, withdrawalId: l.withdrawal && l.withdrawal.deletedAt === null ? l.withdrawal.id : null })),
        await lockedRanges(fresh.projectId, tx),
      );
      if (blockers.length > 0) throw new Refused(`This import cannot be undone: ${blockers.join(" ")}`);
      const now = new Date();
      const res = await tx.bankLine.updateMany({ where: { importBatchId: fresh.id, deletedAt: null }, data: { deletedAt: now } });
      await tx.importBatch.update({ where: { id: fresh.id }, data: { status: "UNDONE", undoneAt: now, closedByUserId: user.id } });
      await tx.auditLog.create({
        data: auditEntry(user, "IMPORT_UNDONE", "ImportBatch", fresh.id, fresh.projectId, { status: "imported" }, { status: "undone", file: fresh.fileName, rowsRemoved: res.count }),
      });
      return res.count;
    });
  } catch (e) {
    if (e instanceof Refused) back(returnTo, { error: e.message });
    throw e;
  }
  revalidatePath("/", "layout");
  back(returnTo, { ok: `Import undone: ${rows(removed)} taken out of reconciliation (kept as deleted records).` });
}
