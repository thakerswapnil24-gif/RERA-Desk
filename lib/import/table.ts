/**
 * Reads an uploaded file into a plain table of cells.
 * Supports CSV (comma, semicolon, tab or pipe separated) and Excel .xlsx.
 * Old .xls files are refused with instructions to re-save them.
 */
import ExcelJS from "exceljs";

/** A cell: text, a number, or empty. Excel date cells become "YYYY-MM-DD" text. */
export type RawCell = string | number | null;

export interface RawTable {
  rows: RawCell[][];
  format: "CSV" | "XLSX";
  sheetName: string | null;
}

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 20_000;

/** A problem with the file as a whole (shown to the user as is). */
export class ImportFileError extends Error {}

export function fileFormat(fileName: string): "CSV" | "XLSX" | "XLS" | null {
  const ext = fileName.toLowerCase().split(".").pop();
  if (ext === "csv" || ext === "txt") return "CSV";
  if (ext === "xlsx") return "XLSX";
  if (ext === "xls") return "XLS";
  return null;
}

export async function readTable(fileName: string, bytes: Uint8Array): Promise<RawTable> {
  if (bytes.byteLength === 0) throw new ImportFileError("The file is empty.");
  if (bytes.byteLength > MAX_FILE_BYTES) throw new ImportFileError("The file is larger than 5 MB. Split it into smaller periods.");
  const format = fileFormat(fileName);
  if (format === "XLS") {
    throw new ImportFileError("Old Excel files (.xls) are not supported yet. Open the file in Excel, save it as .xlsx or CSV, and upload that.");
  }
  if (format === null) throw new ImportFileError("Upload a CSV or Excel (.xlsx) file.");
  const table = format === "CSV" ? parseCsv(new TextDecoder("utf-8").decode(bytes)) : await readXlsx(bytes);
  if (table.rows.length > MAX_ROWS) throw new ImportFileError(`The file has ${table.rows.length} rows; the limit is ${MAX_ROWS}. Split it into smaller periods.`);
  if (table.rows.every((r) => r.every((c) => c === null))) throw new ImportFileError("The file has no data.");
  return table;
}

// ---------- CSV ----------

const DELIMITERS = [",", ";", "\t", "|"];

function countOutsideQuotes(line: string, delim: string): number {
  let inQuotes = false;
  let n = 0;
  for (const ch of line) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === delim && !inQuotes) n++;
  }
  return n;
}

/** The delimiter used most often (outside quotes) in the first 30 non-empty lines; comma on a tie. */
export function detectDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "").slice(0, 30);
  let best = ",";
  let bestCount = 0;
  for (const d of DELIMITERS) {
    const count = lines.reduce((acc, l) => acc + countOutsideQuotes(l, d), 0);
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

/** RFC 4180 style: quoted fields may contain the delimiter, line breaks and doubled quotes. */
export function parseCsv(input: string): RawTable {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delim = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field.trim() === "") {
      inQuotes = true;
      field = "";
    } else if (ch === delim) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return {
    rows: rows.map((r) => r.map((c) => (c.trim() === "" ? null : c.trim()))),
    format: "CSV",
    sheetName: null,
  };
}

// ---------- Excel ----------

const pad = (n: number) => String(n).padStart(2, "0");

function cellValue(v: ExcelJS.CellValue): RawCell {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") return v.trim() === "" ? null : v.trim();
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  // Excel stores dates as day numbers; exceljs gives them as UTC dates.
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  if ("richText" in v) return cellValue(v.richText.map((p) => p.text).join(""));
  if ("result" in v) return cellValue((v.result ?? null) as ExcelJS.CellValue);
  if ("text" in v) return cellValue(String(v.text));
  return null; // error values such as #N/A
}

export async function readXlsx(bytes: Uint8Array): Promise<RawTable> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch {
    throw new ImportFileError("Could not read this Excel file. Save it as .xlsx or CSV and upload again.");
  }
  // Use the sheet with the most rows (statements usually have one sheet).
  let sheet: ExcelJS.Worksheet | null = null;
  wb.eachSheet((ws) => {
    if (sheet === null || ws.actualRowCount > sheet.actualRowCount) sheet = ws;
  });
  if (sheet === null) throw new ImportFileError("The Excel file has no sheets.");
  const ws: ExcelJS.Worksheet = sheet;
  // Only rows that hold values are visited, so formatting that reaches row 1,048,576 costs nothing.
  const rows: RawCell[][] = [];
  let lastRow = 0;
  ws.eachRow((row, r) => {
    lastRow = Math.max(lastRow, r);
    if (r > MAX_ROWS) return;
    while (rows.length < r - 1) rows.push([]);
    const cells: RawCell[] = [];
    for (let c = 1; c <= row.cellCount; c++) cells.push(cellValue(row.getCell(c).value));
    rows.push(cells);
  });
  if (lastRow > MAX_ROWS) throw new ImportFileError(`The sheet has data down to row ${lastRow}; the limit is ${MAX_ROWS} rows. Split it into smaller periods.`);
  return { rows, format: "XLSX", sheetName: ws.name };
}
