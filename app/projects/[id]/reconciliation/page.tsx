/** Module 3 - three-account reconciliation for one quarter. */
import Link from "next/link";
import { Badge, Money, ProjectNav, ProjectTitle, RulesUsed, Tile, plural, severityTone } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { formatBps, formatINR } from "@/lib/money";
import { SearchParams, param, projectPage } from "@/lib/page-data";
import { FLAG_INFO, summarizePeriod } from "@/lib/reconcile";

export default async function ReconciliationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { today, b, a } = await projectPage(id);
  const completed = a.quarters.filter((q) => b.quarters.find((x) => x.id === q.id)!.endDate < today);
  const selected = a.quarters.find((q) => q.key === param(sp, "q")) ?? completed[completed.length - 1] ?? a.quarters[a.quarters.length - 1];
  if (!selected) return <p>No quarters set up.</p>;
  const qRow = b.quarters.find((x) => x.id === selected.id)!;
  const { input, result } = a.recon;
  const p = summarizePeriod(input, result, qRow.startDate, qRow.endDate);
  const s = input.settings;
  const receiptById = new Map(input.receipts.map((r) => [r.id, r]));
  const unmatched = result.unmatchedReceipts.filter((r) => r.date >= qRow.startDate && r.date <= qRow.endDate);
  const unidentified = result.unidentifiedCredits.filter((c) => c.date >= qRow.startDate && c.date <= qRow.endDate);
  const short = p.sweeps.filter((x) => x.status === "SHORT" || x.legsMissing > 0);
  const swept = p.sweptToRetention + p.sweptToTransaction;
  const retentionShare = swept > 0 ? Math.round((p.sweptToRetention * 10000) / swept) : 0;

  return (
    <>
      <ProjectTitle name={b.name} regNo={b.regNo} firm={b.firm.name} district={b.district} />
      <ProjectNav projectId={b.id} active="reconciliation" />
      <div className="page-head">
        <div>
          <h2>
            Reconciliation · {selected.label} ({selected.months})
          </h2>
          <div className="muted">
            Collection a/c (100%) → Retention a/c ({formatBps(s.retentionBps)}) + Transaction a/c. Bank data up to {formatDate(today < qRow.endDate ? today : qRow.endDate)}.
          </div>
        </div>
        <div className="pill-row">
          {a.quarters.map((q) => (
            <Link key={q.id} href={`/projects/${b.id}/reconciliation?q=${q.key}`} className={q.id === selected.id ? "active" : ""}>
              {q.label}
            </Link>
          ))}
        </div>
      </div>

      <div className="kpis">
        <Tile label="Receipts in collections ledger" value={<Money p={p.receiptsTotal} short />} sub={plural(p.receiptsCount, "receipt")} />
        <Tile label="Credits in collection a/c" value={<Money p={p.creditsTotal} short />} sub={plural(p.creditsCount, "credit")} />
        <Tile label="Matched" value={<Money p={p.matchedTotal} short />} sub={`${p.matchedCount} of ${plural(p.receiptsCount, "receipt")}`} />
        <Tile label="In ledger, not in bank" value={<Money p={p.unmatchedReceiptsTotal} short />} sub={plural(unmatched.length, "receipt")} />
        <Tile label="In bank, not in ledger" value={<Money p={p.unidentifiedCreditsTotal} short />} sub={plural(unidentified.length, "credit")} />
        <Tile
          label="Swept to retention"
          value={<Money p={p.sweptToRetention} short />}
          sub={
            p.retentionShortfall > 0 ? (
              <Badge tone="critical">short by {formatINR(p.retentionShortfall)}</Badge>
            ) : (
              `${formatBps(retentionShare)} of amount swept · required ${formatBps(s.retentionBps)}`
            )
          }
        />
      </div>

      <div className="card">
        <h2>Flags this quarter ({p.flags.length})</h2>
        {p.flags.length === 0 ? (
          <p>
            <Badge tone="good">No gaps</Badge> Every check passed for this quarter.
          </p>
        ) : (
          <table>
            <thead>
              <tr><th>Severity</th><th>Check</th><th>Date</th><th className="num">Amount</th><th>Detail</th></tr>
            </thead>
            <tbody>
              {p.flags.map((f, i) => (
                <tr key={i}>
                  <td><Badge tone={severityTone(f.severity)}>{f.severity.toLowerCase()}</Badge></td>
                  <td>{FLAG_INFO[f.code].title}</td>
                  <td className="num">{f.date ? formatDate(f.date) : "all periods"}</td>
                  <td className="num">{f.amount !== null ? <Money p={f.amount} /> : "-"}</td>
                  <td>{f.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid grid-2">
        <div className="card">
          <h2>Account balances at {formatDate(today < qRow.endDate ? today : qRow.endDate)}</h2>
          <table>
            <thead><tr><th>Account</th><th>State</th><th className="num">Balance</th></tr></thead>
            <tbody>
              {p.closingBalances.map((c) => {
                const acc = input.accounts.find((x) => x.id === c.accountId)!;
                return (
                  <tr key={c.accountId}>
                    <td>{c.label}</td>
                    <td>{acc.branchState === s.requiredBranchState ? <Badge tone="good">{acc.branchState}</Badge> : <Badge tone="critical">{acc.branchState}</Badge>}</td>
                    <td className="num"><Money p={c.balance} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted" style={{ marginTop: 8 }}>
            The collection account should be close to zero after each day&apos;s sweep.
          </p>
        </div>
        <div className="card">
          <h2>Sweep check</h2>
          <p className="muted">
            {p.sweeps.length} sweep days. Required to retention: {formatBps(s.retentionBps)} of each sweep (tolerance {formatINR(s.tolerancePaise)}). Sweeps should
            happen within {s.sweepWindowDays} days of receipt.
          </p>
          {short.length > 0 ? (
            <table>
              <thead><tr><th>Date</th><th className="num">Swept</th><th className="num">To retention</th><th className="num">Required</th><th>Result</th></tr></thead>
              <tbody>
                {short.map((x) => (
                  <tr key={x.date}>
                    <td className="date">{formatDate(x.date)}</td>
                    <td className="num"><Money p={x.total} /></td>
                    <td className="num"><Money p={x.toRetention} /></td>
                    <td className="num"><Money p={x.expectedRetention} /></td>
                    <td>
                      {x.status === "SHORT" ? <Badge tone="critical">short {formatINR(x.shortfall)}</Badge> : null}{" "}
                      {x.legsMissing > 0 ? <Badge tone="critical">leg missing</Badge> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>
              <Badge tone="good">All sweeps at or above {formatBps(s.retentionBps)} to retention</Badge>
            </p>
          )}
          <details style={{ marginTop: 8 }}>
            <summary>All sweep days this quarter ({p.sweeps.length})</summary>
            <table>
              <thead><tr><th>Date</th><th className="num">Swept</th><th className="num">Retention</th><th className="num">Transaction</th><th className="num">Required to retention</th></tr></thead>
              <tbody>
                {p.sweeps.map((x) => (
                  <tr key={x.date}>
                    <td className="date">{formatDate(x.date)}</td>
                    <td className="num"><Money p={x.total} /></td>
                    <td className="num"><Money p={x.toRetention} /></td>
                    <td className="num"><Money p={x.toTransaction} /></td>
                    <td className="num"><Money p={x.expectedRetention} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </div>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <h2>In ledger, not in bank ({unmatched.length})</h2>
          {unmatched.length === 0 ? <p className="muted">None.</p> : (
            <table>
              <thead><tr><th>Date</th><th>Unit</th><th>Reference</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {unmatched.map((r) => (
                  <tr key={r.id}><td className="date">{formatDate(r.date)}</td><td>{r.label}</td><td>{r.reference ?? "-"}</td><td className="num"><Money p={r.amount} /></td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="card">
          <h2>In bank, not in ledger ({unidentified.length})</h2>
          {unidentified.length === 0 ? <p className="muted">None.</p> : (
            <table>
              <thead><tr><th>Date</th><th>Narration</th><th>Reference</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {unidentified.map((c) => (
                  <tr key={c.id}><td className="date">{formatDate(c.date)}</td><td>{c.narration}</td><td>{c.reference ?? "-"}</td><td className="num"><Money p={c.credit} /></td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <details className="card">
        <summary>Matched receipts this quarter ({p.matchedCount})</summary>
        <table>
          <thead><tr><th>Receipt date</th><th>Unit</th><th>Reference</th><th>Matched by</th><th className="num">Bank date gap</th><th className="num">Amount</th></tr></thead>
          <tbody>
            {result.matches
              .filter((m) => {
                const r = receiptById.get(m.receiptId)!;
                return r.date >= qRow.startDate && r.date <= qRow.endDate;
              })
              .map((m) => {
                const r = receiptById.get(m.receiptId)!;
                return (
                  <tr key={m.receiptId}>
                    <td className="date">{formatDate(r.date)}</td>
                    <td>{r.label}</td>
                    <td>{r.reference ?? "-"}</td>
                    <td>{m.method === "REFERENCE" ? "reference + amount" : "amount + date"}</td>
                    <td className="num">{m.dayGap} d</td>
                    <td className="num"><Money p={r.amount} /></td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </details>
      <RulesUsed refs={a.rulesUsed.filter((r) => r.startsWith("bank.") || r.startsWith("recon."))} />
    </>
  );
}
