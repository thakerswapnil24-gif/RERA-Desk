/**
 * Column mapping: which column of the uploaded file holds which field.
 * Suggestions come from common header names; the user always confirms them,
 * and the confirmed mapping is saved (by header name) for the next upload.
 */
import { cellText } from "./parse";
import type { RawCell, RawTable } from "./table";

export interface FieldDef {
  key: string;
  label: string;
  required: boolean;
  /** Normalised header names (lowercase letters and digits only), most preferred first. */
  synonyms: string[];
  hint?: string;
}

/** field key -> column index (0-based), or null when not mapped */
export type Mapping = Record<string, number | null>;

export const normalizeHeader = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Header labels of a row, padded to the widest row so every column can be chosen. */
export function headersOf(table: RawTable, headerRow: number): string[] {
  const width = Math.max(0, ...table.rows.map((r) => r.length));
  const row = table.rows[headerRow] ?? [];
  return Array.from({ length: width }, (_, i) => cellText(row[i] ?? null) || `Column ${i + 1}`);
}

function matchScore(cell: RawCell, fields: FieldDef[]): number {
  const h = normalizeHeader(cellText(cell));
  if (h === "") return 0;
  if (fields.some((f) => f.synonyms.includes(h))) return 1;
  if (fields.some((f) => f.synonyms.some((s) => s.length >= 5 && h.includes(s)))) return 0.5;
  return 0;
}

/** The row (among the first 40) that looks most like a header row; 0 if none scores at least 2. */
export function detectHeaderRow(rows: RawCell[][], fields: FieldDef[]): number {
  let best = 0;
  let bestScore = 0;
  rows.slice(0, 40).forEach((row, i) => {
    const score = row.reduce<number>((acc, c) => acc + matchScore(c, fields), 0);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return bestScore >= 2 ? best : 0;
}

/** Exact header matches first (in preference order), then "contains" matches for longer names. */
export function suggestMapping(headers: string[], fields: FieldDef[]): Mapping {
  const norm = headers.map(normalizeHeader);
  const used = new Set<number>();
  const result: Mapping = Object.fromEntries(fields.map((f) => [f.key, null]));
  for (const f of fields) {
    for (const syn of f.synonyms) {
      const idx = norm.findIndex((h, i) => h === syn && !used.has(i));
      if (idx >= 0) {
        result[f.key] = idx;
        used.add(idx);
        break;
      }
    }
  }
  for (const f of fields) {
    if (result[f.key] !== null) continue;
    for (const syn of f.synonyms.filter((s) => s.length >= 5)) {
      const idx = norm.findIndex((h, i) => !used.has(i) && h.includes(syn));
      if (idx >= 0) {
        result[f.key] = idx;
        used.add(idx);
        break;
      }
    }
  }
  return result;
}

/** Saved mapping (by header name) applied to a new file; null if any saved header is missing. */
export function mappingFromNames(headers: string[], saved: Record<string, string>, fields: FieldDef[]): Mapping | null {
  const norm = headers.map(normalizeHeader);
  const result: Mapping = Object.fromEntries(fields.map((f) => [f.key, null]));
  for (const [key, name] of Object.entries(saved)) {
    if (!(key in result)) continue;
    const idx = norm.indexOf(normalizeHeader(name));
    if (idx < 0) return null;
    result[key] = idx;
  }
  return result;
}

export function mappingToNames(headers: string[], mapping: Mapping): Record<string, string> {
  return Object.fromEntries(
    Object.entries(mapping)
      .filter(([, idx]) => idx !== null && idx !== undefined && headers[idx] !== undefined)
      .map(([key, idx]) => [key, headers[idx as number]]),
  );
}
