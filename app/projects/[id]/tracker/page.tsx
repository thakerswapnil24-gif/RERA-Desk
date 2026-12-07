/** Module 7 - quarter tracker: forms, professionals, fees, Form 5, lock. */
import Link from "next/link";
import { Badge, DeadlineBadge, Flash, Money, ProjectNav, ProjectTitle, RulesUsed, formStatusTone } from "@/components/ui";
import { assignProfessional, markSubmitted, updateAuditStatus, updateFormStatus } from "@/app/actions";
import { allowedStatuses, canAssign, canMarkSubmitted } from "@/lib/access";
import { prisma } from "@/lib/db";
import { addDays, formatDate } from "@/lib/dates";
import { endOfMonthAfter } from "@/lib/dates";
import { fyEnd, fyLabel } from "@/lib/fy";
import { fromDb, formatINR } from "@/lib/money";
import { FORM_STATUS_LABEL } from "@/lib/project-data";
import { SearchParams, param, projectPage } from "@/lib/page-data";
import { getRule } from "@/rules/gujarat";

const ROLE_LABEL: Record<string, string> = { ARCHITECT: "Architect", ENGINEER: "Engineer", CA: "CA (Form 3)" };

export default async function TrackerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { user, today, b, a } = await projectPage(id);
  const returnTo = `/projects/${b.id}/tracker`;
  const pros = await prisma.professional.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" } });
  const quarters = [...a.quarters].reverse();

  return (
    <>
      <Flash error={param(sp, "error")} ok={param(sp, "ok")} />
      <ProjectTitle name={b.name} regNo={b.regNo} firm={b.firm.name} district={b.district} />
      <ProjectNav projectId={b.id} active="tracker" />

      {a.sameCa.length > 0 ? (
        <div className="card">
          <h2>
            <Badge tone="serious">Warning</Badge> Same CA entity for Form 3 and Form 5
          </h2>
          <ul className="warn-list">
            {a.sameCa.map((s) => (
              <li key={s.fyStartYear}>
                FY{fyLabel(s.fyStartYear)}: {s.message}
              </li>
            ))}
          </ul>
          <p className="muted">This check is your own requirement (no regulatory source found yet). Discuss independence with your professionals.</p>
        </div>
      ) : null}

      {quarters[0] ? (
        <details className="card">
          <summary>What each form is for (as reported - not verified against official text)</summary>
          <table style={{ marginTop: 8 }}>
            <thead>
              <tr><th>Form</th><th>Issued by</th><th>Used for</th></tr>
            </thead>
            <tbody>
              {quarters[0].forms.map((f) => (
                <tr key={f.code}>
                  <td>{f.info.name}</td>
                  <td>{f.info.issuedBy.toLowerCase()}</td>
                  <td>{f.info.usedFor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}

      {quarters.map((q) => {
        const qRow = b.quarters.find((x) => x.id === q.id)!;
        const opensOn = q.qpr?.opensOn ?? addDays(qRow.endDate, 1);
        const editable = !q.locked;
        return (
          <div className="card" key={q.id}>
            <div className="page-head">
              <div>
                <h2>
                  {q.label} <span className="muted">({q.months})</span>
                </h2>
                <div>
                  {q.locked ? (
                    <Badge tone="good">Submitted on portal {formatDate(q.submittedOn)} · locked</Badge>
                  ) : (
                    <Badge tone="neutral">Open</Badge>
                  )}{" "}
                  {q.qpr ? (
                    <>
                      QPR due {formatDate(q.qpr.dueOn)} <DeadlineBadge d={q.qpr} />
                      {q.qpr.lateFee ? (
                        <span className="muted">
                          {" "}
                          late fee estimate {formatINR(q.qpr.lateFee.minPaise)} to {formatINR(q.qpr.lateFee.maxPaise)}
                        </span>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
              <div>
                <a className="button" href={`/projects/${b.id}/datapack?q=${q.key}`}>
                  Download data pack (Excel, provisional layout)
                </a>
              </div>
            </div>

            <div className="grid grid-2">
              <div className="table-wrap">
                <h3>Forms</h3>
                <table>
                  <thead>
                    <tr><th>Form</th><th>Status</th><th>Update</th></tr>
                  </thead>
                  <tbody>
                    {q.forms.map((f) => {
                      const holds = user.professionalId !== null && q.assignments.some((x) => x.professionalId === user.professionalId && x.role === f.info.issuedBy);
                      const options = editable ? allowedStatuses(user, holds) : [];
                      return (
                        <tr key={f.code}>
                          <td>
                            <strong>{f.info.name}</strong>
                            <div className="muted">{f.info.issuedBy.toLowerCase()}</div>
                          </td>
                          <td>
                            <Badge tone={formStatusTone(f.status)}>{FORM_STATUS_LABEL[f.status]}</Badge>
                            {f.certificateFile ? <div className="muted">{f.certificateFile}</div> : null}
                          </td>
                          <td>
                            {options.length > 0 ? (
                              <form action={updateFormStatus} className="inline">
                                <input type="hidden" name="quarterId" value={q.id} />
                                <input type="hidden" name="form" value={f.code} />
                                <input type="hidden" name="returnTo" value={returnTo} />
                                <select name="status" defaultValue={options.includes(f.status as never) ? f.status : options[0]}>
                                  {options.map((o) => (
                                    <option key={o} value={o}>
                                      {user.role === "PROFESSIONAL" && o === "RECEIVED" ? "Upload signed certificate (demo)" : FORM_STATUS_LABEL[o]}
                                    </option>
                                  ))}
                                </select>
                                <button type="submit" className="secondary">Save</button>
                              </form>
                            ) : (
                              <span className="muted">{q.locked ? "locked" : "-"}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="table-wrap">
                <h3>Professionals and fees</h3>
                <table>
                  <thead>
                    <tr><th>Role</th><th>Professional</th><th>Due</th><th className="num">Fee</th><th className="num">Owed</th></tr>
                  </thead>
                  <tbody>
                    {["ARCHITECT", "ENGINEER", "CA"].map((role) => {
                      const asg = q.assignments.find((x) => x.role === role);
                      const owed = asg ? fromDb(asg.feePaise) - fromDb(asg.feePaidPaise) : 0;
                      // A professional sees only their own fee, never another professional's.
                      const showFee = asg !== undefined && (user.role !== "PROFESSIONAL" || asg.professionalId === user.professionalId);
                      return (
                        <tr key={role}>
                          <td>{ROLE_LABEL[role]}</td>
                          <td>
                            {asg ? (
                              <>
                                {asg.professional.name}
                                <div className="muted">{asg.professional.firmName}</div>
                              </>
                            ) : (
                              <Badge tone="warning">Not assigned</Badge>
                            )}
                            {editable && canAssign(user) ? (
                              <form action={assignProfessional} className="inline" style={{ marginTop: 4 }}>
                                <input type="hidden" name="quarterId" value={q.id} />
                                <input type="hidden" name="role" value={role} />
                                <input type="hidden" name="returnTo" value={returnTo} />
                                <select name="professionalId" defaultValue={asg?.professionalId}>
                                  {pros
                                    .filter((p) => p.type === role)
                                    .map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.name}
                                      </option>
                                    ))}
                                </select>
                                <button type="submit" className="secondary">Assign</button>
                              </form>
                            ) : null}
                          </td>
                          <td className="date">
                            {asg ? formatDate(asg.dueDate) : "-"}
                            {asg && !q.locked && asg.dueDate < today && q.forms.some((f) => f.info.issuedBy === role && (f.status === "NOT_STARTED" || f.status === "DATA_SHARED")) ? (
                              <div><Badge tone="critical">late</Badge></div>
                            ) : null}
                          </td>
                          <td className="num">{showFee ? <Money p={fromDb(asg.feePaise)} /> : "-"}</td>
                          <td className="num">{!showFee ? "-" : owed > 0 ? <Money p={owed} /> : <span className="muted">paid</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {!q.locked && canMarkSubmitted(user) ? (
              today >= opensOn ? (
                <form action={markSubmitted} className="inline" style={{ marginTop: 10 }}>
                  <input type="hidden" name="quarterId" value={q.id} />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <label>
                    QPR submitted on the GujRERA portal on <input type="date" name="submittedOn" defaultValue={today} min={opensOn} max={today} required />
                  </label>
                  <button type="submit">Mark submitted and lock quarter</button>
                  <span className="muted">You submit on the portal yourself; this only records it here.</span>
                </form>
              ) : (
                <p className="muted" style={{ marginTop: 10 }}>
                  The QPR window opens on {formatDate(opensOn)}.
                </p>
              )
            ) : null}
          </div>
        );
      })}

      <div className="card table-wrap">
        <h2>Annual audit - Form 5</h2>
        <table>
          <thead>
            <tr><th>Financial year</th><th>Auditor (CA)</th><th>Due</th><th>Status</th><th className="num">Fee</th><th className="num">Owed</th><th>Update</th></tr>
          </thead>
          <tbody>
            {b.annualAudits.map((au) => {
              const due = endOfMonthAfter(fyEnd(au.fyStartYear), getRule("form5.due", fyEnd(au.fyStartYear)).value.monthsAfterFyEnd);
              const d = a.deadlines.find((x) => x.kind === "FORM_5" && x.id.endsWith(`:${au.fyStartYear}`));
              const options = allowedStatuses(user, user.professionalId !== null && user.professionalId === au.auditorId);
              const owed = fromDb(au.feePaise) - fromDb(au.feePaidPaise);
              const showFee = user.role !== "PROFESSIONAL" || au.auditorId === user.professionalId;
              return (
                <tr key={au.id}>
                  <td>FY{fyLabel(au.fyStartYear)}</td>
                  <td>
                    {au.auditor?.name ?? "-"}
                    <div className="muted">{au.auditor?.firmName}</div>
                  </td>
                  <td className="date">
                    {formatDate(due)} {d ? <DeadlineBadge d={d} /> : null}
                  </td>
                  <td>
                    <Badge tone={formStatusTone(au.status)}>{FORM_STATUS_LABEL[au.status]}</Badge>
                    {au.filedOn ? <div className="muted">filed {formatDate(au.filedOn)}</div> : null}
                  </td>
                  <td className="num">{showFee ? <Money p={fromDb(au.feePaise)} /> : "-"}</td>
                  <td className="num">{!showFee ? "-" : owed > 0 ? <Money p={owed} /> : <span className="muted">paid</span>}</td>
                  <td>
                    {options.length > 0 ? (
                      <form action={updateAuditStatus} className="inline">
                        <input type="hidden" name="auditId" value={au.id} />
                        <input type="hidden" name="returnTo" value={returnTo} />
                        <select name="status" defaultValue={options.includes(au.status as never) ? au.status : options[0]}>
                          {options.map((o) => (
                            <option key={o} value={o}>
                              {FORM_STATUS_LABEL[o]}
                            </option>
                          ))}
                        </select>
                        <button type="submit" className="secondary">Save</button>
                      </form>
                    ) : (
                      <span className="muted">-</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted">
        Professionals see only the projects they are assigned to. <Link href="/professionals">Professional panel</Link>
      </p>
      <RulesUsed refs={a.rulesUsed.filter((r) => r.startsWith("tracker.") || r.startsWith("qpr.") || r.startsWith("form5."))} />
    </>
  );
}
