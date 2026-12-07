/** Module 4 - withdrawal check (before certification), every step visible. */
import { Badge, Meter, Money, ProjectNav, ProjectTitle, RulesUsed, Tile } from "@/components/ui";
import { StepsTable, VerdictBadge } from "@/components/StepsTable";
import { formatDate } from "@/lib/dates";
import { fromDb, formatBps, formatINR, rupees, sum } from "@/lib/money";
import { SearchParams, param, projectPage } from "@/lib/page-data";
import { checkWithdrawal } from "@/lib/withdrawal";

function parseRupees(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(v.replace(/[,₹\s]/g, ""));
  return Number.isFinite(n) && n >= 0 && n < 1e12 ? rupees(n) : null;
}
function parsePct(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : null;
}

export default async function WithdrawalsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { b, a } = await projectPage(id);
  const est = { land: fromDb(b.estLandCostPaise), construction: fromDb(b.estConstructionCostPaise) };
  const withdrawn = sum(a.withdrawals.map((w) => w.amount));
  const cur = a.current;
  const primary = cur.primaryResult;
  const amount = parseRupees(param(sp, "amount"));
  const pctOverride = parsePct(param(sp, "pct"));
  const whatIf =
    amount !== null
      ? checkWithdrawal(
          {
            estimatedLandCost: est.land,
            estimatedConstructionCost: est.construction,
            priorWithdrawals: withdrawn,
            amount,
            certifiedCompletionBps: pctOverride ?? a.latestCertifiedBps,
            certificateLabel: pctOverride !== null ? "% entered for this check (not yet certified)" : "latest Form 1",
            costIncurredToDate: a.costIncurredToday,
            retentionBalance: a.retentionBalance,
          },
          cur.primary,
        )
      : null;

  return (
    <>
      <ProjectTitle name={b.name} regNo={b.regNo} firm={b.firm.name} district={b.district} />
      <ProjectNav projectId={b.id} active="withdrawals" />
      <p className="muted">
        RERA Act s.4(2)(l)(D): withdrawals from the retention (separate) account must be in proportion to the percentage of completion, certified by an
        engineer, an architect and a CA. Primary basis in the rules config: <strong>{cur.primary === "PHYSICAL" ? "physical % completion" : "cost incurred"}</strong>.
        Both bases are shown side by side.
      </p>

      <div className="kpis">
        <Tile label="Latest certified completion" value={a.latestCertifiedBps !== null ? formatBps(a.latestCertifiedBps) : "-"} sub="from the latest Form 1" />
        <Tile label="Estimated land + construction cost" value={<Money p={a.estimatedCost} short />} />
        <Tile label="Land + construction cost incurred" value={<Money p={a.costIncurredToday} short />} sub="cost tracker (seeded)" />
        <Tile label="Withdrawn to date" value={<Money p={withdrawn} short />} sub={`${a.withdrawals.length} withdrawals`} />
        <Tile label="Retention a/c balance" value={<Money p={a.retentionBalance} short />} />
      </div>

      <div className="grid grid-2">
        <div className="card">
          <h2>Headroom today</h2>
          {primary.available ? (
            <>
              <div>
                Withdrawn {formatINR(withdrawn)} of eligible {formatINR(primary.eligibleCumulative)} ({cur.primary === "PHYSICAL" ? "physical" : "cost"} basis)
              </div>
              <Meter used={withdrawn} limit={primary.eligibleCumulative} />
              <table>
                <tbody>
                  <tr><td>Physical basis headroom</td><td className="num">{cur.physical.available ? <Money p={cur.physical.headroomAfter} /> : "-"}</td><td><VerdictBadge r={cur.physical} /></td></tr>
                  <tr><td>Cost basis headroom</td><td className="num">{cur.cost.available ? <Money p={cur.cost.headroomAfter} /> : "-"}</td><td><VerdictBadge r={cur.cost} /></td></tr>
                  <tr><td>Lower of the two (cautious view, not a rule)</td><td className="num">{cur.lowerOfBothAfter !== null ? <Money p={cur.lowerOfBothAfter} /> : "-"}</td><td /></tr>
                </tbody>
              </table>
            </>
          ) : (
            <p>{primary.unavailableReason}</p>
          )}
        </div>
        <div className="card">
          <h2>Check a proposed withdrawal</h2>
          <form method="get" className="inline" style={{ flexWrap: "wrap" }}>
            <label>
              Amount (₹) <input name="amount" inputMode="decimal" defaultValue={param(sp, "amount") ?? ""} placeholder="e.g. 2500000" size={14} />
            </label>
            <label>
              % completion (optional) <input name="pct" inputMode="decimal" defaultValue={param(sp, "pct") ?? ""} placeholder={a.latestCertifiedBps !== null ? (a.latestCertifiedBps / 100).toFixed(2) : ""} size={6} />
            </label>
            <button type="submit">Check</button>
          </form>
          <p className="muted" style={{ marginTop: 8 }}>
            Leave % blank to use the latest certified figure. A % you type here is an assumption, not a certified value.
          </p>
          {whatIf ? (
            <>
              {whatIf.balance && !whatIf.balance.sufficient ? (
                <p>
                  <Badge tone="critical">Retention balance {formatINR(whatIf.balance.available)} is less than the amount</Badge>
                </p>
              ) : null}
              <StepsTable r={whatIf.physical} title="Physical basis" />
              <div style={{ height: 12 }} />
              <StepsTable r={whatIf.cost} title="Cost basis" />
            </>
          ) : null}
        </div>
      </div>

      <div className="card table-wrap">
        <h2>Withdrawal history ({a.withdrawals.length})</h2>
        <table>
          <thead>
            <tr>
              <th>Date</th><th className="num">Amount</th><th>Certificate used</th><th>Physical basis</th><th>Cost basis</th><th>Steps</th>
            </tr>
          </thead>
          <tbody>
            {a.withdrawals.map((w) => (
              <tr key={w.id}>
                <td className="date">{formatDate(w.date)}</td>
                <td className="num"><Money p={w.amount} /></td>
                <td>
                  {w.certificateLabel ?? "-"}
                  {!w.hasForm3 ? <div><Badge tone="critical">No Form 3 linked</Badge></div> : null}
                </td>
                <td>
                  <VerdictBadge r={w.check.physical} />
                  {w.check.physical.available ? <div className="muted">after: {formatINR(w.check.physical.headroomAfter)}</div> : null}
                </td>
                <td>
                  <VerdictBadge r={w.check.cost} />
                  {w.check.cost.available ? <div className="muted">after: {formatINR(w.check.cost.headroomAfter)}</div> : null}
                </td>
                <td>
                  <details>
                    <summary>show</summary>
                    <StepsTable r={w.check.physical} title="Physical basis" />
                    <StepsTable r={w.check.cost} title="Cost basis" />
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <RulesUsed refs={a.rulesUsed.filter((r) => r.startsWith("withdrawal."))} />
    </>
  );
}
