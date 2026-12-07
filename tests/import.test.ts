/**
 * Worked examples for imports (Phase 1 step 1): reading files, Indian amounts
 * and dates, column mapping, and the bank statement checks.
 */
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { BANK_FIELDS, ExistingLine, checkBankStatement, detectCounterparty, undoBlockers } from "@/lib/import/bank";
import { detectHeaderRow, headersOf, mappingFromNames, mappingToNames, suggestMapping } from "@/lib/import/mapping";
import { detectDateOrder, parseAmount, parseDate } from "@/lib/import/parse";
import { SampleInput, SampleLine, sampleStatement, toCsv } from "@/lib/import/sample";
import { ImportFileError, parseCsv, readTable } from "@/lib/import/table";

const ok = (paise: number, negative = false, marker: "DR" | "CR" | null = null) => ({ kind: "ok", paise, negative, marker });

describe("amounts (to integer paise, no rounding drift)", () => {
  it.each([
    ["1,23,456.78", ok(12345678)],
    ["₹ 1,234", ok(123400)],
    ["Rs. 1,234.50", ok(123450)],
    ["INR500", ok(50000)],
    ["1,234.00 Cr", ok(123400, false, "CR")],
    ["1234.00Dr", ok(123400, false, "DR")],
    ["Dr 500", ok(50000, false, "DR")],
    ["(1,234.00)", ok(123400, true)],
    ["-1234", ok(123400, true)],
    ["1234-", ok(123400, true)],
    [".5", ok(50)],
  ])("%s", (text, expected) => expect(parseAmount(text)).toEqual(expected));

  it("blank and dashes are empty; bad text is an error", () => {
    expect(parseAmount(null)).toEqual({ kind: "empty" });
    expect(parseAmount("-")).toEqual({ kind: "empty" });
    expect(parseAmount("12.345")).toEqual({ kind: "error", message: "has more than 2 decimal places" });
    expect(parseAmount("abc")).toEqual({ kind: "error", message: "is not a number" });
  });

  it("Excel numbers: 0.1 + 0.2 becomes exactly 30 paise; 3 decimals are refused", () => {
    expect(parseAmount(0.1 + 0.2)).toEqual(ok(30));
    expect(parseAmount(-1234.5)).toEqual(ok(123450, true));
    expect(parseAmount(1.005).kind).toBe("error");
  });
});

describe("dates", () => {
  it("04/05 style dates follow the chosen order (Indian banks: day first)", () => {
    expect(parseDate("05/04/2026", "DMY")).toEqual({ kind: "ok", date: "2026-04-05" });
    expect(parseDate("05/04/2026", "MDY")).toEqual({ kind: "ok", date: "2026-05-04" });
    expect(parseDate("05/04/26", "DMY")).toEqual({ kind: "ok", date: "2026-04-05" });
  });
  it.each([
    ["31-03-2026", "2026-03-31"],
    ["05-Apr-2026", "2026-04-05"],
    ["5 April 2026", "2026-04-05"],
    ["Apr 5, 2026", "2026-04-05"],
    ["2026-04-05", "2026-04-05"],
    ["2026-04-05T10:22:11", "2026-04-05"],
    ["05/04/2026 10:22", "2026-04-05"],
  ])("%s", (text, iso) => expect(parseDate(text, "DMY")).toEqual({ kind: "ok", date: iso }));

  it("Excel day number 45658 is 1 Jan 2025", () => {
    expect(parseDate(45658, "DMY")).toEqual({ kind: "ok", date: "2025-01-01" });
  });
  it("impossible dates are errors", () => {
    expect(parseDate("31/02/2026", "DMY")).toEqual({ kind: "error", message: "is not a real calendar date" });
    expect(parseDate("hello", "DMY").kind).toBe("error");
    expect(parseDate(12.5, "DMY").kind).toBe("error");
  });
  it("detects day-first or month-first from the column", () => {
    expect(detectDateOrder(["05/04/2026", "13/04/2026"])).toEqual({ order: "DMY", certain: true });
    expect(detectDateOrder(["04/13/2026"])).toEqual({ order: "MDY", certain: true });
    expect(detectDateOrder(["05/04/2026"])).toEqual({ order: "DMY", certain: false });
    expect(detectDateOrder(["2026-04-05"])).toEqual({ order: "DMY", certain: true });
  });
});

