import { afterEach, describe, expect, it } from "vitest";
import { addDays, daysBetween, endOfMonthAfter, todayIST } from "@/lib/dates";
import { addQuarters, fyLabel, quarterKey, quarterOf, quarterRange } from "@/lib/fy";

describe("financial year quarters (April-March)", () => {
  it("finds the quarter of a date", () => {
    expect(quarterOf("2026-12-07")).toEqual({ fyStartYear: 2026, q: 3 });
    expect(quarterOf("2027-02-15")).toEqual({ fyStartYear: 2026, q: 4 });
    expect(quarterOf("2026-04-01")).toEqual({ fyStartYear: 2026, q: 1 });
    expect(quarterOf("2026-03-31")).toEqual({ fyStartYear: 2025, q: 4 });
  });

  it("gives quarter start and end dates", () => {
    expect(quarterRange({ fyStartYear: 2026, q: 3 })).toEqual({ start: "2026-10-01", end: "2026-12-31" });
    expect(quarterRange({ fyStartYear: 2026, q: 4 })).toEqual({ start: "2027-01-01", end: "2027-03-31" });
    expect(quarterRange({ fyStartYear: 2026, q: 1 })).toEqual({ start: "2026-04-01", end: "2026-06-30" });
  });

  it("moves between quarters across year ends", () => {
    expect(addQuarters({ fyStartYear: 2026, q: 1 }, -1)).toEqual({ fyStartYear: 2025, q: 4 });
    expect(addQuarters({ fyStartYear: 2025, q: 4 }, 1)).toEqual({ fyStartYear: 2026, q: 1 });
    expect(addQuarters({ fyStartYear: 2026, q: 3 }, -3)).toEqual({ fyStartYear: 2025, q: 4 });
  });

  it("labels", () => {
    expect(fyLabel(2026)).toBe("2026-27");
    expect(quarterKey({ fyStartYear: 2026, q: 3 })).toBe("2026-27-Q3");
  });
});

describe("calendar dates (IST)", () => {
  afterEach(() => {
    delete process.env.DEMO_TODAY;
  });

  it("does date arithmetic without timezone drift", () => {
    expect(daysBetween("2026-12-07", "2027-01-07")).toBe(31);
    expect(addDays("2026-12-31", 7)).toBe("2027-01-07");
    expect(endOfMonthAfter("2026-03-31", 6)).toBe("2026-09-30");
    expect(endOfMonthAfter("2023-08-31", 6)).toBe("2024-02-29"); // leap year
  });

  it("uses the Indian date, not the server's", () => {
    delete process.env.DEMO_TODAY;
    // 19:00 UTC on 6 Dec = 00:30 IST on 7 Dec
    expect(todayIST(new Date("2026-12-06T19:00:00Z"))).toBe("2026-12-07");
  });

  it("can be frozen for demos", () => {
    process.env.DEMO_TODAY = "2026-01-15";
    expect(todayIST()).toBe("2026-01-15");
  });
});
