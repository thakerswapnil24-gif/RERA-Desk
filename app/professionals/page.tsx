/** Module 7 - professional panel: who works on which project, what is open, fees owed. */
import Link from "next/link";
import { Badge, Money } from "@/components/ui";
import { visibleProjectIds } from "@/lib/access";
import { prisma } from "@/lib/db";
import { endOfMonthAfter, formatDate, todayIST } from "@/lib/dates";
import { QuarterNo, fyEnd, fyLabel, quarterLabel } from "@/lib/fy";
import { Paise, fromDb, sum } from "@/lib/money";
import { currentUser } from "@/lib/session";
import { formInfo, getRule } from "@/rules/gujarat";

const TYPE_LABEL: Record<string, string> = { CA: "Chartered Accountant", ARCHITECT: "Architect", ENGINEER: "Engineer" };
const OPEN = ["NOT_STARTED", "DATA_SHARED"];

export default async function ProfessionalsPage() {
  const user = await currentUser();
  const today = todayIST();
  const projectIds = await visibleProjectIds(user);
  const pros = await prisma.professional.findMany({
    where: { deletedAt: null, ...(user.role === "PROFESSIONAL" ? { id: user.professionalId ?? "-" } : {}) },
    orderBy: [{ type: "asc" }, { name: "asc" }],
    include: {
      assignments: {
        where: { deletedAt: null, quarter: { projectId: { in: projectIds } } },
        include: { quarter: { include: { project: true, formStatuses: true } } },
      },
      audits: { where: { projectId: { in: projectIds } }, include: { project: true } },
    },
  });

  const rows = pros.map((p) => {
    const openItems: { project: string; projectId: string; what: string; due: string; late: boolean }[] = [];
    for (const a of p.assignments) {
      const q = a.quarter;
      if (q.lockedAt) continue;
      for (const fs of q.formStatuses) {
        if (formInfo(fs.form as never, q.endDate).issuedBy !== a.role || !OPEN.includes(fs.status)) continue;
        openItems.push({
          project: q.project.name,
          projectId: q.projectId,
          what: `${fs.form.replace("FORM_", "Form ")} for ${quarterLabel({ fyStartYear: q.fyStartYear, q: q.q as QuarterNo })}`,
          due: a.dueDate,
          late: a.dueDate < today,
        });
      }
    }
    for (const au of p.audits) {
      if (OPEN.includes(au.status)) {
        const end = fyEnd(au.fyStartYear);
        const due = endOfMonthAfter(end, getRule("form5.due", end).value.monthsAfterFyEnd);
        openItems.push({ project: au.project.name, projectId: au.projectId, what: `Form 5 for FY${fyLabel(au.fyStartYear)}`, due, late: due < today });
      }
    }
    const billed: Paise = sum(p.assignments.map((a) => fromDb(a.feePaise))) + sum(p.audits.map((a) => fromDb(a.feePaise)));
    const paid: Paise = sum(p.assignments.map((a) => fromDb(a.feePaidPaise))) + sum(p.audits.map((a) => fromDb(a.feePaidPaise)));
    const projects = [...new Map([...p.assignments.map((a) => [a.quarter.projectId, a.quarter.project.name] as const), ...p.audits.map((a) => [a.projectId, a.project.name] as const)]).entries()];
    return { p, openItems, billed, paid, projects };
  });
  const visible = rows.filter((r) => r.projects.length > 0 || user.role === "ADMIN");

  return (
    <>
      <h1>Professional panel</h1>
      <p className="muted">
        Certifying professionals by project. Open items are forms in &quot;not started&quot; or &quot;data shared&quot; for quarters that are not yet locked.
        {user.role === "PROFESSIONAL" ? " You see only your own record and the projects you are assigned to." : ""}
      </p>
      <div className="card table-wrap">
        <table>
          <thead>
            <tr><th>Professional</th><th>Type</th><th>Projects</th><th>Open items</th><th className="num">Fees billed</th><th className="num">Paid</th><th className="num">Owed</th></tr>
          </thead>
          <tbody>
            {visible.map(({ p, openItems, billed, paid, projects }) => (
              <tr key={p.id}>
                <td>
                  <strong>{p.name}</strong>
                  <div className="muted">{p.firmName} · reg. {p.membershipNo}</div>
                </td>
                <td>{TYPE_LABEL[p.type] ?? p.type}</td>
                <td>
                  {projects.length === 0 ? <span className="muted">none</span> : projects.map(([id, name]) => (
                    <div key={id}><Link href={`/projects/${id}/tracker`}>{name}</Link></div>
                  ))}
                </td>
                <td>
                  {openItems.length === 0 ? <Badge tone="good">Nothing open</Badge> : (
                    <ul className="warn-list">
                      {openItems.map((o, i) => (
                        <li key={i}>
                          {o.project}: {o.what}
                          {o.due ? <span className="muted"> · due {formatDate(o.due)}</span> : null}{" "}
                          {o.late ? <Badge tone="critical">late</Badge> : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td className="num"><Money p={billed} /></td>
                <td className="num"><Money p={paid} /></td>
                <td className="num">{billed - paid > 0 ? <Money p={billed - paid} /> : <span className="muted">-</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">Fees are recorded for tracking only. Professional contact details are kept on file but not shown here.</p>
    </>
  );
}