describe("reading files", () => {
  it("CSV: quotes, commas and line breaks inside quotes, doubled quotes, BOM, CRLF", () => {
    const t = parseCsv('﻿Date,Narration,Amount\r\n01/04/2026,"NEFT, ""A-101""\nsecond line","1,00,000.00"\r\n');
    expect(t.rows).toEqual([
      ["Date", "Narration", "Amount"],
      ["01/04/2026", 'NEFT, "A-101"\nsecond line', "1,00,000.00"],
    ]);
  });
  it("CSV: semicolon or tab separated files are detected", () => {
    expect(parseCsv("a;b;c\n1;2;3").rows[1]).toEqual(["1", "2", "3"]);
    expect(parseCsv("a\tb\n1\t2").rows[1]).toEqual(["1", "2"]);
  });
  it("Excel .xlsx: date cells become YYYY-MM-DD, numbers stay numbers", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Statement");
    ws.addRow(["Txn Date", "Description", "Deposit Amt"]);
    ws.addRow([new Date(Date.UTC(2026, 3, 5)), { richText: [{ text: "NEFT " }, { text: "CR" }] }, 100000.5]);
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const t = await readTable("statement.xlsx", bytes);
    expect(t.format).toBe("XLSX");
    expect(t.rows[1]).toEqual(["2026-04-05", "NEFT CR", 100000.5]);
  });
  it("refuses .xls, unknown types and empty files with a clear message", async () => {
    await expect(readTable("old.xls", new Uint8Array([1]))).rejects.toThrow(/save it as \.xlsx or CSV/);
    await expect(readTable("scan.pdf", new Uint8Array([1]))).rejects.toThrow(ImportFileError);
    await expect(readTable("empty.csv", new Uint8Array())).rejects.toThrow(/empty/);
  });
});

// A statement with three preamble lines, as many banks export.
const STATEMENT = [
  "Statement of Account,,,,,,",
  "Account No: XXXXXXXX0117,,,,,,",
  "Period: 01/04/2026 to 03/04/2026,,,,,,",
  "Txn Date,Value Date,Description,Chq./Ref.No.,Withdrawal Amt,Deposit Amt,Closing Balance",
  '01/04/2026,01/04/2026,NEFT CR UNIT A-101,N123,,"1,00,000.00","1,00,000.00"',
  '01/04/2026,01/04/2026,SWEEP TO 50200000000127,,"70,000.00",,"30,000.00"',
  "01/04/2026,01/04/2026,SWEEP TO 50200000000137,,30000.00,,0.00",
  '02/04/2026,02/04/2026,UPI CR UNIT B-202,U999,,"50,000.00","50,000.00"',
  '03/04/2026,03/04/2026,SWEEP TO 50200000000127,,"35,000.00",,"15,000.00"',
  ",,Closing balance,,,,15000.00",
].join("\n");

const existing: ExistingLine[] = [
  { date: "2026-04-01", debit: 0, credit: 10_000_000, narration: "NEFT CR UNIT A-101", reference: "N123" },
  { date: "2026-04-01", debit: 7_000_000, credit: 0, narration: "SWEEP TO 50200000000127", reference: null },
  { date: "2026-04-01", debit: 3_000_000, credit: 0, narration: "SWEEP TO 50200000000137", reference: null },
];
const opts = { dateOrder: "DMY" as const, today: "2026-04-10", existing, locked: [] };

