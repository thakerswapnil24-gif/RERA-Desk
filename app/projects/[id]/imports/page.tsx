/** Phase 1 - imports for one project: upload a bank statement, see every upload and its result. */
import Link from "next/link";
import { Badge, Flash, ProjectNav, ProjectTitle } from "@/components/ui";
import { canImport } from "@/lib/access";
import { prisma } from "@/lib/db";
import { formatDate, formatTimestampIST } from "@/lib/dates";
import { IMPORT_STATUS, accountLabel, accountName } from "@/lib/import/bank-batch";
import { MAX_FILE_BYTES, MAX_ROWS } from "@/lib/import/table";
import { SearchParams, param, projectHeader } from "@/lib/page-data";
import { uploadBankStatement } from "./actions";

export default async function ImportsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { user, project } = await projectHeader(id);
  const [batches, users] = await Promise.all([
    prisma.importBatch.findMany({ where: { projectId: id }, orderBy: { createdAt: "desc" }, take: 100, include: { bankAccount: true } }),
    prisma.user.findMany({ select: { id: true, name: true } }),
  ]);
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const mayImport = canImport(user);
  const collection = project.bankAccounts.find((a) => a.type === "COLLECTION");

  return (
    <>
      <ProjectTitle name={project.name} regNo={project.regNo} firm={project.firm.name} district={project.district} />
      <ProjectNav projectId={id} active="imports" />
      <Flash error={param(sp, "error")} ok={param(sp, "ok")} />

      {mayImport ? (
        <div className="card">
          <h2>Import a bank statement</h2>
          <form action={uploadBankStatement} className="form-row">
            <input type="hidden" name="projectId" value={id} />
            <label className="field">
              Account
              <select name="bankAccountId" defaultValue={collection?.id} required>
                {project.bankAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountName(a)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Statement file
              <input type="file" name="file" accept=".csv,.txt,.xlsx" required />
            </label>
            <button type="submit">Upload and check</button>
          </form>
          <p className="muted">
            CSV or Excel (.xlsx), up to {MAX_FILE_BYTES / (1024 * 1024)} MB and {MAX_ROWS.toLocaleString("en-IN")} rows. Nothing is added until you have reviewed the
            check and pressed Import. Old .xls files: save as .xlsx first. PDF statements are not read.
          </p>
          {collection ? (
            <p>
              No statement to hand? Try a fictitious sample of this project&apos;s collection account:{" "}
              <a href={`/projects/${id}/imports/sample?kind=clean`}>sample statement (Excel)</a> ·{" "}
              <a href={`/projects/${id}/imports/sample?kind=mistakes`}>sample with mistakes (CSV)</a>. Downloads are recorded in the activity log.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="muted">Your role can see what was imported but cannot upload files.</p>
      )}

      <div className="card table-wrap">
        <h2>Uploads ({batches.length})</h2>
        {batches.length === 0 ? (
          <p className="muted">Nothing uploaded yet. The bank lines in reconciliation so far are demo data.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Uploaded (IST)</th><th>Account</th><th>File</th><th>Statement period</th>
                <th className="num">Rows added</th><th className="num">Already on file</th><th>By</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => {
                const closed = b.status === "IMPORTED" || b.status === "UNDONE";
                return (
                  <tr key={b.id}>
                    <td className="date">{formatTimestampIST(b.createdAt)}</td>
                    <td>{b.bankAccount ? accountLabel(b.bankAccount) : "-"}</td>
                    <td className="wrap-anywhere"><Link href={`/projects/${id}/imports/${b.id}`}>{b.fileName}</Link></td>
                    <td className="date">{b.periodFrom && b.periodTo ? `${formatDate(b.periodFrom)} to ${formatDate(b.periodTo)}` : "-"}</td>
                    <td className="num">{closed ? b.rowsImported : "-"}</td>
                    <td className="num">{closed ? b.rowsSkipped : "-"}</td>
                    <td>{userName.get(b.createdByUserId) ?? "-"}</td>
                    <td><Badge tone={IMPORT_STATUS[b.status]?.tone ?? "neutral"}>{IMPORT_STATUS[b.status]?.label ?? b.status}</Badge></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <details className="card">
        <summary>How the check works</summary>
        <ul className="warn-list" style={{ marginTop: 8 }}>
          <li>The column headings are found in the first 40 lines and the columns matched by name. You confirm them; your choices are remembered for that account.</li>
          <li>Every transaction row needs a real date (not in the future) and either a debit or a credit. <strong>Any error blocks the whole import</strong>: correct the file and upload it again.</li>
          <li>Rows already on file for the account (same date, amounts, narration and reference) are skipped, so overlapping statements can be uploaded. A row with the same date and amount but different text is imported with a warning.</li>
          <li>New rows dated in a quarter marked submitted on the portal are refused.</li>
          <li>If a balance column is chosen, each row&apos;s balance must follow from the row before it; a break usually means a row is missing.</li>
          <li>If the top of the file shows another of this project&apos;s account numbers, the import is refused as the wrong account.</li>
          <li>Totals, opening and closing balance lines and blank lines are ignored.</li>
          <li>Transfers between this project&apos;s accounts (sweeps) are recognised only when the narration or reference shows the other account&apos;s number, in full or masked with at least its last 4 digits.</li>
          <li>An import can be undone as a whole unless its rows fall in a locked quarter or a withdrawal record points to them. Undone rows are kept as deleted records.</li>
        </ul>
      </details>
    </>
  );
}
