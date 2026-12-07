import { describe, expect, it } from "vitest";
import { getRule, listRules } from "@/rules/gujarat";

describe("rules/gujarat.ts", () => {
  it("picks the version in force on a date", () => {
    expect(getRule("bank.accountStructure", "2024-12-31").value.transactionBps).toBe(0);
    expect(getRule("bank.accountStructure", "2025-01-01").value.transactionBps).toBe(3000);
    expect(getRule("bank.accountStructure", "2026-06-30").value.retentionBps).toBe(7000);
  });

  it("refuses to guess when no version applies", () => {
    expect(() => getRule("qpr.window", "2024-12-31")).toThrow(/No version/);
  });

  it("every version has a source and a verification status", () => {
    for (const { key, rule } of listRules()) {
      expect(rule.versions.length, key).toBeGreaterThan(0);
      for (const v of rule.versions) {
        expect(v.source.citation.length, key).toBeGreaterThan(10);
        expect(["PRIMARY", "SECONDARY", "OWNER", "PRODUCT"]).toContain(v.source.quality);
        expect(v.effectiveFrom, key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        if (v.verified) {
          // A rule may only be marked verified with who/when recorded.
          expect(v.verifiedBy, key).toBeTruthy();
          expect(v.verifiedOn, key).toBeTruthy();
        }
      }
    }
  });

  it("nothing is verified yet (owner has not confirmed against official text)", () => {
    const verified = listRules().flatMap(({ rule }) => rule.versions.filter((v) => v.verified));
    expect(verified).toHaveLength(0);
  });
});
