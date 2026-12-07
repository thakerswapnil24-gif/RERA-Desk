/**
 * DEMO SEED DATA - entirely fictitious.
 * Names contain "Demo", registration numbers start with DEMO/, PANs use an
 * invalid 4th character (Z), phone numbers start with 00000 and emails use
 * example.com, so nothing can match a real person, firm or account.
 *
 * Dates are relative to the day you run the seed (or DEMO_TODAY), so the demo
 * always shows a current quarter, an upcoming QPR and recent activity.
 * Re-run `npm run db:seed` before a demo to refresh.
 *
 * Planted issues (so every screen has something to show):
 *   Demo Heights   - receipt missing from bank, short sweep, late sweep
 *   Demo Residency - transaction a/c in Maharashtra, cheque paid from collection a/c,
 *                    unswept funds, QPR overdue, registration expiring in 40 days,
 *                    same CA firm for Form 3 and Form 5
 *   Demo Greens    - unidentified credit, sweep leg missing, withdrawal above
 *                    physical headroom, withdrawal without Form 3, Form 5 overdue
 */
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { encryptPII } from "@/lib/crypto";
import { ISODate, addDays, daysBetween, endOfMonthAfter, lastDayOfMonth, maxDate, minDate, todayIST } from "@/lib/dates";
import { FyQuarter, addQuarters, fyEnd, fyStartYearOf, quarterOf, quarterRange } from "@/lib/fy";
import { Paise, crore, formatINR, lakh, mulBps, rupees, toDb } from "@/lib/money";
import { getRule } from "@/rules/gujarat";
import { analyseProject, loadProject } from "@/lib/project-data";

// ---------- deterministic random numbers ----------
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261207);
const int = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const toRupee = (p: Paise) => Math.round(p / 100) * 100;
const floorLakh = (p: Paise) => Math.floor(p / lakh(1)) * lakh(1);

// ---------- calendar anchors ----------
const today = todayIST();
const Q0 = quarterOf(today);
const qEnd = (k: number) => quarterRange(addQuarters(Q0, k)).end;
const registeredOn = addDays(quarterRange(addQuarters(Q0, -5)).start, 14);
const SEEDED_QUARTERS = [-3, -2, -1, 0];
const qprDue = (fq: FyQuarter) => {
  const end = quarterRange(fq).end;
  return addDays(end, getRule("qpr.window", addDays(end, 1)).value.dueDaysAfterQuarterEnd);
};

// ---------- people ----------
const PROFESSIONALS = {
  mehta: { type: "CA", name: "CA K. Mehta", firmName: "Mehta Demo & Associates", entityKey: "FRN-DEMO-101", membershipNo: "DEMO-CA-1001" },
  shah: { type: "CA", name: "CA R. Shah", firmName: "Shah Demo & Co.", entityKey: "FRN-DEMO-202", membershipNo: "DEMO-CA-2002" },
  desai: { type: "CA", name: "CA P. Desai", firmName: "Desai Demo LLP", entityKey: "FRN-DEMO-303", membershipNo: "DEMO-CA-3003" },
  patel: { type: "ARCHITECT", name: "Ar. N. Patel", firmName: "Patel Demo Architects", entityKey: "COA-DEMO-11", membershipNo: "DEMO-AR-0011" },
  joshi: { type: "ARCHITECT", name: "Ar. S. Joshi", firmName: "Joshi Demo Studio", entityKey: "COA-DEMO-22", membershipNo: "DEMO-AR-0022" },
  trivedi: { type: "ENGINEER", name: "Er. M. Trivedi", firmName: "Trivedi Demo Consultants", entityKey: "ENG-DEMO-33", membershipNo: "DEMO-EN-0033" },
  parikh: { type: "ENGINEER", name: "Er. H. Parikh", firmName: "Parikh Demo Structurals", entityKey: "ENG-DEMO-44", membershipNo: "DEMO-EN-0044" },
} as const;
type ProKey = keyof typeof PROFESSIONALS;

const FIRST = ["Aarav", "Diya", "Vivaan", "Ananya", "Kabir", "Isha", "Reyansh", "Myra", "Arjun", "Saanvi", "Dhruv", "Kiara", "Yash", "Riya", "Neel", "Tara"];
const LAST = ["Shah", "Patel", "Desai", "Mehta", "Joshi", "Trivedi", "Parikh", "Vyas", "Bhatt", "Pandya", "Modi", "Rana", "Dave", "Thakkar"];