function prepare(csv: string) {
  const table = parseCsv(csv);
  const headerRow = detectHeaderRow(table.rows, BANK_FIELDS);
  const headers = headersOf(table, headerRow);
  return { table, headerRow, headers, mapping: suggestMapping(headers, BANK_FIELDS) };
}

describe("column mapping", () => {
  it("finds the header row below the preamble and suggests every column", () => {
    const { headerRow, mapping } = prepare(STATEMENT);
    expect(headerRow).toBe(3);
    expect(mapping).toEqual({ date: 0, narration: 2, reference: 3, debit: 4, credit: 5, amount: null, drcr: null, balance: 6 });
  });
  it("a saved mapping (by header name) is reused when the columns move", () => {
    const { headers, mapping } = prepare(STATEMENT);
    const saved = mappingToNames(headers, mapping);
    const moved = ["Description", "Txn Date", "Chq./Ref.No.", "Deposit Amt", "Withdrawal Amt", "Closing Balance"];
    expect(mappingFromNames(moved, saved, BANK_FIELDS)).toMatchObject({ date: 1, narration: 0, credit: 3, debit: 4, balance: 5 });
    expect(mappingFromNames(["Date", "Narration"], saved, BANK_FIELDS)).toBeNull();
  });
});

describe("bank statement checks", () => {
  it("Example 1 - overlap with lines on file: 3 skipped as already on file, 2 new, balances follow", () => {
    const { table, headerRow, headers, mapping } = prepare(STATEMENT);
    const c = checkBankStatement(table, headerRow, headers, mapping, opts);
    expect(c.errors).toBe(0);
    expect(c.duplicates).toHaveLength(3);
    expect(c.toImport.map((r) => [r.rowNumber, r.date, r.debit, r.credit])).toEqual([
      [8, "2026-04-02", 0, 5_000_000],
      [9, "2026-04-03", 3_500_000, 0],
    ]);
    expect(c.totals).toEqual({ debit: 3_500_000, credit: 5_000_000 });
    expect(c.ignoredLines).toBe(1); // the closing balance line
    expect(c.period).toEqual({ from: "2026-04-01", to: "2026-04-03" });
    expect(c.canImport).toBe(true);
  });

  it("Example 2 - each mistake is reported once, on its own row, and blocks the import", () => {
    const csv = [
      "Txn Date,Description,Chq./Ref.No.,Withdrawal Amt,Deposit Amt,Closing Balance",
      "01/04/2026,NEFT CR UNIT A-101,N123,,100000.00,100000.00", // row 2: on file
      "31/02/2026,BAD DATE,,,500.00,100500.00", // row 3: impossible date
      "02/04/2026,BOTH SIDES,,10.00,20.00,100510.00", // row 4: debit and credit
      "02/04/2026,TEXT AMOUNT,,,abc,100510.00", // row 5: not a number
      "03/04/2026,UPI CR UNIT C-303,U1,,1000.00,999999.00", // row 6: balance does not follow
      "04/04/2026,NEFT CR UNIT A-104,,,2000.00,1001999.00", // row 7: fine
      ",  multi-line narration continues,,,,", // row 8: narration wraps onto a second line
      "20/04/2026,FUTURE,,,10.00,1002009.00", // row 9: after 'today'
    ].join("\n");
    const { table, headerRow, headers, mapping } = prepare(csv);
    const c = checkBankStatement(table, headerRow, headers, mapping, opts);
    const errors = c.issues.filter((i) => i.level === "ERROR").map((i) => [i.rowNumber, i.message.split(".")[0]]);
    expect(errors).toEqual([
      [3, "Date is not a real calendar date"],
      [4, "Row has both a debit and a credit"],
      [5, "Credit is not a number"],
      [6, "Balance does not follow from row 5: expected ₹1,01,510"], // compared with the balance printed on row 5, so rows 3-5 do not set it off
      [9, "Date 20 Apr 2026 is in the future"],
    ]);
    expect(c.toImport.find((r) => r.rowNumber === 7)?.narration).toBe("NEFT CR UNIT A-104 multi-line narration continues");
    expect(c.canImport).toBe(false);
  });

  it("Example 3 - newest-first file with one amount column and a Dr/Cr column", () => {
    const csv = [
      "Date,Particulars,Amount,Dr/Cr,Balance",
      "03/04/2026,SWEEP TO 50200000000127,700.00,DR,300.00",
      "02/04/2026,NEFT CR UNIT A-102,1000.00,CR,1000.00",
    ].join("\n");
    const { table, headerRow, headers, mapping } = prepare(csv);
    expect(mapping).toMatchObject({ date: 0, narration: 1, amount: 2, drcr: 3, balance: 4, debit: null, credit: null });
    const c = checkBankStatement(table, headerRow, headers, mapping, { ...opts, existing: [] });
    expect(c.newestFirst).toBe(true);
    expect(c.rows.map((r) => [r.date, r.debit, r.credit])).toEqual([
      ["2026-04-02", 0, 100_000],
      ["2026-04-03", 70_000, 0],
    ]);
    expect(c.errors).toBe(0);
  });

  it("Example 4 - a new row in a locked quarter is refused; the same row already on file is fine", () => {
    const { table, headerRow, headers, mapping } = prepare(STATEMENT);
    const locked = [{ start: "2026-04-01", end: "2026-06-30", label: "Q1 FY2026-27" }];
    const c = checkBankStatement(table, headerRow, headers, mapping, { ...opts, locked });
    expect(c.issues.filter((i) => i.level === "ERROR").map((i) => i.rowNumber)).toEqual([8, 9]);
    expect(c.duplicates).toHaveLength(3);
    expect(c.canImport).toBe(false);
  });

  it("Example 5 - same date and amount but a different narration is imported with a warning", () => {
    const csv = ["Txn Date,Description,Deposit Amt", "01/04/2026,NEFT CR A101 RECEIVED,100000.00"].join("\n");
    const { table, headerRow, headers, mapping } = prepare(csv);
    const c = checkBankStatement(table, headerRow, headers, mapping, opts);
    expect(c.toImport).toHaveLength(1);
    expect(c.issues.map((i) => [i.level, i.message.split(":")[0]])).toEqual([["WARNING", "Possible duplicate"]]);
    expect(c.canImport).toBe(true);
  });

  it("Example 6 - mapping mistakes are explained before any row is read", () => {
    const { table, headerRow, headers, mapping } = prepare(STATEMENT);
    const c1 = checkBankStatement(table, headerRow, headers, { ...mapping, date: null }, opts);
    expect(c1.issues[0].message).toMatch(/transaction date/);
    const c2 = checkBankStatement(table, headerRow, headers, { ...mapping, amount: 4 }, opts);
    expect(c2.issues.map((i) => i.message).join(" ")).toMatch(/either debit\/credit columns or a single amount column/);
    expect(c2.canImport).toBe(false);
  });
});

