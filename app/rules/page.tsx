/** Every rule in rules/gujarat.ts with its versions, sources and verification status. */
import { Badge } from "@/components/ui";
import { formatDate, todayIST } from "@/lib/dates";
import { formatBps, formatINR } from "@/lib/money";
import { getRule, listRules } from "@/rules/gujarat";
import type { SourceQuality } from "@/rules/gujarat";

const QUALITY: Record<SourceQuality, { label: string; tone: "info" | "warning" | "neutral" }> = {
  PRIMARY: { label: "RERA Act wording", tone: "info" },
  SECONDARY: { label: "news / articles - official text not read", tone: "warning" },
  OWNER: { label: "owner specification", tone: "neutral" },
  PRODUCT: { label: "product setting (not law)", tone: "neutral" },
};

/** Readable value: fields ending in Bps shown as %, Paise as rupees. */
function show(value: unknown): string {
  return JSON.stringify(
    value,
    (k, v) => {
      if (typeof v !== "number") return v;
      if (k.endsWith("Bps")) return formatBps(v);
      if (k.endsWith("Paise")) return formatINR(v);
      return v;
    },
    2,
  )
    .replace(/[{}[\]"]/g, "")
    .replace(/,\n/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== "")
    .map((l) => l.replace(/^ {2}/, ""))
    .join("\n");
}

export default function RulesPage() {
  const today = todayIST();
  const rules = listRules();
  const versions = rules.flatMap((r) => r.rule.versions);
  const verified = versions.filter((v) => v.verified).length;
  const placeholders = versions.filter((v) => v.effectiveFromIsPlaceholder).length;
  const secondary = versions.filter((v) => v.source.quality === "SECONDARY").length;

  return (
    <>
      <h1>Rules config (Gujarat)</h1>
      <p className="muted">
        Every regulatory parameter the app uses lives in <code>rules/gujarat.ts</code>. Each version applies from its effective date. A version stays
        &quot;unverified&quot; until the promoter or their professional checks it against the official GujRERA / RERA Act text and sets{" "}
        <code>verified: true</code> in that file.
      </p>
      <div className="kpis">
        <div className="tile"><div className="label">Rules</div><div className="value">{rules.length}</div><div className="sub">{versions.length} versions</div></div>
        <div className="tile"><div className="label">Verified versions</div><div className="value">{verified} of {versions.length}</div><div className="sub">{verified === 0 ? "none checked against official text yet" : ""}</div></div>
        <div className="tile"><div className="label">From news / articles only</div><div className="value">{secondary}</div><div className="sub">official text needed</div></div>
        <div className="tile"><div className="label">Placeholder start dates</div><div className="value">{placeholders}</div><div className="sub">real effective date unknown</div></div>
      </div>

      {rules.map(({ key, rule }) => {
        let inForce: string | null = null;
        try {
          inForce = getRule(key, today).version.effectiveFrom;
        } catch {
          inForce = null;
        }
        return (
          <div className="card" key={key} id={key}>
            <h2>
              {rule.title} <code className="muted">{key}</code>
            </h2>
            <div style={{ marginBottom: 8 }}>
              <Badge tone={rule.kind === "REGULATORY" ? "info" : "neutral"}>{rule.kind === "REGULATORY" ? "regulatory" : "product setting"}</Badge>{" "}
              {inForce === null ? <Badge tone="critical">no version in force today</Badge> : null}
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Effective from</th><th>Value</th><th>Source</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {rule.versions.map((v) => (
                    <tr key={v.effectiveFrom}>
                      <td className="date">
                        {formatDate(v.effectiveFrom)}
                        {v.effectiveFromIsPlaceholder ? <div><Badge tone="warning">placeholder date</Badge></div> : null}
                        {v.effectiveFrom === inForce ? <div><Badge tone="good">in force today</Badge></div> : null}
                      </td>
                      <td><pre>{show(v.value)}</pre></td>
                      <td>
                        {v.source.citation}
                        <div><Badge tone={QUALITY[v.source.quality].tone}>{QUALITY[v.source.quality].label}</Badge></div>
                        {v.source.urls?.length ? (
                          <ul className="warn-list">
                            {v.source.urls.map((u) => (
                              <li key={u}>
                                <a href={u} target="_blank" rel="noreferrer noopener">{new URL(u).hostname}</a>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {v.notes ? <div className="muted">{v.notes}</div> : null}
                      </td>
                      <td>
                        {v.verified ? (
                          <Badge tone="good">verified {v.verifiedBy ? `by ${v.verifiedBy}` : ""} {formatDate(v.verifiedOn)}</Badge>
                        ) : (
                          <Badge tone="warning">unverified</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </>
  );
}
