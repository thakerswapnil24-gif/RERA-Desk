/** Small presentational pieces shared by every page. */
import Link from "next/link";
import type { ReactNode } from "react";
import type { Deadline } from "@/lib/deadlines";
import { STATUS_LABEL } from "@/lib/deadlines";
import { formatDate } from "@/lib/dates";
import { Paise, formatINR, formatINRShort } from "@/lib/money";
import type { Severity } from "@/lib/reconcile";

import { DISCLAIMER } from "@/lib/compliance";

export function Disclaimer() {
  return (
    <div className="disclaimer" role="note">
      {DISCLAIMER}
    </div>
  );
}

export type Tone = "good" | "warning" | "serious" | "critical" | "neutral" | "info";
const ICON: Record<Tone, string> = { good: "✓", warning: "!", serious: "!", critical: "✕", neutral: "•", info: "i" };

export function Badge({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      <span aria-hidden="true" className="badge-icon">
        {ICON[tone]}
      </span>
      {children}
    </span>
  );
}

/** "1 receipt", "3 receipts" */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function Money({ p, short = false }: { p: Paise; short?: boolean }) {
  return <span className="num">{short ? formatINRShort(p) : formatINR(p)}</span>;
}

export function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="tile">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub ? <div className="sub">{sub}</div> : null}
    </div>
  );
}

export function Flash({ error, ok }: { error?: string; ok?: string }) {
  if (error) return <div className="flash error" role="alert">{error}</div>;
  if (ok) return <div className="flash ok" role="status">{ok}</div>;
  return null;
}

export function RulesUsed({ refs }: { refs: string[] }) {
  return (
    <details className="rules-used">
      <summary>Rules used on this screen ({refs.length}) - not yet verified against official text</summary>
      <ul>
        {refs.map((r) => (
          <li key={r}>
            <code>{r}</code>
          </li>
        ))}
      </ul>
      <Link href="/rules">See every rule with its source and verification status</Link>
    </details>
  );
}

/** Withdrawn so far vs eligible: blue while comfortable, warning above 90%, critical above 100%. */
export function Meter({ used, limit }: { used: Paise; limit: Paise }) {
  const ratio = limit > 0 ? used / limit : used > 0 ? 2 : 0;
  const cls = ratio > 1 ? "critical" : ratio > 0.9 ? "warning" : "";
  return (
    <div className={`meter ${cls}`} role="img" aria-label={`${Math.round(ratio * 100)}% of eligible amount used`}>
      <span style={{ width: `${Math.min(100, Math.max(0, ratio * 100))}%` }} />
    </div>
  );
}

export function deadlineTone(d: Deadline): Tone {
  switch (d.status) {
    case "DONE_ON_TIME":
      return "good";
    case "DONE_LATE":
      return "warning";
    case "OVERDUE":
    case "DUE_TODAY":
      return "critical";
    default:
      return d.daysLeft <= 3 ? "serious" : d.daysLeft <= 15 ? "warning" : "neutral";
  }
}

export function DeadlineBadge({ d }: { d: Deadline }) {
  const days =
    d.status === "OVERDUE" ? ` ${-d.daysLeft}d` : d.status === "UPCOMING" || d.status === "WINDOW_OPEN" ? ` · ${d.daysLeft}d left` : "";
  return <Badge tone={deadlineTone(d)}>{STATUS_LABEL[d.status] + days}</Badge>;
}

export function DaysLeft({ d }: { d: Deadline }) {
  if (d.status === "DONE_ON_TIME" || d.status === "DONE_LATE") return <span className="muted">done {formatDate(d.doneOn)}</span>;
  return <Badge tone={deadlineTone(d)}>{d.daysLeft < 0 ? `${-d.daysLeft} days overdue` : d.daysLeft === 0 ? "today" : `${d.daysLeft} days`}</Badge>;
}

export const severityTone = (s: Severity): Tone => (s === "HIGH" ? "critical" : s === "MEDIUM" ? "serious" : "warning");

export function formStatusTone(status: string): Tone {
  return status === "UPLOADED_BY_PROMOTER" ? "good" : status === "RECEIVED" || status === "DATA_SHARED" ? "info" : "neutral";
}

export function ProjectNav({ projectId, active }: { projectId: string; active: string }) {
  const tabs = [
    ["overview", "Overview", `/projects/${projectId}`],
    ["reconciliation", "Reconciliation", `/projects/${projectId}/reconciliation`],
    ["withdrawals", "Withdrawal check", `/projects/${projectId}/withdrawals`],
    ["tracker", "Quarter tracker", `/projects/${projectId}/tracker`],
    ["imports", "Imports", `/projects/${projectId}/imports`],
  ];
  return (
    <nav className="tabs" aria-label="Project sections">
      {tabs.map(([key, label, href]) => (
        <Link key={key} href={href} className={active === key ? "active" : ""}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function ProjectTitle({ name, regNo, firm, district }: { name: string; regNo: string; firm: string; district: string }) {
  return (
    <div>
      <h1>{name}</h1>
      <div className="muted">
        {regNo} · {district} · {firm}
      </div>
    </div>
  );
}