describe("sweep detection in imported narrations", () => {
  const others = [{ accountNo: "50200000000127" }, { accountNo: "50200000000137" }];
  it("full or masked account numbers identify the destination account", () => {
    expect(detectCounterparty("TRF TO 50200000000127 RETENTION", null, others)).toBe("50200000000127");
    expect(detectCounterparty("AUTO SWEEP TO A/C XXXXXXXX0137", null, others)).toBe("50200000000137");
  });
  it("no match or too few digits gives null (reconciliation then flags the debit for review)", () => {
    expect(detectCounterparty("CHQ PAID 401169", null, others)).toBeNull();
    expect(detectCounterparty("SWEEP XX27", null, others)).toBeNull();
  });
});

describe("wrong account", () => {
  const collection = { accountNo: "50200000000117", label: "Collection a/c" };
  const retention = { accountNo: "50200000000127", label: "Retention a/c" };
  const transaction = { accountNo: "50200000000137", label: "Transaction a/c" };

  it("Example 7 - the collection statement (XXXXXXXX0117 at the top) uploaded as the retention account is refused", () => {
    const { table, headerRow, headers, mapping } = prepare(STATEMENT);
    const c = checkBankStatement(table, headerRow, headers, mapping, { ...opts, account: { chosen: retention, others: [collection, transaction] } });
    expect(c.errors).toBe(1);
    expect(c.issues[0]).toMatchObject({ level: "ERROR", rowNumber: null, value: "…0117" });
    expect(c.issues[0].message).toMatch(/shows account …0117, which is this project's Collection a\/c, but the file is being imported into the Retention a\/c/);
    expect(c.rows).toHaveLength(5); // rows are still read, so every other problem shows at the same time
    expect(c.canImport).toBe(false);
  });

  it("the right account passes, and a file with no account number at the top is not judged", () => {
    const { table, headerRow, headers, mapping } = prepare(STATEMENT);
    expect(checkBankStatement(table, headerRow, headers, mapping, { ...opts, account: { chosen: collection, others: [retention, transaction] } }).errors).toBe(0);
    const bare = prepare(STATEMENT.split("\n").slice(3).join("\n"));
    const c = checkBankStatement(bare.table, bare.headerRow, bare.headers, bare.mapping, { ...opts, account: { chosen: retention, others: [collection, transaction] } });
    expect(c.issues.some((i) => /shows account/.test(i.message))).toBe(false);
  });
});

describe("undo", () => {
  const locked = [{ start: "2026-04-01", end: "2026-06-30", label: "Q1 FY2026-27" }];
  it("Example 8 - not possible once a row falls in a locked quarter or a withdrawal record points to it", () => {
    expect(undoBlockers([{ date: "2026-07-01", withdrawalId: null }], locked)).toEqual([]);
    expect(
      undoBlockers(
        [
          { date: "2026-06-30", withdrawalId: null },
          { date: "2026-07-01", withdrawalId: "w1" },
        ],
        locked,
      ),
    ).toEqual(["1 row is dated in Q1 FY2026-27, which is locked (marked submitted on portal).", "1 row is linked to a withdrawal record."]);
  });
});

describe("sample statements (demo aid) read back through the import", () => {
  // ₹50,000 and ₹2,00,000 received and swept 70:30 the same day; balances start at zero.
  const lines: SampleLine[] = [
    { date: "2026-10-03", narration: "NEFT CR - BUYER PAYMENT", reference: "UTR0001", debit: 0, credit: 5_000_000 },
    { date: "2026-10-03", narration: "AUTO SWEEP TO RERA RETENTION A/C", reference: null, debit: 3_500_000, credit: 0 },
    { date: "2026-10-03", narration: "AUTO SWEEP TO RERA TRANSACTION A/C", reference: null, debit: 1_500_000, credit: 0 },
    { date: "2026-10-15", narration: "CHEQUE CR - BUYER PAYMENT", reference: "CHQ000123", debit: 0, credit: 20_000_000 },
    { date: "2026-10-15", narration: "AUTO SWEEP TO RERA RETENTION A/C", reference: null, debit: 14_000_000, credit: 0 },
    { date: "2026-10-15", narration: "AUTO SWEEP TO RERA TRANSACTION A/C", reference: null, debit: 6_000_000, credit: 0 },
  ];
  const input: SampleInput = {
    bankName: "Demo Bank Ltd",
    branch: "Navrangpura, Ahmedabad",
    accountNo: "DEMO1100117",
    accountLabel: "Collection a/c",
    from: "2026-10-01",
    to: "2026-10-20",
    openingBalance: 0,
    lines,
    newLine: { date: "2026-10-20", narration: "NEFT CR - BUYER PAYMENT", reference: "DEMOUTR2026102077", debit: 0, credit: 25_000_000 },
  };
  const sampleOpts = {
    dateOrder: "DMY" as const,
    today: "2026-10-20",
    existing: lines.map((l) => ({ ...l })),
    locked: [],
    account: {
      chosen: { accountNo: "DEMO1100117", label: "Collection a/c" },
      others: [
        { accountNo: "DEMO1200127", label: "Retention a/c" },
        { accountNo: "DEMO1300137", label: "Transaction a/c" },
      ],
    },
  };

  it("clean sample (Excel, newest first): all 6 rows already on file are skipped, the 1 new credit is imported", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Statement").addRows(sampleStatement(input, "clean"));
    const table = await readTable("sample.xlsx", new Uint8Array(await wb.xlsx.writeBuffer()));
    const headerRow = detectHeaderRow(table.rows, BANK_FIELDS);
    expect(headerRow).toBe(6); // below 5 title lines and a blank line
    const headers = headersOf(table, headerRow);
    const mapping = suggestMapping(headers, BANK_FIELDS);
    expect(mapping).toMatchObject({ date: 0, narration: 2, reference: 3, debit: 4, credit: 5, balance: 6 });
    const c = checkBankStatement(table, headerRow, headers, mapping, sampleOpts);
    expect(c.errors).toBe(0);
    expect(c.newestFirst).toBe(true);
    expect(c.duplicates).toHaveLength(6);
    expect(c.toImport.map((r) => [r.date, r.credit, r.reference, r.balance])).toEqual([["2026-10-20", 25_000_000, "DEMOUTR2026102077", 25_000_000]]);
    expect(c.ignoredLines).toBe(1); // the total line
    expect(c.canImport).toBe(true);
  });

  it("sample with mistakes (CSV): the row left out and the month-first date are each reported on their own row", async () => {
    const csv = toCsv(sampleStatement(input, "mistakes"));
    const table = await readTable("sample.csv", new TextEncoder().encode(csv));
    const headerRow = detectHeaderRow(table.rows, BANK_FIELDS);
    expect(headerRow).toBe(3);
    const headers = headersOf(table, headerRow);
    const c = checkBankStatement(table, headerRow, headers, suggestMapping(headers, BANK_FIELDS), sampleOpts);
    // Rows 5-7: 3 Oct. The 15 Oct credit (₹2,00,000) is left out, so row 8's balance (₹60,000) does not follow from row 7 (₹0).
    // Row 9 has 15 Oct written as 10/15/2026.
    expect(c.issues.filter((i) => i.level === "ERROR").map((i) => [i.rowNumber, i.message.split(":")[0].split(".")[0]])).toEqual([
      [8, "Balance does not follow from row 7"],
      [9, "Date is not a real calendar date"],
    ]);
    expect(c.canImport).toBe(false);
  });
});

describe("CSV written by the app", () => {
  it("quotes commas and quotes; text that would run as a spreadsheet formula is neutralised", () => {
    expect(toCsv([["a,b", 'say "hi"', null, 12.5, "-1234.50"]])).toBe('"a,b","say ""hi""",,12.5,-1234.50\r\n');
    expect(toCsv([["=HYPERLINK(1)", "+91 98", "@SUM(A1)", "- DEMO"]])).toBe("'=HYPERLINK(1),'+91 98,'@SUM(A1),'- DEMO\r\n");
  });
});

describe("large Excel sheets", () => {
  it("rows without values are skipped cheaply; data beyond row 20,000 is refused", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("S");
    ws.getCell("A1").value = "Date";
    ws.getCell("A3").value = "x";
    const t = await readTable("gap.xlsx", new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(t.rows).toEqual([["Date"], [], ["x"]]);
    ws.getCell("A20001").value = "y";
    await expect(readTable("big.xlsx", new Uint8Array(await wb.xlsx.writeBuffer()))).rejects.toThrow(/row 20001/);
  });
});