// ---------- payment plan (construction-linked), shares in bps ----------
const MILESTONES = [
  { seq: 1, label: "On booking", pctBps: 1000, triggerPctBps: 0 },
  { seq: 2, label: "On agreement", pctBps: 1000, triggerPctBps: 0 },
  { seq: 3, label: "On plinth", pctBps: 1500, triggerPctBps: 1000 },
  { seq: 4, label: "On 25% of slabs", pctBps: 1000, triggerPctBps: 2000 },
  { seq: 5, label: "On 50% of slabs", pctBps: 1000, triggerPctBps: 3000 },
  { seq: 6, label: "On 75% of slabs", pctBps: 1000, triggerPctBps: 4000 },
  { seq: 7, label: "On 100% of slabs", pctBps: 1000, triggerPctBps: 5000 },
  { seq: 8, label: "On finishing", pctBps: 1000, triggerPctBps: 7500 },
  { seq: 9, label: "On possession", pctBps: 1500, triggerPctBps: 10000 },
];

interface Bank {
  bankName: string;
  branch: string;
  state: string;
  ifsc: string;
}

interface Spec {
  code: "P1" | "P2" | "P3";
  firm: "A" | "B";
  name: string;
  district: string;
  regNo: string;
  phases: { name: string; prefix: string; floors: number; perFloor: number }[];
  unitType: (n: number) => { type: string; area: [number, number]; priceLakh: [number, number] };
  estLand: Paise;
  estConstruction: Paise;
  completion: number[]; // bps at registration, end of Q-5..Q-1, today
  bookedShare: number;
  validTill: ISODate;
  bank: Bank;
  transactionBank?: Bank;
  team: { architect: ProKey; engineer: ProKey; ca: ProKey; auditor: ProKey };
  withdrawShare: number; // share of headroom normally withdrawn
}

const SPECS: Spec[] = [
  {
    code: "P1",
    firm: "A",
    name: "Demo Heights",
    district: "Ahmedabad",
    regNo: "DEMO/GJ/AHMEDABAD/P0001",
    phases: [
      { name: "Tower A", prefix: "A", floors: 6, perFloor: 4 },
      { name: "Tower B", prefix: "B", floors: 6, perFloor: 4 },
    ],
    unitType: (n) => (n <= 2 ? { type: "3BHK", area: [95, 110], priceLakh: [95, 125] } : { type: "2BHK", area: [70, 80], priceLakh: [68, 85] }),
    estLand: crore(8),
    estConstruction: crore(20),
    completion: [500, 1200, 2000, 3000, 4000, 5000, 5500],
    bookedShare: 0.78,
    validTill: qEnd(8),
    bank: { bankName: "Demo Bank Ltd", branch: "Navrangpura, Ahmedabad", state: "Gujarat", ifsc: "DEMO0AHM001" },
    team: { architect: "patel", engineer: "trivedi", ca: "mehta", auditor: "shah" },
    withdrawShare: 0.85,
  },
  {
    code: "P2",
    firm: "A",
    name: "Demo Residency",
    district: "Vadodara",
    regNo: "DEMO/GJ/VADODARA/P0002",
    phases: [{ name: "Tower 1", prefix: "T1", floors: 10, perFloor: 4 }],
    unitType: (n) => (n <= 3 ? { type: "2BHK", area: [60, 68], priceLakh: [48, 58] } : { type: "3BHK", area: [80, 88], priceLakh: [65, 75] }),
    estLand: crore(4),
    estConstruction: crore(10.5),
    completion: [1500, 2500, 3500, 4500, 5500, 6200, 6800],
    bookedShare: 0.7,
    validTill: addDays(today, 40),
    bank: { bankName: "Demo Bank Ltd", branch: "Alkapuri, Vadodara", state: "Gujarat", ifsc: "DEMO0VAD002" },
    transactionBank: { bankName: "Demo Bank Ltd", branch: "Fort, Mumbai", state: "Maharashtra", ifsc: "DEMO0MUM009" },
    team: { architect: "patel", engineer: "parikh", ca: "shah", auditor: "shah" },
    withdrawShare: 0.85,
  },
  {
    code: "P3",
    firm: "B",
    name: "Demo Greens",
    district: "Surat",
    regNo: "DEMO/GJ/SURAT/P0003",
    phases: [
      { name: "Wing A", prefix: "WA", floors: 4, perFloor: 4 },
      { name: "Wing B", prefix: "WB", floors: 4, perFloor: 4 },
    ],
    unitType: (n) => (n <= 2 ? { type: "2BHK", area: [58, 66], priceLakh: [40, 52] } : { type: "3BHK", area: [75, 85], priceLakh: [58, 68] }),
    estLand: crore(3),
    estConstruction: crore(6.5),
    completion: [0, 600, 1200, 2000, 2800, 3800, 4200],
    bookedShare: 0.85,
    validTill: qEnd(10),
    bank: { bankName: "Sample Co-operative Bank Ltd", branch: "Athwa Lines, Surat", state: "Gujarat", ifsc: "DEMO0SUR003" },
    team: { architect: "joshi", engineer: "trivedi", ca: "desai", auditor: "mehta" },
    withdrawShare: 0.5,
  },
];

// ---------- helpers ----------
const anchors: ISODate[] = [registeredOn, qEnd(-5), qEnd(-4), qEnd(-3), qEnd(-2), qEnd(-1), today];

