/** Module 10 - activity (audit) log and personal-data access log. */
import { Badge } from "@/components/ui";
import { canViewAudit, visibleProjectIds } from "@/lib/access";
import { prisma } from "@/lib/db";
import { formatTimestampIST, todayIST } from "@/lib/dates";
import { currentUser, ROLE_LABEL } from "@/lib/session";
import type { Role } from "@/lib/session";
import { getRule } from "@/rules/gujarat";

const ACTION_LABEL: Record<string, string> = {
  FORM_STATUS_CHANGED: "Form status changed",
  QUARTER_SUBMITTED_AND_LOCKED: "Quarter marked submitted on portal and locked",
  PROFESSIONAL_ASSIGNED: "Professional assigned",
  FORM5_STATUS_CHANGED: "Form 5 status changed",
  IMPORT_FILE_UPLOADED: "File uploaded and checked (not imported yet)",
  IMPORT_BANK_STATEMENT: "Bank statement imported",
  IMPORT_CANCELLED: "Upload cancelled (nothing imported)",
  IMPORT_UNDONE: "Import undone",
  SEED: "Demo data loaded",
};
const PURPOSE_LABEL: Record<string, string> = {
  VIEW_BUYER_PII: "Viewed buyer PAN / phone / email",
  EXPORT_DATAPACK: "Downloaded data pack",
  EXPORT_SAMPLE_STATEMENT: "Downloaded sample bank statement (fictitious)",
};

function diff(before: string | null, after: string | null): string {
  const read = (v: string | null) => ((v ? JSON.parse(v) : null) ?? {}) as Record<string, unknown>; // older rows may hold the text "null"
  const b = read(before);
  const a = read(after);
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])];
  return keys
    .filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]) || k === "form" || k === "role")
    .map((k) => (k in b && JSON.stringify(b[k]) !== JSON.stringify(a[k]) ? `${k}: ${String(b[k] ?? "-")} → ${String(a[k] ?? "-")}` : `${k}: ${String(a[k] ?? "-")}`))
    .join(" · ");
}

export default async function AuditPage() {
  const user = await currentUser();
  if (!canViewAudit(user)) {
    return (
      <>
        <h1>Activity log</h1>
        <p>The activity log is not available for your role.</p>
      </>
    );
  }
  const projectIds = await visibleProjectIds(user);
  const [logs, users, projects] = await Promise.all([
    prisma.auditLog.findMany({
      where: user.role === "ADMIN" ? {} : { projectId: { in: projectIds } },
      orderBy: { at: "desc" },
      take: 200,
    }),
    prisma.user.findMany(),
    prisma.project.findMany({ select: { id: true, name: true } }),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const projectName = new Map(projects.map((p) => [p.id, p.name]));

  // Access log: admin sees all; a promoter sees access to their own firm's buyers and projects.
  const showAccess = user.role === "ADMIN" || user.role === "PROMOTER";
  let access: Awaited<ReturnType<typeof prisma.accessLog.findMany>> = [];
  if (showAccess) {
    const all = await prisma.accessLog.findMany({ orderBy: { at: "desc" }, take: 500 });
    if (user.role === "ADMIN") access = all;
    else {
      const buyers = await prisma.buyer.findMany({ where: { firmId: user.firmId ?? "-" }, select: { id: true } });
      const own = new Set([...buyers.map((b) => b.id), ...projectIds]);
      access = all.filter((x) => own.has(x.entityId));
    }
  }
  const retention = getRule("records.retention", todayIST()).value.years;

  return (
    <>
      <h1>Activity log</h1>
      <p className="muted">
        Every change is recorded with who made it and the value before and after. Nothing is hard-deleted: records are marked deleted and kept for{" "}
        {retention} years (placeholder setting in <code>rules/gujarat.ts</code>, to be confirmed). A quarter cannot be changed after it is marked submitted on the portal.
      </p>
      <div className="card table-wrap">
        <h2>Changes ({logs.length}{logs.length === 200 ? ", latest 200" : ""})</h2>
        <table>
          <thead>
            <tr><th>When (IST)</th><th>Who</th><th>What</th><th>Project</th><th>Change</th></tr>
          </thead>
          <tbody>
            {logs.map((l) => {
              const actor = l.actorUserId ? userById.get(l.actorUserId) : undefined;
              return (
                <tr key={l.id}>
                  <td className="date">{formatTimestampIST(l.at)}</td>
                  <td>
                    {actor?.name ?? "system"}
                    {actor ? <div className="muted">{ROLE_LABEL[actor.role as Role]}</div> : null}
                  </td>
                  <td>{ACTION_LABEL[l.action] ?? l.action}</td>
                  <td>{l.projectId ? projectName.get(l.projectId) ?? "-" : "-"}</td>
                  <td className="muted wrap-anywhere">{diff(l.before, l.after)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {showAccess ? (
        <div className="card table-wrap">
          <h2>Access to personal data and exports ({access.length})</h2>
          <p className="muted">Each time someone reveals a buyer&apos;s PAN, phone or email, or downloads a data pack or sample statement, it is recorded here.</p>
          {access.length === 0 ? (
            <p><Badge tone="neutral">No access recorded yet</Badge></p>
          ) : (
            <table>
              <thead>
                <tr><th>When (IST)</th><th>Who</th><th>What</th><th>Record</th></tr>
              </thead>
              <tbody>
                {access.map((x) => {
                  const actor = x.actorUserId ? userById.get(x.actorUserId) : undefined;
                  return (
                    <tr key={x.id}>
                      <td className="date">{formatTimestampIST(x.at)}</td>
                      <td>{actor?.name ?? "-"}</td>
                      <td>{PURPOSE_LABEL[x.purpose] ?? x.purpose}</td>
                      <td className="muted">
                        {x.entity === "Project" ? projectName.get(x.entityId) ?? x.entityId : `${x.entity} ${x.entityId.slice(-6)}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      ) : null}
    </>
  );
}
