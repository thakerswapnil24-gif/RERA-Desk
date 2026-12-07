/** Project overview: registration, bank accounts, collections, units, open issues. */
import Link from "next/link";
import { Badge, DaysLeft, Flash, Money, ProjectNav, ProjectTitle, Tile, severityTone } from "@/components/ui";
import { canViewBuyerData } from "@/lib/access";
import { writeAccess } from "@/lib/audit";
import { decryptPII, mask } from "@/lib/crypto";
import { formatDate } from "@/lib/dates";
import { fromDb, formatINR, sum } from "@/lib/money";
import { FLAG_INFO } from "@/lib/reconcile";
import { ACCOUNT_LABEL } from "@/lib/project-data";
import { SearchParams, param, projectPage } from "@/lib/page-data";
import type { AccountType } from "@/lib/reconcile";

export default async function ProjectOverview({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { user, today, b, a } = await projectPage(id);
  const showBuyers = canViewBuyerData(user);
  const reveal = showBuyers ? param(sp, "reveal") : undefined;
  const revealedUnit = reveal ? b.units.find((u) => u.id === reveal && u.buyer) : undefined;
  if (revealedUnit?.buyer) await writeAccess(user, "Buyer", revealedUnit.buyer.id, "VIEW_BUYER_PII");

  const balance = (accountId: string) =>
    sum(b.bankAccounts.find((x) => x.id === accountId)!.lines.filter((l) => l.txnDate <= today).map((l) => fromDb(l.creditPaise) - fromDb(l.debitPaise)));
  const requiredState = a.recon.input.settings.requiredBranchState;
  const overdue = a.deadlines.filter((d) => d.status === "OVERDUE");
  const exceeding = a.withdrawals.filter((w) => w.check.primaryResult.status === "EXCEEDS");

  return (
    <>
      <Flash error={param(sp, "error")} ok={param(sp, "ok")} />
      <ProjectTitle name={b.name} regNo={b.regNo} firm={b.firm.name} district={b.district} />
      <ProjectNav projectId={b.id} active="overview" />

      <div className="card">
        <h2>Open issues ({a.issues.total})</h2>
        {a.issues.total === 0 ? <p>None.</p> : null}
        <ul className="warn-list">
          {overdue.map((d) => (
            <li key={d.id}>
              <Badge tone="critical">Overdue</Badge> {d.title} - due {formatDate(d.dueOn)}{" "}
              {d.lateFee ? <span className="muted">(late fee estimate {formatINR(d.lateFee.minPaise)} to {formatINR(d.lateFee.maxPaise)})</span> : null}
            </li>
          ))}
          {exceeding.map((w) => (
            <li key={w.id}>
              <Badge tone="critical">Above headroom</Badge> Withdrawal of {formatINR(w.amount)} on {formatDate(w.date)} exceeds the eligible amount by{" "}
              {formatINR(w.check.primaryResult.excess)} - <Link href={`/projects/${b.id}/withdrawals`}>see steps</Link>
            </li>
          ))}
          {a.sameCa.map((s) => (
            <li key={s.fyStartYear}>
              <Badge tone="serious">Same CA</Badge> {s.message}
            </li>
          ))}
          {a.recon.result.flags.map((f, i) => (
            <li key={i}>
              <Badge tone={severityTone(f.severity)}>{FLAG_INFO[f.code].title}</Badge> {f.message}{" "}
              <Link href={`/projects/${b.id}/reconciliation`}>reconciliation</Link>
            </li>
          ))}
          {a.ruleGaps.map((g) => (
            <li key={g}>
              <Badge tone="warning">Rule missing</Badge> {g}
            </li>
          ))}
        </ul>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <h2>Registration</h2>
          <table>
            <tbody>
              <tr><td>Registration no.</td><td>{b.regNo}</td></tr>
              <tr><td>Registered on</td><td>{formatDate(b.registeredOn)}</td></tr>
              <tr>
                <td>Valid till</td>
                <td>
                  {formatDate(b.extendedTill ?? b.validTill)} {b.extendedTill ? <span className="muted">(extended)</span> : null}{" "}
                  <DaysLeft d={a.deadlines.find((d) => d.kind === "REGISTRATION")!} />
                </td>
              </tr>
              <tr><td>Extension applied</td><td>{b.extensionAppliedOn ? formatDate(b.extensionAppliedOn) : "No"}</td></tr>
              <tr><td>Estimated land cost</td><td className="num"><Money p={fromDb(b.estLandCostPaise)} /></td></tr>
              <tr><td>Estimated construction cost</td><td className="num"><Money p={fromDb(b.estConstructionCostPaise)} /></td></tr>
            </tbody>
          </table>
        </div>
        <div className="card">
          <h2>RERA bank accounts</h2>
          <table>
            <thead>
              <tr><th>Account</th><th>Branch</th><th>A/c no.</th><th className="num">Balance today</th></tr>
            </thead>
            <tbody>
              {b.bankAccounts.map((acc) => (
                <tr key={acc.id}>
                  <td>{ACCOUNT_LABEL[acc.type as AccountType]}</td>
                  <td>
                    {acc.bankName}, {acc.branch}
                    <div>
                      {acc.branchState === requiredState ? (
                        <Badge tone="good">{acc.branchState}</Badge>
                      ) : (
                        <Badge tone="critical">{acc.branchState} - outside {requiredState}</Badge>
                      )}{" "}
                      <span className="muted">{acc.ifsc}</span>
                    </div>
                  </td>
                  <td>{mask(acc.accountNumber, 0, 4)}</td>
                  <td className="num"><Money p={balance(acc.id)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="kpis">
        <Tile label="Units" value={a.collections.units} sub={`${a.collections.booked} booked`} />
        <Tile label="Agreement value (booked)" value={<Money p={a.collections.agreementValue} short />} />
        <Tile label="Demanded to date" value={<Money p={a.collections.demanded} short />} />
        <Tile label="Received to date" value={<Money p={a.collections.received} short />} />
        <Tile label="Dues outstanding" value={<Money p={a.collections.dues} short />} />
      </div>

      <div className="card table-wrap">
        <h2>Units</h2>
        {!showBuyers ? <p className="muted">Buyer details are visible to the promoter only.</p> : <p className="muted">PAN, phone and email are stored encrypted. Revealing them is logged.</p>}
        <table>
          <thead>
            <tr>
              <th>Unit</th><th>Type</th><th className="num">Carpet area (sq m)</th><th>Status</th>
              <th className="num">Agreement value</th><th className="num">Demanded</th><th className="num">Received</th><th className="num">Due</th>
              {showBuyers ? <th>Buyer</th> : null}
            </tr>
          </thead>
          <tbody>
            {b.units.map((u) => {
              const demanded = sum(u.demands.filter((d) => d.raisedOn <= today).map((d) => fromDb(d.amountPaise)));
              const received = sum(u.receipts.filter((r) => r.receivedOn <= today).map((r) => fromDb(r.amountPaise)));
              const revealed = revealedUnit?.id === u.id;
              return (
                <tr key={u.id}>
                  <td>{u.unitNo}</td>
                  <td>{u.unitType}</td>
                  <td className="num">{u.carpetAreaSqm.toFixed(0)}</td>
                  <td>{u.status === "AVAILABLE" ? <span className="muted">Available</span> : u.status === "BOOKED" ? "Booked" : "Agreement signed"}</td>
                  <td className="num">{u.agreementValuePaise ? <Money p={fromDb(u.agreementValuePaise)} /> : "-"}</td>
                  <td className="num">{demanded ? <Money p={demanded} /> : "-"}</td>
                  <td className="num">{received ? <Money p={received} /> : "-"}</td>
                  <td className="num">{demanded - received > 0 ? <Money p={demanded - received} /> : "-"}</td>
                  {showBuyers ? (
                    <td>
                      {u.buyer ? (
                        <>
                          {u.buyer.name}
                          <div className="muted">
                            PAN {revealed ? decryptPII(u.buyer.panEnc!) : mask(decryptPII(u.buyer.panEnc!))} · {revealed ? decryptPII(u.buyer.phoneEnc!) : mask(decryptPII(u.buyer.phoneEnc!), 0, 3)}
                            {revealed ? ` · ${decryptPII(u.buyer.emailEnc!)}` : null}{" "}
                            {revealed ? null : <Link prefetch={false} href={`/projects/${b.id}?reveal=${u.id}`}>reveal</Link>}
                          </div>
                        </>
                      ) : (
                        "-"
                      )}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
