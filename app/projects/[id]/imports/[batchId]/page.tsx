/** One uploaded bank statement: column choices, the check, then import, cancel or undo. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Flash, Money, ProjectNav, ProjectTitle, Tile, plural } from "@/components/ui";
import { canImport } from "@/lib/access";
import { prisma } from "@/lib/db";
import { formatDate, formatTimestampIST } from "@/lib/dates";
import { BANK_FIELDS, RowIssue, detectCounterparty, undoBlockers } from "@/lib/import/bank";
import { IMPORT_STATUS, accountLabel, accountName, lockedRanges, runBankCheck } from "@/lib/import/bank-batch";
import { DATE_ORDER_LABEL, DateOrder, cellText } from "@/lib/import/parse";
import { fromDb } from "@/lib/money";
import { SearchParams, param, projectHeader } from "@/lib/page-data";
import { cancelImport, commitImport, setImportHeaderRow, undoImport, updateImportMapping } from "../actions";

const ISSUES_SHOWN = 200;
const ROWS_SHOWN = 100;

/** 0 -> A, 25 -> Z, 26 -> AA (as Excel labels columns). */
function colLetter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function IssuesTable({ issues }: { issues: RowIssue[] }) {
  const ordered = [...issues].sort((a, b) => (a.level === b.level ? (a.rowNumber ?? 0) - (b.rowNumber ?? 0) : a.level === "ERROR" ? -1 : 1));
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr><th className="num">Row</th><th>Type</th><th>Column</th><th>Value in file</th><th>Problem</th></tr>
        </thead>
        <tbody>
          {ordered.slice(0, ISSUES_SHOWN).map((x, k) => (
            <tr key={k}>
              <td className="num">{x.rowNumber ?? "-"}</td>
              <td><Badge tone={x.level === "ERROR" ? "critical" : "warning"}>{x.level === "ERROR" ? "error" : "warning"}</Badge></td>
              <td>{x.column ?? "-"}</td>
              <td className="wrap-anywhere">{x.value ? <code>{x.value}</code> : <span className="muted">-</span>}</td>
              <td>{x.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {ordered.length > ISSUES_SHOWN ? <p className="muted">and {ordered.length - ISSUES_SHOWN} more (errors are listed first).</p> : null}
    </div>
  );
}

export default async function ImportBatchPage({ params, searchParams }: { params: Promise<{ id: string; batchId: string }>; searchParams: SearchParams }) {
  const { id, batchId } = await params;
  const sp = await searchParams;
  const { user, today, project } = await projectHeader(id);
  const batch = await prisma.importBatch.findFirst({ where: { id: batchId, projectId: id } });
  if (!batch) notFound();
  const users = new Map((await prisma.user.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const mayChange = canImport(user);
  const account = project.bankAccounts.find((a) => a.id === batch.bankAccountId) ?? null;
  const byAccountNo = new Map(project.bankAccounts.map((a) => [a.accountNumber, a]));
  const status = IMPORT_STATUS[batch.status] ?? { label: batch.status, tone: "neutral" as const };

  const header = (
    <>
      <ProjectTitle name={project.name} regNo={project.regNo} firm={project.firm.name} district={project.district} />
      <ProjectNav projectId={id} active="imports" />
      <Flash error={param(sp, "error")} ok={param(sp, "ok")} />
      <p><Link href={`/projects/${id}/imports`}>← All uploads</Link></p>
      <div className="card">
        <h2>
          {batch.fileName} <Badge tone={status.tone}>{status.label}</Badge>
        </h2>
        <div className="muted">
          {account ? accountName(account) : "no account chosen"} · {batch.format === "CSV" ? "CSV" : `Excel${batch.sheetName ? `, sheet "${batch.sheetName}"` : ""}`} ·{" "}
          {Math.max(1, Math.round(batch.fileBytes / 1024))} KB · uploaded {formatTimestampIST(batch.createdAt)} by {users.get(batch.createdByUserId) ?? "-"}
        </div>
        <div className="muted wrap-anywhere">
          SHA-256 <code>{batch.fileSha256}</code> (fingerprint of the exact file, recorded in the activity log)
        </div>
      </div>
    </>
  );

  // ---------- closed: imported, undone or cancelled ----------
  if (batch.status !== "DRAFT") {
    const lines = await prisma.bankLine.findMany({
      where: { importBatchId: batch.id },
      orderBy: [{ txnDate: "asc" }, { sourceRow: "asc" }],
      include: { withdrawal: true },
    });
    const blockers =
      batch.status === "IMPORTED"
        ? undoBlockers(
            lines.filter((l) => l.deletedAt === null).map((l) => ({ date: l.txnDate, withdrawalId: l.withdrawal && l.withdrawal.deletedAt === null ? l.withdrawal.id : null })),
            await lockedRanges(id),
          )
        : [];
    return (
      <>
        {header}
        {batch.status === "CANCELLED" ? (
          <p>Cancelled{batch.closedByUserId ? ` by ${users.get(batch.closedByUserId) ?? "-"}` : ""}. Nothing was imported and the file&apos;s contents were discarded.</p>
        ) : (
          <>
            <div className="kpis">
              <Tile label="Rows imported" value={batch.rowsImported} sub={batch.periodFrom && batch.periodTo ? `${formatDate(batch.periodFrom)} to ${formatDate(batch.periodTo)}` : undefined} />
              <Tile label="Already on file, skipped" value={batch.rowsSkipped} />
              <Tile label="Lines ignored" value={batch.linesIgnored} sub="blank, total and balance lines" />
              <Tile label="Warnings at import" value={batch.warnings} />
            </div>
            {batch.status === "UNDONE" ? (
              <p>
                <Badge tone="neutral">undone</Badge> {batch.undoneAt ? formatTimestampIST(batch.undoneAt) : ""} by {users.get(batch.closedByUserId ?? "") ?? "-"}. These rows no
                longer count in reconciliation; they are kept as deleted records.
              </p>
            ) : mayChange ? (
              <div className="card">
                <h2>Undo this import</h2>
                {blockers.length === 0 ? (
                  <form action={undoImport} className="inline">
                    <input type="hidden" name="batchId" value={batch.id} />
                    <button type="submit" className="secondary">Undo: take {plural(lines.length, "row")} out of reconciliation</button>
                  </form>
                ) : (
                  <ul className="warn-list">
                    {blockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                )}
                <p className="muted" style={{ marginTop: 8 }}>
                  Undo removes every row this file added (they are kept as deleted records). It is not possible once a row falls in a locked quarter or a withdrawal
                  record points to it.
                </p>
              </div>
            ) : null}
            <div className="card table-wrap">
              <h2>Rows this file added ({lines.length})</h2>
              <table>
                <thead>
                  <tr><th className="num">Row in file</th><th>Date</th><th>Narration</th><th>Reference</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance per bank</th><th>Transfer with</th></tr>
                </thead>
                <tbody>
                  {lines.slice(0, ROWS_SHOWN).map((l) => {
                    const other = l.counterpartyAccountNo ? byAccountNo.get(l.counterpartyAccountNo) : undefined;
                    return (
                      <tr key={l.id}>
                        <td className="num">{l.sourceRow ?? "-"}</td>
                        <td className="date">{formatDate(l.txnDate)}</td>
                        <td>{l.narration}</td>
                        <td className="wrap-anywhere">{l.reference ?? "-"}</td>
                        <td className="num">{l.debitPaise ? <Money p={fromDb(l.debitPaise)} /> : ""}</td>
                        <td className="num">{l.creditPaise ? <Money p={fromDb(l.creditPaise)} /> : ""}</td>
                        <td className="num">{l.balancePaise === null ? "-" : <Money p={fromDb(l.balancePaise)} />}</td>
                        <td>{other ? accountLabel(other) : "-"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {lines.length > ROWS_SHOWN ? <p className="muted">Showing the first {ROWS_SHOWN} of {lines.length}.</p> : null}
            </div>
          </>
        )}
      </>
    );
  }

  // ---------- open (DRAFT): choose columns, check, import ----------
  const { table, headers, mapping, check, accounts, chosen, others } = await runBankCheck(batch, today);
  const sameFile = await prisma.importBatch.findFirst({
    where: { id: { not: batch.id }, fileSha256: batch.fileSha256, status: "IMPORTED", bankAccountId: batch.bankAccountId },
  });
  const firstValues = (c: number | null) =>
    c === null
      ? ""
      : table.rows
          .slice(batch.headerRow + 1)
          .map((r) => cellText(r[c] ?? null))
          .filter((v) => v !== "")
          .slice(0, 3)
          .join(" · ");
  const previewFrom = Math.max(0, batch.headerRow - 2);
  const preview = table.rows.slice(previewFrom, batch.headerRow + 6);
  const otherAccounts = others.map((a) => ({ accountNo: a.accountNumber }));

  return (
    <>
      {header}

      <div className="card">
        <h2>1. Check the columns</h2>
        {mayChange ? (
          <form action={setImportHeaderRow} className="form-row">
            <input type="hidden" name="batchId" value={batch.id} />
            <label className="field">
              Column headings are in row
              <select name="headerRow" defaultValue={batch.headerRow + 1}>
                {table.rows.slice(0, 40).map((r, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}: {r.map(cellText).filter((t) => t !== "").join(" | ").slice(0, 70) || "(blank)"}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="secondary">Use this row</button>
          </form>
        ) : null}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="num">Row</th>
                {headers.map((_, i) => (
                  <th key={i}>{colLetter(i)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.map((r, k) => {
                const rowIndex = previewFrom + k;
                return (
                  <tr key={rowIndex} className={rowIndex === batch.headerRow ? "header-row" : undefined}>
                    <td className="num">{rowIndex + 1}</td>
                    {headers.map((_, i) => (
                      <td key={i}>{cellText(r[i] ?? null)}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted">The first lines of the file; the highlighted row is read as the column headings.</p>
        </div>

        <form action={updateImportMapping}>
          <input type="hidden" name="batchId" value={batch.id} />
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Field</th><th>Column in your file</th><th>First values in that column</th></tr>
              </thead>
              <tbody>
                {BANK_FIELDS.map((f) => (
                  <tr key={f.key}>
                    <td>
                      {f.label}
                      {f.required ? <span className="muted"> (required)</span> : null}
                      {f.hint ? <div className="muted">{f.hint}</div> : null}
                    </td>
                    <td>
                      <select name={`col_${f.key}`} defaultValue={mapping[f.key] ?? ""} disabled={!mayChange}>
                        <option value="">- not used -</option>
                        {headers.map((h, i) => (
                          <option key={i} value={i}>
                            {colLetter(i)} · {h}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="muted">{firstValues(mapping[f.key] ?? null)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="form-row">
            <label className="field">
              Dates are written as
              <select name="dateOrder" defaultValue={batch.dateOrder} disabled={!mayChange}>
                {(Object.keys(DATE_ORDER_LABEL) as DateOrder[]).map((k) => (
                  <option key={k} value={k}>
                    {DATE_ORDER_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Statement of account
              <select name="bankAccountId" defaultValue={batch.bankAccountId ?? ""} disabled={!mayChange}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountName(a)}
                  </option>
                ))}
              </select>
            </label>
            {mayChange ? <button type="submit">Save and check again</button> : null}
          </div>
        </form>
      </div>

      <div className="card">
        <h2>2. Check result</h2>
        <div className="kpis">
          <Tile label="Transactions read" value={check.rows.length} sub={check.period ? `${formatDate(check.period.from)} to ${formatDate(check.period.to)}` : undefined} />
          <Tile
            label="New, to be imported"
            value={check.toImport.length}
            sub={check.toImport.length ? <>credits <Money p={check.totals.credit} /> · debits <Money p={check.totals.debit} /></> : undefined}
          />
          <Tile label="Already on file, skipped" value={check.duplicates.length} />
          <Tile label="Lines ignored" value={check.ignoredLines} sub="blank, total and balance lines" />
          <Tile label="Errors" value={check.errors === 0 ? <Badge tone="good">none</Badge> : <Badge tone="critical">{check.errors}</Badge>} sub={check.errors ? "import is blocked" : undefined} />
          <Tile label="Warnings" value={check.warnings} sub="do not block" />
        </div>
        {check.newestFirst ? <p className="muted">The file lists the newest transactions first; they are read in date order.</p> : null}
        {sameFile ? (
          <p>
            <Badge tone="warning">same file</Badge> This exact file was imported on {formatTimestampIST(sameFile.importedAt ?? sameFile.createdAt)}. Rows already on file are
            skipped in any case.
          </p>
        ) : null}
        {check.issues.length > 0 ? <IssuesTable issues={check.issues} /> : <p><Badge tone="good">No errors or warnings</Badge></p>}
      </div>

      {check.toImport.length > 0 ? (
        <div className="card table-wrap">
          <h2>3. New rows ({check.toImport.length})</h2>
          <table>
            <thead>
              <tr><th className="num">Row in file</th><th>Date</th><th>Narration</th><th>Reference</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance per bank</th><th>Transfer with</th></tr>
            </thead>
            <tbody>
              {check.toImport.slice(0, ROWS_SHOWN).map((r) => {
                const cp = detectCounterparty(r.narration, r.reference, otherAccounts);
                const other = cp ? byAccountNo.get(cp) : undefined;
                return (
                  <tr key={r.rowNumber}>
                    <td className="num">{r.rowNumber}</td>
                    <td className="date">{formatDate(r.date)}</td>
                    <td>{r.narration}</td>
                    <td className="wrap-anywhere">{r.reference ?? "-"}</td>
                    <td className="num">{r.debit ? <Money p={r.debit} /> : ""}</td>
                    <td className="num">{r.credit ? <Money p={r.credit} /> : ""}</td>
                    <td className="num">{r.balance === null ? "-" : <Money p={r.balance} />}</td>
                    <td>{other ? accountLabel(other) : "-"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {check.toImport.length > ROWS_SHOWN ? <p className="muted">Showing the first {ROWS_SHOWN} of {check.toImport.length}.</p> : null}
        </div>
      ) : null}

      {mayChange ? (
        <div className="card">
          <h2>{check.toImport.length > 0 ? "4. Import" : "Import"}</h2>
          {check.canImport && chosen ? (
            <form action={commitImport} className="inline">
              <input type="hidden" name="batchId" value={batch.id} />
              <button type="submit">
                Import {plural(check.toImport.length, "row")} into the {accountLabel(chosen)}
              </button>
            </form>
          ) : (
            <p>
              <Badge tone="critical">import blocked</Badge>{" "}
              {check.errors > 0
                ? `Fix the ${plural(check.errors, "error")} listed above: change the column choices, or correct the file and upload it again.`
                : "Nothing new to import: every transaction in this file is already on file."}
            </p>
          )}{" "}
          <form action={cancelImport} className="inline">
            <input type="hidden" name="batchId" value={batch.id} />
            <button type="submit" className="secondary">Cancel this upload</button>
          </form>
          <p className="muted" style={{ marginTop: 8 }}>
            Imported rows go into reconciliation straight away. The whole import can be undone later, unless its rows fall in a locked quarter.
          </p>
        </div>
      ) : null}
    </>
  );
}
