/** Module 9 - portfolio dashboard. */
import Link from "next/link";
import { Badge, DaysLeft, Flash, Money, RulesUsed, Tile, severityTone } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { isOpen } from "@/lib/deadlines";
import { SearchParams, param, portfolio } from "@/lib/page-data";
import { formatINRShort } from "@/lib/money";

export default async function Dashboard({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { user, rows } = await portfolio();
  const open = rows.flatMap((r) => r.a.deadlines.filter(isOpen).map((d) => ({ d, b: r.b }))).sort((x, y) => (x.d.dueOn < y.d.dueOn ? -1 : 1));
  const next = open.find((x) => x.d.status !== "OVERDUE") ?? null;
  const overdue = open.filter((x) => x.d.status === "OVERDUE").length;
  const flags = rows.reduce((s, r) => s + r.a.recon.result.flags.length, 0);
  const high = rows.reduce((s, r) => s + r.a.issues.high, 0);
  const exceeding = rows.reduce((s, r) => s + r.a.issues.exceeding, 0);
  const alerts = rows.flatMap((r) => r.a.alerts.map((al) => ({ al, b: r.b }))).sort((x, y) => x.al.daysLeft - y.al.daysLeft);
  const units = rows.reduce((s, r) => s + r.a.collections.units, 0);
  const booked = rows.reduce((s, r) => s + r.a.collections.booked, 0);
  const rulesUsed = [...new Set(rows.flatMap((r) => r.a.rulesUsed))];

  return (
    <>
      <Flash error={param(sp, "error")} ok={param(sp, "ok")} />
      <div className="page-head">
        <div>
          <h1>Portfolio dashboard</h1>
          <div className="muted">
            {rows.length} project{rows.length === 1 ? "" : "s"} visible to {user.name}
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="card">No projects are assigned to you yet.</div>
      ) : (
        <>
          <div className="kpis">
            <Tile label="Projects" value={rows.length} sub={`${units} units, ${booked} booked`} />
            <Tile
              label="Next deadline"
              value={next ? (next.d.daysLeft === 0 ? "Today" : `${next.d.daysLeft} days`) : "-"}
              sub={next ? `${next.d.title} · ${next.b.name} · ${formatDate(next.d.dueOn)}` : "Nothing upcoming"}
            />
            <Tile label="Overdue filings" value={overdue} sub="QPR, Form 5 or registration" />
            <Tile label="Reconciliation flags" value={flags} sub={`${high} high priority`} />
            <Tile label="Withdrawals above headroom" value={exceeding} sub="on the primary basis" />
          </div>

          <div className="card">
            <h2>Projects</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Project</th>
                    <th>Next deadline</th>
                    <th>Days left</th>
                    <th>Quarter status</th>
                    <th>Reconciliation gaps</th>
                    <th className="num">Withdrawal headroom</th>
                    <th className="num">Open issues</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ b, a }) => {
                    const q = a.activeQuarter;
                    const sev = (["HIGH", "MEDIUM", "LOW"] as const).map((s) => [s, a.recon.result.flags.filter((f) => f.severity === s).length] as const);
                    const gapAmount = a.recon.result.flags.filter((f) => f.code === "UNMATCHED_RECEIPT" || f.code === "UNIDENTIFIED_CREDIT").reduce((s, f) => s + (f.amount ?? 0), 0);
                    const head = a.current.primaryResult;
                    return (
                      <tr key={b.id}>
                        <td>
                          <Link href={`/projects/${b.id}`}>
                            <strong>{b.name}</strong>
                          </Link>
                          <div className="muted">
                            {b.firm.name} · {b.district}
                          </div>
                        </td>
                        <td>
                          {a.next ? (
                            <>
                              {a.next.title}
                              <div className="muted">{formatDate(a.next.dueOn)}</div>
                            </>
                          ) : (
                            "-"
                          )}
                        </td>
                        <td>{a.next ? <DaysLeft d={a.next} /> : "-"}</td>
                        <td>
                          {q ? (
                            <>
                              <Link href={`/projects/${b.id}/tracker`}>{q.label}</Link>
                              <div className="muted">
                                {q.status === "SUBMITTED_ON_PORTAL"
                                  ? `Submitted ${formatDate(q.submittedOn)} · locked`
                                  : `${q.uploadedCount}/${q.forms.length} forms uploaded`}
                              </div>
                            </>
                          ) : (
                            "-"
                          )}
                        </td>
                        <td>
                          <Link href={`/projects/${b.id}/reconciliation`}>
                            {sev.every(([, n]) => n === 0) ? (
                              <Badge tone="good">No gaps</Badge>
                            ) : (
                              sev
                                .filter(([, n]) => n > 0)
                                .map(([s, n]) => (
                                  <span key={s} style={{ marginRight: 4 }}>
                                    <Badge tone={severityTone(s)}>
                                      {n} {s.toLowerCase()}
                                    </Badge>
                                  </span>
                                ))
                            )}
                          </Link>
                          {gapAmount > 0 ? <div className="muted">Unmatched {formatINRShort(gapAmount)}</div> : null}
                        </td>
                        <td className="num">
                          <Link href={`/projects/${b.id}/withdrawals`}>
                            {head.available ? <Money p={head.headroomAfter} short /> : "No certificate"}
                          </Link>
                          <div className="muted">{head.basis === "PHYSICAL" ? "physical basis" : "cost basis"}</div>
                        </td>
                        <td className="num">
                          <Link href={`/projects/${b.id}`}>
                            {a.issues.total > 0 ? <Badge tone={a.issues.high + a.issues.overdue + a.issues.exceeding > 0 ? "critical" : "serious"}>{a.issues.total}</Badge> : <Badge tone="good">0</Badge>}
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <h2>Alerts (in-app)</h2>
            <p className="muted">
              Alerts fire at T-15, T-7, T-3 and T-0 days before each deadline, and stay until the item is done. Email follows in
              Phase 1; WhatsApp later.
            </p>
            {alerts.length === 0 ? (
              <p>No alerts.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Alert</th>
                    <th>Project</th>
                    <th>Deadline</th>
                    <th>Due</th>
                  </tr>
                </thead>
                <tbody>
                  {alerts.map(({ al, b }) => (
                    <tr key={al.deadlineId}>
                      <td>
                        <Badge tone={al.label === "Overdue" ? "critical" : al.daysLeft <= 3 ? "serious" : "warning"}>{al.label}</Badge>
                      </td>
                      <td>
                        <Link href={`/projects/${b.id}`}>{b.name}</Link>
                      </td>
                      <td>{al.title}</td>
                      <td>
                        {formatDate(al.dueOn)} <span className="muted">({al.daysLeft < 0 ? `${-al.daysLeft} days overdue` : `${al.daysLeft} days left`})</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <RulesUsed refs={rulesUsed} />
        </>
      )}
    </>
  );
}