function completionAt(spec: Spec, date: ISODate): number {
  const c = spec.completion;
  if (date <= anchors[0]) return c[0];
  for (let i = 1; i < anchors.length; i++) {
    if (date <= anchors[i]) {
      const span = daysBetween(anchors[i - 1], anchors[i]) || 1;
      return Math.round(c[i - 1] + ((c[i] - c[i - 1]) * daysBetween(anchors[i - 1], date)) / span);
    }
  }
  return c[c.length - 1];
}

function dateWhenReaches(spec: Spec, bps: number): ISODate | null {
  const c = spec.completion;
  if (bps <= c[0]) return anchors[0];
  for (let i = 1; i < anchors.length; i++) {
    if (bps <= c[i]) {
      const span = daysBetween(anchors[i - 1], anchors[i]);
      return addDays(anchors[i - 1], Math.ceil((span * (bps - c[i - 1])) / (c[i] - c[i - 1])));
    }
  }
  return null;
}

const certifiedAt = (spec: Spec, date: ISODate) => Math.round(completionAt(spec, date) / 25) * 25;

let refSeq = 1000;
let buyerSeq = 0;

async function wipe() {
  await prisma.accessLog.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.formStatus.deleteMany();
  await prisma.withdrawal.deleteMany();
  await prisma.certificate.deleteMany();
  await prisma.assignment.deleteMany();
  await prisma.phaseProgress.deleteMany();
  await prisma.annualAudit.deleteMany();
  await prisma.quarter.deleteMany();
  await prisma.receipt.deleteMany();
  await prisma.demand.deleteMany();
  await prisma.bankLine.deleteMany();
  await prisma.bankAccount.deleteMany();
  await prisma.costEntry.deleteMany();
  await prisma.milestone.deleteMany();
  await prisma.unit.deleteMany();
  await prisma.buyer.deleteMany();
  await prisma.phase.deleteMany();
  await prisma.project.deleteMany();
  await prisma.user.deleteMany();
  await prisma.professional.deleteMany();
  await prisma.firm.deleteMany();
}

