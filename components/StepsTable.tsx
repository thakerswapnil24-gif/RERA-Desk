/** Shows every step of a withdrawal calculation (letters, formula, value). */
import { Badge } from "./ui";
import type { BasisResult } from "@/lib/withdrawal";
import { stepValueText } from "@/lib/withdrawal";
import { formatINR } from "@/lib/money";

export function VerdictBadge({ r }: { r: BasisResult }) {
  if (r.status === "NOT_AVAILABLE") return <Badge tone="neutral">Not available</Badge>;
  if (r.status === "EXCEEDS") return <Badge tone="critical">Exceeds by {formatINR(r.excess)}</Badge>;
  return <Badge tone="good">Within limit</Badge>;
}

export function StepsTable({ r, title }: { r: BasisResult; title: string }) {
  return (
    <div>
      <h3>
        {title} <VerdictBadge r={r} />
      </h3>
      {!r.available ? <p className="muted">{r.unavailableReason}</p> : null}
      <table className="steps">
        <tbody>
          {r.steps.map((s, i) => (
            <tr key={s.ref} className={i === r.steps.length - 1 && r.available ? "result" : ""}>
              <td>{s.ref}</td>
              <td>
                {s.label}
                <div className="formula">{s.formula}</div>
              </td>
              <td className="num">{stepValueText(s)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
