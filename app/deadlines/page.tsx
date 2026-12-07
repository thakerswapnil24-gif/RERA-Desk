/** Module 6 - deadlines across all projects. */
import Link from "next/link";
import { Badge, DaysLeft, DeadlineBadge, RulesUsed } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { isOpen } from "@/lib/deadlines";
import { formatINR } from "@/lib/money";
import { SearchParams, param, portfolio } from "@/lib/page-data";

export default async function DeadlinesPage({ searchParams }: { searchParams: SearchParams }) {
  const show = param(await searchParams, "show") === "all" ? "all" : "open";
  const { rows } = await portfolio();
  const list = rows
    .flatMap((r) => r.a.deadlines.map((d) => ({ d, b: r.b })))
    .filter((x) => show === "all" || isOpen(x.d))
    .sort((x, y) => (x.d.dueOn < y.d.dueOn ? -1 : 1));
  const refs = [...new Set(list.flatMap((x) => x.d.ruleRefs))];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Deadlines</h1>
          <div className="muted">QPR windows, late fees, Form 5 and registration validity across your projects.</div>
        </div>
        <div className="pill-row">
          <Link href="/deadlines" className={show === "open" ? "active" : ""}>
            Needs action
          </Link>
          <Link href="/deadlines?show=all" className={show === "all" ? "active" : ""}>
            All (including done)
          </Link>
        </div>
      </div>
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Due</th>
              <th>Days left</th>
              <th>Project</th>
              <th>Deadline</th>
              <th>Status</th>
              <th>Late fee (estimate)</th>
              <th>Alerts</th>
            </tr>
          </thead>
          <tbody>
            {list.map(({ d, b }) => (
              <tr key={d.id}>
                <td className="date">{formatDate(d.dueOn)}</td>
                <td>
                  <DaysLeft d={d} />
                </td>
                <td>
                  <Link href={d.kind === "QPR" ? `/projects/${b.id}/tracker` : `/projects/${b.id}`}>{b.name}</Link>
                </td>
                <td>
                  <strong>{d.title}</strong>
                  <div className="muted">{d.detail}</div>
                </td>
                <td>
                  <DeadlineBadge d={d} />
                </td>
                <td>
                  {d.lateFee ? (
                    <>
                      {d.lateFee.exactPaise !== null ? formatINR(d.lateFee.exactPaise) : `${formatINR(d.lateFee.minPaise)} to ${formatINR(d.lateFee.maxPaise)}`}
                      <div className="muted">
                        {d.lateFee.daysLate} days late{d.lateFee.accruing ? ", still accruing" : ""}. {d.lateFee.note}
                      </div>
                    </>
                  ) : (
                    <span className="muted">-</span>
                  )}
                </td>
                <td>
                  {d.alerts.map((a) => (
                    <div key={a.daysBefore} className="muted">
                      T-{a.daysBefore}:{" "}
                      {a.state === "TRIGGERED" ? (
                        <Badge tone="info">shown {formatDate(a.date)}</Badge>
                      ) : a.state === "SCHEDULED" ? (
                        `on ${formatDate(a.date)}`
                      ) : (
                        "not needed"
                      )}
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 ? <p>Nothing needs action.</p> : null}
      </div>
      <RulesUsed refs={refs} />
    </>
  );
}
