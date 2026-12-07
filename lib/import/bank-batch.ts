/**
 * Database side of a bank statement import (server only): loads what the check needs
 * for an uploaded file and runs it. The check itself is in ./bank.ts (no database).
 */
import type { Tone } from "@/components/ui";
import type { ImportBatch, Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { ISODate } from "@/lib/dates";
import { QuarterNo, quarterLabel } from "@/lib/fy";
import { fromDb } from "@/lib/money";
import { ACCOUNT_SHORT_LABEL } from "@/lib/project-data";
import type { AccountType } from "@/lib/reconcile";
import { AccountRef, LockedRange, checkBankStatement, maskAccount } from "./bank";
import { Mapping, headersOf } from "./mapping";
import type { DateOrder } from "./parse";
import type { RawTable } from "./table";

export const IMPORT_STATUS: Record<string, { label: string; tone: Tone }> = {
  DRAFT: { label: "checked, not imported", tone: "warning" },
  IMPORTED: { label: "imported", tone: "good" },
  CANCELLED: { label: "cancelled", tone: "neutral" },
  UNDONE: { label: "undone", tone: "neutral" },
};

export const accountLabel = (a: { type: string }) => ACCOUNT_SHORT_LABEL[a.type as AccountType] ?? a.type;
export const accountRef = (a: { type: string; accountNumber: string }): AccountRef => ({ accountNo: a.accountNumber, label: accountLabel(a) });
/** "Collection a/c · Demo Bank Ltd ·…0117" */
export const accountName = (a: { type: string; bankName: string; accountNumber: string }) =>
  `${accountLabel(a)} · ${a.bankName} · ${maskAccount(a.accountNumber)}`;

/** Quarters marked submitted on the portal: nothing may be added to or removed from them. */
export async function lockedRanges(projectId: string, db: Prisma.TransactionClient = prisma): Promise<LockedRange[]> {
  const quarters = await db.quarter.findMany({ where: { projectId, lockedAt: { not: null } }, orderBy: { startDate: "asc" } });
  return quarters.map((q) => ({ start: q.startDate, end: q.endDate, label: quarterLabel({ fyStartYear: q.fyStartYear, q: q.q as QuarterNo }) }));
}

export function batchTable(batch: ImportBatch): RawTable {
  if (batch.tableJson === null) throw new Error("This upload no longer has its file contents (it was imported or cancelled).");
  return JSON.parse(batch.tableJson) as RawTable;
}

/** Runs the strict check on a DRAFT upload against what is on file now (pass the transaction when importing). */
export async function runBankCheck(batch: ImportBatch, today: ISODate, db: Prisma.TransactionClient = prisma) {
  const table = batchTable(batch);
  const headers = headersOf(table, batch.headerRow);
  const mapping = JSON.parse(batch.mappingJson) as Mapping;
  const accounts = await db.bankAccount.findMany({ where: { projectId: batch.projectId, deletedAt: null }, orderBy: { type: "asc" } });
  const chosen = accounts.find((a) => a.id === batch.bankAccountId) ?? null;
  const others = accounts.filter((a) => a.id !== batch.bankAccountId);
  const existing = chosen
    ? await db.bankLine.findMany({
        where: { bankAccountId: chosen.id, deletedAt: null },
        select: { txnDate: true, debitPaise: true, creditPaise: true, narration: true, reference: true },
      })
    : [];
  const check = checkBankStatement(table, batch.headerRow, headers, mapping, {
    dateOrder: batch.dateOrder as DateOrder,
    today,
    existing: existing.map((l) => ({ date: l.txnDate, debit: fromDb(l.debitPaise), credit: fromDb(l.creditPaise), narration: l.narration, reference: l.reference })),
    locked: await lockedRanges(batch.projectId, db),
    account: chosen ? { chosen: accountRef(chosen), others: others.map(accountRef) } : undefined,
  });
  return { table, headers, mapping, check, accounts, chosen, others };
}