async function main() {
  console.log(`Seeding demo data as of ${today} (registration date ${registeredOn})...`);
  await wipe();

  const firms = {
    A: await prisma.firm.create({ data: { name: "Sarvam Demo Developers LLP", city: "Ahmedabad", managedService: true } }),
    B: await prisma.firm.create({ data: { name: "Vasant Demo Infra Pvt Ltd", city: "Surat", managedService: true } }),
  };

  const pros = {} as Record<ProKey, string>;
  for (const [key, p] of Object.entries(PROFESSIONALS) as [ProKey, (typeof PROFESSIONALS)[ProKey]][]) {
    const row = await prisma.professional.create({ data: { ...p, email: `${key}@example.com` } });
    pros[key] = row.id;
  }

  // Fixed user ids so the role switcher keeps working after a re-seed.
  await prisma.user.createMany({
    data: [
      { id: "user-promoter-a", name: "Owner - Sarvam Demo Developers", role: "PROMOTER", title: "Owner", firmId: firms.A.id },
      { id: "user-promoter-b", name: "Accounts - Vasant Demo Infra", role: "PROMOTER", title: "Accounts", firmId: firms.B.id },
      { id: "user-ca-mehta", name: "CA K. Mehta (professional)", role: "PROFESSIONAL", professionalId: pros.mehta },
      { id: "user-ar-patel", name: "Ar. N. Patel (professional)", role: "PROFESSIONAL", professionalId: pros.patel },
      { id: "user-coordinator", name: "RERA Desk coordinator", role: "COORDINATOR" },
      { id: "user-admin", name: "Admin", role: "ADMIN" },
    ],
  });

  const structure = getRule("bank.accountStructure", today).value;

  for (const [pIndex, spec] of SPECS.entries()) {
    const firmId = firms[spec.firm].id;
    const project = await prisma.project.create({
      data: {
        firmId,
        name: spec.name,
        regNo: spec.regNo,
        district: spec.district,
        registeredOn,
        validTill: spec.validTill,
        estLandCostPaise: toDb(spec.estLand),
        estConstructionCostPaise: toDb(spec.estConstruction),
      },
    });

    // bank accounts
    const acctNo = (t: number) => `DEMO${pIndex + 1}${t}00${pIndex + 1}${t}7`;
    const accounts = {
      COLLECTION: { id: randomUUID(), no: acctNo(1), bank: spec.bank },
      RETENTION: { id: randomUUID(), no: acctNo(2), bank: spec.bank },
      TRANSACTION: { id: randomUUID(), no: acctNo(3), bank: spec.transactionBank ?? spec.bank },
    };
    await prisma.bankAccount.createMany({
      data: (Object.entries(accounts) as [keyof typeof accounts, (typeof accounts)["COLLECTION"]][]).map(([type, a]) => ({
        id: a.id,
        projectId: project.id,
        type,
        bankName: a.bank.bankName,
        branch: a.bank.branch,
        branchState: a.bank.state,
        ifsc: a.bank.ifsc,
        accountNumber: a.no,
        openedOn: registeredOn,
      })),
    });

    // phases, milestones
    const milestoneIds = MILESTONES.map(() => randomUUID());
    await prisma.milestone.createMany({ data: MILESTONES.map((m, i) => ({ id: milestoneIds[i], projectId: project.id, ...m })) });

    const unitRows: Parameters<typeof prisma.unit.createMany>[0]["data"] = [];
    const buyerRows: Parameters<typeof prisma.buyer.createMany>[0]["data"] = [];
    const demandRows: Parameters<typeof prisma.demand.createMany>[0]["data"] = [];
    const receiptRows: {
      id: string;
      unitId: string;
      receivedOn: ISODate;
      amount: Paise;
      mode: string;
      reference: string;
    }[] = [];
    const phaseIds: string[] = [];

    for (const ph of spec.phases) {
      const phase = await prisma.phase.create({ data: { projectId: project.id, name: ph.name, floorsPlanned: ph.floors } });
      phaseIds.push(phase.id);
      for (let floor = 1; floor <= ph.floors; floor++) {
        for (let n = 1; n <= ph.perFloor; n++) {
          const t = spec.unitType(n);
          const unitId = randomUUID();
          const booked = rand() < spec.bookedShare;
          const value = booked ? lakh(int(t.priceLakh[0] * 10, t.priceLakh[1] * 10) / 10) : null;
          const span = daysBetween(registeredOn, today) - 25;
          const bookedOn = booked ? addDays(registeredOn, Math.floor(Math.pow(rand(), 1.6) * span)) : null;
          let buyerId: string | null = null;
          if (booked) {
            buyerSeq++;
            buyerId = randomUUID();
            const seq = String(buyerSeq).padStart(4, "0");
            buyerRows.push({
              id: buyerId,
              firmId,
              name: `${pick(FIRST)} ${pick(LAST)}`,
              panEnc: encryptPII(`DEMZ${String.fromCharCode(65 + (buyerSeq % 26))}${seq}K`),
              phoneEnc: encryptPII(`+91 00000 ${String(buyerSeq).padStart(5, "0")}`),
              emailEnc: encryptPII(`buyer${seq}@example.com`),
            });
          }
          unitRows.push({
            id: unitId,
            projectId: project.id,
            phaseId: phase.id,
            unitNo: `${ph.prefix}-${floor}0${n}`,
            unitType: t.type,
            carpetAreaSqm: int(t.area[0], t.area[1]),
            status: !booked ? "AVAILABLE" : addDays(bookedOn!, 30) <= today ? "AGREEMENT_SIGNED" : "BOOKED",
            agreementValuePaise: value === null ? null : toDb(value),
            bookedOn,
            buyerId,
          });

          // demands and receipts
          if (booked && value !== null && bookedOn) {
            for (const [i, m] of MILESTONES.entries()) {
              let raised: ISODate | null;
              if (m.seq === 1) raised = bookedOn;
              else if (m.seq === 2) raised = addDays(bookedOn, 30);
              else {
                const reach = dateWhenReaches(spec, m.triggerPctBps);
                raised = reach ? maxDate(reach, addDays(bookedOn, 30)) : null;
              }
              if (!raised || raised > today) continue;
              const amount = toRupee(mulBps(value, m.pctBps));
              demandRows.push({ unitId, milestoneId: milestoneIds[i], raisedOn: raised, dueOn: addDays(raised, 15), amountPaise: toDb(amount) });
              const r = rand();
              let paid = 0;
              let paidOn = raised;
              if (r < 0.86) {
                paid = amount;
                paidOn = addDays(raised, int(1, 18));
              } else if (r < 0.92) {
                paid = toRupee(mulBps(amount, 6000));
                paidOn = addDays(raised, int(5, 25));
              }
              if (paid > 0 && paidOn <= today) {
                const mode = paid >= lakh(2) ? pick(["NEFT", "RTGS", "CHEQUE"] as const) : pick(["NEFT", "UPI", "CHEQUE"] as const);
                refSeq++;
                const reference =
                  mode === "CHEQUE" ? `CHQ ${String(400000 + refSeq)}` : mode === "UPI" ? `DEMOUPI${String(refSeq).padStart(8, "0")}` : `DEMOUTR${String(refSeq).padStart(8, "0")}`;
                receiptRows.push({ id: randomUUID(), unitId, receivedOn: paidOn, amount: paid, mode, reference });
              }
            }
          }
        }
      }
    }
    await prisma.buyer.createMany({ data: buyerRows });
    await prisma.unit.createMany({ data: unitRows });
    await prisma.demand.createMany({ data: demandRows });
    await prisma.receipt.createMany({
      data: receiptRows.map((r) => ({
        id: r.id,
        unitId: r.unitId,
        receivedOn: r.receivedOn,
        amountPaise: toDb(r.amount),
        mode: r.mode,
        reference: r.reference,
        bankAccountId: accounts.COLLECTION.id,
      })),
    });

    // ---------- bank statements ----------
    const lines: {
      id: string;
      bankAccountId: string;
      txnDate: ISODate;
      narration: string;
      reference: string | null;
      debit: Paise;
      credit: Paise;
      counterpartyAccountNo: string | null;
    }[] = [];
    const addLine = (acc: { id: string }, date: ISODate, o: { narration: string; reference?: string | null; debit?: Paise; credit?: Paise; cp?: string | null }) => {
      const id = randomUUID();
      lines.push({ id, bankAccountId: acc.id, txnDate: date, narration: o.narration, reference: o.reference ?? null, debit: o.debit ?? 0, credit: o.credit ?? 0, counterpartyAccountNo: o.cp ?? null });
      return id;
    };

    const inQ = (d: ISODate, k: number) => d >= quarterRange(addQuarters(Q0, k)).start && d <= quarterRange(addQuarters(Q0, k)).end;
    const sorted = [...receiptRows].sort((a, b) => (a.receivedOn < b.receivedOn ? -1 : 1));

    // planted: P1 - one receipt never reached the bank (Q-1)
    const suppressed = new Set<string>();
    if (spec.code === "P1") {
      const r = sorted.find((x) => inQ(x.receivedOn, -1) && x.mode === "CHEQUE") ?? sorted.find((x) => inQ(x.receivedOn, -1));
      if (r) suppressed.add(r.id);
    }

    const creditsByDate = new Map<ISODate, { amount: Paise; narration: string; reference: string | null }[]>();
    for (const r of sorted) {
      if (suppressed.has(r.id)) continue;
      const bankDate = r.mode === "CHEQUE" ? addDays(r.receivedOn, 1) : r.receivedOn;
      if (bankDate > today) continue;
      const list = creditsByDate.get(bankDate) ?? [];
      list.push({
        amount: r.amount,
        narration: `${r.mode} CR - BUYER PAYMENT`,
        reference: r.mode === "CHEQUE" ? r.reference.replace(" ", "") : r.reference,
      });
      creditsByDate.set(bankDate, list);
    }
    // planted: P3 - a credit that is not in the collections ledger (Q-1)
    if (spec.code === "P3") {
      const d = addDays(quarterRange(addQuarters(Q0, -1)).start, 20);
      const list = creditsByDate.get(d) ?? [];
      list.push({ amount: rupees(2_40_000), narration: "NEFT CR - DEMO PAYER UNKNOWN", reference: "DEMOUTR99990001" });
      creditsByDate.set(d, list);
    }

    const dates = [...creditsByDate.keys()].sort();
    const pickDate = (k: number, nth = 2) => dates.filter((d) => inQ(d, k))[nth] ?? null;
    const shortSweepDate = spec.code === "P1" ? pickDate(-1, 3) : null;
    const lateSweepDate = spec.code === "P1" ? pickDate(-2, 4) : null;
    const nonSweepDate = spec.code === "P2" ? pickDate(-2, 5) : null;
    const unsweptDate = spec.code === "P2" ? dates.filter((d) => d <= addDays(today, -8)).slice(-1)[0] ?? null : null;
    const legMissingDate = spec.code === "P3" ? pickDate(-3, 2) : null;

    // Auto-sweep moves the whole collection balance at the end of each day with credits.
    // Planted outages: Demo Heights - 4 days (late sweep); Demo Residency - from 8+ days ago (unswept).
    const outage = (d: ISODate) =>
      (lateSweepDate !== null && d >= lateSweepDate && d <= addDays(lateSweepDate, 3)) || (unsweptDate !== null && d >= unsweptDate);
    let collectionBalance = 0;
    for (const date of dates) {
      for (const c of creditsByDate.get(date)!) {
        addLine(accounts.COLLECTION, date, { narration: c.narration, reference: c.reference, credit: c.amount });
        collectionBalance += c.amount;
      }
      if (date === nonSweepDate) {
        const x = Math.min(rupees(3_50_000), collectionBalance);
        addLine(accounts.COLLECTION, date, { narration: "CHQ 004512 PAID - DEMO CONTRACTORS", reference: "CHQ004512", debit: x, cp: "DEMOVENDOR01" });
        collectionBalance -= x;
      }
      if (outage(date) || collectionBalance <= 0) continue;
      const total = collectionBalance;
      const toRet = date === shortSweepDate ? mulBps(total, 6500) : mulBps(total, structure.retentionBps);
      const toTxn = total - toRet;
      addLine(accounts.COLLECTION, date, { narration: "AUTO SWEEP TO RERA RETENTION A/C", debit: toRet, cp: accounts.RETENTION.no });
      addLine(accounts.COLLECTION, date, { narration: "AUTO SWEEP TO RERA TRANSACTION A/C", debit: toTxn, cp: accounts.TRANSACTION.no });
      addLine(accounts.RETENTION, date, { narration: "AUTO SWEEP FROM RERA COLLECTION A/C", credit: toRet, cp: accounts.COLLECTION.no });
      if (date !== legMissingDate) {
        addLine(accounts.TRANSACTION, date, { narration: "AUTO SWEEP FROM RERA COLLECTION A/C", credit: toTxn, cp: accounts.COLLECTION.no });
      }
      collectionBalance = 0;
    }

    // transaction account: month-end payments of admin / marketing costs
    for (let k = -5; k <= 0; k++) {
      const { start } = quarterRange(addQuarters(Q0, k));
      for (let m = 0; m < 3; m++) {
        const monthEnd = endOfMonthAfter(start, m);
        if (monthEnd > today) continue;
        const bal = lines.filter((l) => l.bankAccountId === accounts.TRANSACTION.id && l.txnDate <= monthEnd).reduce((s, l) => s + l.credit - l.debit, 0);
        if (bal > lakh(1)) {
          addLine(accounts.TRANSACTION, monthEnd, { narration: "PAYMENTS - ADMIN & MARKETING (DEMO)", debit: toRupee(mulBps(bal, 8000)), cp: "DEMOEXPENSES" });
        }
      }
    }

    // ---------- certificates, withdrawals ----------
    const quarterIds = new Map<number, string>(SEEDED_QUARTERS.map((k) => [k, randomUUID()]));
    const certRows: Parameters<typeof prisma.certificate.createMany>[0]["data"] = [];
    const withdrawalRows: Parameters<typeof prisma.withdrawal.createMany>[0]["data"] = [];
    const certByQuarter = new Map<string, string>(); // `${k}:${form}` -> certificate id
    const est = spec.estLand + spec.estConstruction;
    let prior = 0;
    const retentionBalance = (date: ISODate) =>
      lines.filter((l) => l.bankAccountId === accounts.RETENTION.id && l.txnDate <= date).reduce((s, l) => s + l.credit - l.debit, 0);

    const addCert = (k: number, form: string, pro: ProKey, issuedOn: ISODate, completionBps: number | null) => {
      const id = randomUUID();
      certRows.push({
        id,
        projectId: project.id,
        form,
        professionalId: pros[pro],
        quarterId: quarterIds.get(k) ?? null,
        issuedOn,
        completionBps,
        fileName: `${spec.code}_${form}_${issuedOn}_DEMO-PLACEHOLDER.pdf`,
      });
      certByQuarter.set(`${k}:${form}`, id);
      return id;
    };

    const plannedExcess: string[] = [];
    for (let k = -5; k <= -1; k++) {
      const end = qEnd(k);
      const certBps = certifiedAt(spec, end);
      addCert(k, "FORM_1", spec.team.architect, addDays(end, 4), certBps);
      addCert(k, "FORM_2", spec.team.engineer, addDays(end, 4), certBps);
      addCert(k, "FORM_2A", spec.team.engineer, addDays(end, 5), null);
      const wDate = addDays(end, 12);
      if (wDate > today) continue;
      const eligible = mulBps(est, certBps);
      const headroom = eligible - prior;
      const balance = retentionBalance(wDate);
      let amount = floorLakh(Math.min(mulBps(balance, 9500), Math.floor(headroom * spec.withdrawShare)));
      if (spec.code === "P3" && k === -2) {
        amount = Math.min(floorLakh(headroom) + lakh(25), floorLakh(balance - lakh(1)));
        plannedExcess.push(`${spec.name}: withdrawal ${formatINR(amount)} vs physical headroom ${formatINR(headroom)}`);
      }
      if (amount < lakh(5)) continue;
      const certId = addCert(k, "FORM_3", spec.team.ca, addDays(end, 10), certBps);
      const lineId = addLine(accounts.RETENTION, wDate, { narration: "TRANSFER - RERA WITHDRAWAL (CERTIFIED)", debit: amount, cp: "DEMOCURRENTAC" });
      withdrawalRows.push({ projectId: project.id, withdrawnOn: wDate, amountPaise: toDb(amount), purpose: "Construction and land cost", bankLineId: lineId, certificateId: certId });
      prior += amount;
    }
    // planted: P3 - recent withdrawal made before any Form 3 was signed
    if (spec.code === "P3") {
      const wDate = addDays(today, -20);
      const balance = retentionBalance(wDate);
      const headroomNow = mulBps(est, certifiedAt(spec, qEnd(-1))) - prior;
      const amount = Math.max(lakh(5), floorLakh(Math.min(mulBps(balance, 3000), Math.floor(headroomNow / 2))));
      const lineId = addLine(accounts.RETENTION, wDate, { narration: "TRANSFER - RERA WITHDRAWAL", debit: amount, cp: "DEMOCURRENTAC" });
      withdrawalRows.push({ projectId: project.id, withdrawnOn: wDate, amountPaise: toDb(amount), purpose: "Construction and land cost", bankLineId: lineId, certificateId: null });
    }

    await prisma.bankLine.createMany({
      data: lines.map((l) => ({
        id: l.id,
        bankAccountId: l.bankAccountId,
        txnDate: l.txnDate,
        narration: l.narration,
        reference: l.reference,
        debitPaise: toDb(l.debit),
        creditPaise: toDb(l.credit),
        counterpartyAccountNo: l.counterpartyAccountNo,
      })),
    });

    // ---------- costs (land + construction count; "other" does not) ----------
    const costRows: Parameters<typeof prisma.costEntry.createMany>[0]["data"] = [];
    const landMain = toRupee(mulBps(spec.estLand, 9000));
    costRows.push({ projectId: project.id, entryDate: addDays(registeredOn, -60), category: "LAND", amountPaise: toDb(landMain), description: "Land purchase - sale deed and stamp duty (demo)" });
    costRows.push({ projectId: project.id, entryDate: addDays(registeredOn, 45), category: "LAND", amountPaise: toDb(spec.estLand - landMain), description: "Land - development permission premium (demo)" });
    if (spec.completion[0] > 0) {
      costRows.push({ projectId: project.id, entryDate: registeredOn, category: "CONSTRUCTION", amountPaise: toDb(toRupee(mulBps(spec.estConstruction, spec.completion[0]))), description: "Construction before registration (demo)" });
    }
    let prev = registeredOn;
    for (let k = -5; k <= 0; k++) {
      const { start } = quarterRange(addQuarters(Q0, k));
      for (let m = 0; m < 3; m++) {
        const monthEnd = minDate(endOfMonthAfter(start, m), today);
        if (monthEnd <= prev) continue;
        const delta = completionAt(spec, monthEnd) - completionAt(spec, prev);
        const amount = toRupee(Math.round((mulBps(spec.estConstruction, delta) * int(95, 110)) / 100));
        if (amount > 0) costRows.push({ projectId: project.id, entryDate: monthEnd, category: "CONSTRUCTION", amountPaise: toDb(amount), description: "RA bills - civil contractor (demo)" });
        costRows.push({ projectId: project.id, entryDate: monthEnd, category: "OTHER", amountPaise: toDb(lakh(int(10, 30) / 10)), description: "Marketing and admin - not RERA land/construction cost (demo)" });
        prev = monthEnd;
      }
    }
    await prisma.costEntry.createMany({ data: costRows });

    // ---------- quarters, team, tracker ----------
    const qprRule = getRule("qpr.window", today).value;
    const statusPlan = (k: number): Record<string, string> => {
      if (k <= -2) return { FORM_8: "UPLOADED_BY_PROMOTER", FORM_1: "UPLOADED_BY_PROMOTER", FORM_2: "UPLOADED_BY_PROMOTER", FORM_2A: "UPLOADED_BY_PROMOTER", FORM_3: "UPLOADED_BY_PROMOTER" };
      if (k === -1) {
        if (spec.code === "P2") return { FORM_8: "DATA_SHARED", FORM_1: "RECEIVED", FORM_2: "RECEIVED", FORM_2A: "NOT_STARTED", FORM_3: "RECEIVED" };
        return { FORM_8: "UPLOADED_BY_PROMOTER", FORM_1: "UPLOADED_BY_PROMOTER", FORM_2: "UPLOADED_BY_PROMOTER", FORM_2A: "UPLOADED_BY_PROMOTER", FORM_3: "UPLOADED_BY_PROMOTER" };
      }
      if (spec.code === "P1") return { FORM_8: "DATA_SHARED", FORM_1: "DATA_SHARED", FORM_2: "DATA_SHARED", FORM_2A: "NOT_STARTED", FORM_3: "NOT_STARTED" };
      if (spec.code === "P3") return { FORM_8: "NOT_STARTED", FORM_1: "DATA_SHARED", FORM_2: "NOT_STARTED", FORM_2A: "NOT_STARTED", FORM_3: "DATA_SHARED" };
      return { FORM_8: "NOT_STARTED", FORM_1: "NOT_STARTED", FORM_2: "NOT_STARTED", FORM_2A: "NOT_STARTED", FORM_3: "NOT_STARTED" };
    };

    const formStatusRows: Parameters<typeof prisma.formStatus.createMany>[0]["data"] & unknown[] = [];
    for (const k of SEEDED_QUARTERS) {
      const fq = addQuarters(Q0, k);
      const range = quarterRange(fq);
      const due = qprDue(fq);
      let submittedOn: ISODate | null = null;
      if (k <= -2) submittedOn = addDays(due, -int(0, 4));
      if (k === -1) submittedOn = spec.code === "P1" ? addDays(due, -2) : spec.code === "P3" ? addDays(due, 3) : null;
      if (submittedOn && submittedOn > today) submittedOn = null;
      await prisma.quarter.create({
        data: {
          id: quarterIds.get(k)!,
          projectId: project.id,
          fyStartYear: fq.fyStartYear,
          q: fq.q,
          startDate: range.start,
          endDate: range.end,
          status: submittedOn ? "SUBMITTED_ON_PORTAL" : "OPEN",
          submittedOn,
          lockedAt: submittedOn ? new Date(`${submittedOn}T12:30:00Z`) : null,
          lockedByUserId: submittedOn ? (spec.firm === "A" ? "user-promoter-a" : "user-promoter-b") : null,
        },
      });
      const paid = k <= -2 || (k === -1 && spec.code === "P1");
      const fees = { ARCHITECT: rupees(15_000), ENGINEER: rupees(12_000), CA: rupees(20_000) };
      const who = { ARCHITECT: spec.team.architect, ENGINEER: spec.team.engineer, CA: spec.team.ca };
      await prisma.assignment.createMany({
        data: (["ARCHITECT", "ENGINEER", "CA"] as const).map((role) => ({
          quarterId: quarterIds.get(k)!,
          professionalId: pros[who[role]],
          role,
          dueDate: addDays(range.end, qprRule.dueDaysAfterQuarterEnd - 2),
          feePaise: toDb(fees[role]),
          feePaidPaise: toDb(paid ? fees[role] : 0),
        })),
      });
      const plan = statusPlan(k);
      formStatusRows.push(
        ...Object.entries(plan).map(([form, status]) => ({
          quarterId: quarterIds.get(k)!,
          form,
          status: submittedOn && form !== "FORM_3" ? "UPLOADED_BY_PROMOTER" : status,
          certificateId: status === "RECEIVED" || status === "UPLOADED_BY_PROMOTER" ? certByQuarter.get(`${k}:${form}`) ?? null : null,
        })),
      );
      await prisma.phaseProgress.createMany({
        data: spec.phases.map((ph, i) => {
          const c = Math.max(0, Math.min(10000, completionAt(spec, minDate(range.end, today)) + int(-150, 150)));
          return { phaseId: phaseIds[i], quarterId: quarterIds.get(k)!, completionBps: c, slabsCast: Math.min(ph.floors, Math.round((ph.floors * c) / 5000)) };
        }),
      });
    }
    await prisma.certificate.createMany({ data: certRows });
    await prisma.formStatus.createMany({ data: formStatusRows });
    await prisma.withdrawal.createMany({ data: withdrawalRows });

    // ---------- annual audits (Form 5) ----------
    for (let fy = fyStartYearOf(registeredOn); fy <= fyStartYearOf(today); fy++) {
      const completed = fyEnd(fy) < today;
      const due = endOfMonthAfter(fyEnd(fy), getRule("form5.due", fyEnd(fy)).value.monthsAfterFyEnd);
      const mostRecent = fy === fyStartYearOf(today) - 1;
      let status = "NOT_STARTED";
      let filedOn: ISODate | null = null;
      if (completed) {
        if (spec.code === "P3" && mostRecent) status = "RECEIVED";
        else {
          const f = addDays(due, -int(2, 12));
          if (f <= today) {
            filedOn = f;
            status = "UPLOADED_BY_PROMOTER";
          } else status = "DATA_SHARED";
        }
      }
      await prisma.annualAudit.create({
        data: {
          projectId: project.id,
          fyStartYear: fy,
          auditorId: pros[spec.team.auditor],
          status,
          filedOn,
          feePaise: toDb(rupees(50_000)),
          feePaidPaise: toDb(filedOn ? rupees(50_000) : 0),
        },
      });
    }

    for (const msg of plannedExcess) console.log(`  planted: ${msg}`);
  }

  await prisma.auditLog.create({
    data: { action: "SEED", entity: "System", entityId: "seed", after: JSON.stringify({ today, registeredOn }) },
  });

  // ---------- self-check: run every engine and print what the demo will show ----------
  const projects = await prisma.project.findMany({ orderBy: { name: "asc" } });
  console.log("\nSelf-check (what the dashboard will show):");
  for (const p of projects) {
    const b = (await loadProject(p.id))!;
    const a = analyseProject(b, today);
    const flags = a.recon.result.flags.reduce<Record<string, number>>((acc, f) => ({ ...acc, [f.code]: (acc[f.code] ?? 0) + 1 }), {});
    console.log(
      `- ${p.name}: ${b.units.length} units (${a.collections.booked} booked), ${a.recon.input.receipts.length} receipts, ${a.recon.input.lines.length} bank lines, ` +
        `${a.withdrawals.length} withdrawals (${a.issues.exceeding} exceeding), next: ${a.next?.title} in ${a.next?.daysLeft} days`,
    );
    console.log(`    flags: ${JSON.stringify(flags)}  overdue: ${a.issues.overdue}  same-CA: ${a.sameCa.length}  rule gaps: ${a.ruleGaps.length}`);
  }
  const counts = {
    units: await prisma.unit.count(),
    receipts: await prisma.receipt.count(),
    bankLines: await prisma.bankLine.count(),
    quarters: await prisma.quarter.count(),
  };
  console.log(`\nDone: ${JSON.stringify(counts)}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
