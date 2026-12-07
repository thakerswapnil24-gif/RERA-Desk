import { describe, expect, it } from "vitest";
import { crore, formatBps, formatINR, formatINRShort, lakh, mulBps, ratioBps, rupees } from "@/lib/money";

describe("money (integer paise)", () => {
  it("converts rupees, lakh and crore to paise", () => {
    expect(rupees(1234.56)).toBe(123456);
    expect(lakh(1)).toBe(10_000_000); // ₹1,00,000
    expect(crore(1)).toBe(1_000_000_000); // ₹1,00,00,000
  });

  it("applies a percentage with half-up rounding to the paisa", () => {
    // 70% of ₹1,000.01 = ₹700.007 -> ₹700.01
    expect(mulBps(100001, 7000)).toBe(70001);
    expect(mulBps(100000, 7000)).toBe(70000);
    expect(mulBps(5, 5000)).toBe(3); // 2.5 paise -> 3
    expect(mulBps(-5, 5000)).toBe(-3);
  });

  it("stays exact for very large project values (BigInt inside)", () => {
    // 33.33% of ₹2,000 crore
    expect(mulBps(crore(2000), 3333)).toBe(666_600_000_000);
  });

  it("computes ratios in basis points", () => {
    expect(ratioBps(crore(18), crore(50))).toBe(3600); // 36.00%
    expect(ratioBps(1, 3)).toBe(3333);
    expect(ratioBps(2, 3)).toBe(6667);
    expect(ratioBps(5, 0)).toBe(0);
  });

  it("formats in Indian style", () => {
    expect(formatINR(123456789)).toBe("₹12,34,567.89");
    expect(formatINRShort(crore(1.25))).toBe("₹1.25 Cr");
    expect(formatINRShort(lakh(45.2))).toBe("₹45.20 L");
    expect(formatBps(4250)).toBe("42.50%");
  });
});
