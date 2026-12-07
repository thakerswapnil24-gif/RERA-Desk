/** Worked examples for the deadline engine (dates in IST). */
import { describe, expect, it } from "vitest";
import { form5Deadline, inAppAlerts, nextOpenDeadline, qprDeadline, qprLateFee, registrationDeadline } from "@/lib/deadlines";
import { RULES } from "@/rules/gujarat";
import { crore } from "@/lib/money";

const q1 = { projectId: "p1", fq: { fyStartYear: 2026, q: 1 as const }, submittedOn: null, projectCost: crore(40) };

describe("QPR deadlines", () => {
  it("Q1 FY2026-27 (Apr-Jun): window 1-7 July", () => {
    const d = qprDeadline(q1, "2026-06-22");
    expect([d.opensOn, d.dueOn]).toEqual(["2026-07-01", "2026-07-07"]);
    expect(d.status).toBe("UPCOMING");
    expect(d.daysLeft).toBe(15);
    expect(d.alerts.map((a) => [a.daysBefore, a.date, a.state])).toEqual([
      [15, "2026-06-22", "TRIGGERED"],
      [7, "2026-06-30", "SCHEDULED"],
      [3, "2026-07-04", "SCHEDULED"],
      [0, "2026-07-07", "SCHEDULED"],
    ]);
  });

  it("status through the window", () => {
    expect(qprDeadline(q1, "2026-07-03").status).toBe("WINDOW_OPEN");
    expect(qprDeadline(q1, "2026-07-07").status).toBe("DUE_TODAY");
  });

  it("filed on time: no fee, later alerts not needed", () => {
    const d = qprDeadline({ ...q1, submittedOn: "2026-07-05" }, "2026-08-01");
    expect(d.status).toBe("DONE_ON_TIME");
    expect(d.lateFee).toBeNull();
    expect(d.alerts.map((a) => a.state)).toEqual(["TRIGGERED", "TRIGGERED", "TRIGGERED", "NOT_NEEDED"]);
  });

  it("filed 3 days late: fee range ₹1,200 - ₹3,000 (₹400-₹1,000 per day)", () => {
    const d = qprDeadline({ ...q1, submittedOn: "2026-07-10" }, "2026-08-01");
    expect(d.status).toBe("DONE_LATE");
    expect(d.lateFee).toMatchObject({ daysLate: 3, minPaise: 120_000, maxPaise: 300_000, exactPaise: null, accruing: false });
  });

  it("not filed, 10 days overdue: fee still accruing (₹4,000 - ₹10,000)", () => {
    const d = qprDeadline(q1, "2026-07-17");
    expect(d.status).toBe("OVERDUE");
    expect(d.daysLeft).toBe(-10);
    expect(d.lateFee).toMatchObject({ daysLate: 10, minPaise: 400_000, maxPaise: 1_000_000, accruing: true });
  });

  it("Oct-Dec quarter is due in January of the next year", () => {
    const d = qprDeadline({ ...q1, fq: { fyStartYear: 2026, q: 3 } }, "2026-12-07");
    expect(d.dueOn).toBe("2027-01-07");
    expect(d.daysLeft).toBe(31);
  });

  it("refuses quarters for which no rule version is configured", () => {
    expect(() => qprDeadline({ ...q1, fq: { fyStartYear: 2024, q: 2 } }, "2026-12-07")).toThrow(/No version/);
  });

  it("uses an exact slab once one is configured", () => {
    const slabs = RULES["qpr.lateFee"].versions[0].value.slabs;
    slabs.push({ upToProjectCostPaise: null, perDayPaise: 50_000 });
    try {
      expect(qprLateFee("2026-07-07", "2026-07-11", "2026-08-01", crore(40))!.exactPaise).toBe(200_000);
    } finally {
      slabs.pop();
    }
  });
});

describe("Form 5 and registration", () => {
  it("Form 5 for FY2025-26 is due 30 Sep 2026", () => {
    const d = form5Deadline({ projectId: "p1", fyStartYear: 2025, filedOn: null }, "2026-12-07");
    expect(d.dueOn).toBe("2026-09-30");
    expect(d.status).toBe("OVERDUE");
    expect(d.daysLeft).toBe(-68);
    expect(form5Deadline({ projectId: "p1", fyStartYear: 2025, filedOn: "2026-09-20" }, "2026-12-07").status).toBe("DONE_ON_TIME");
  });

  it("registration expiry uses the extended date when there is one", () => {
    const r = { projectId: "p1", regNo: "DEMO/1", validTill: "2027-01-16", extendedTill: null, extensionAppliedOn: null };
    expect(registrationDeadline(r, "2026-12-07").daysLeft).toBe(40);
    expect(registrationDeadline({ ...r, extendedTill: "2027-07-16" }, "2026-12-07").dueOn).toBe("2027-07-16");
  });

  it("next deadline and in-app alerts across a project", () => {
    const today = "2026-12-28";
    const list = [
      qprDeadline({ ...q1, fq: { fyStartYear: 2026, q: 3 } }, today), // due 7 Jan 2027: T-15 fired on 23 Dec
      form5Deadline({ projectId: "p1", fyStartYear: 2025, filedOn: null }, today), // overdue
      registrationDeadline({ projectId: "p1", regNo: "DEMO/1", validTill: "2028-03-31", extendedTill: null, extensionAppliedOn: null }, today),
    ];
    expect(nextOpenDeadline(list)!.kind).toBe("FORM_5");
    expect(inAppAlerts(list).map((a) => a.label)).toEqual(["Overdue", "T-15"]);
  });
});
