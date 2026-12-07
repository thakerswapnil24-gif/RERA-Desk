import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { decryptPII, encryptPII, mask } from "@/lib/crypto";

beforeAll(() => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString("base64");
});

describe("PII encryption", () => {
  it("round-trips and never stores the plain value", () => {
    const token = encryptPII("DEMZA0001K");
    expect(token).not.toContain("DEMZA0001K");
    expect(decryptPII(token)).toBe("DEMZA0001K");
  });

  it("uses a fresh IV each time", () => {
    expect(encryptPII("same")).not.toBe(encryptPII("same"));
  });

  it("detects tampering", () => {
    const parts = encryptPII("secret").split(":");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(() => decryptPII(parts.join(":"))).toThrow();
  });

  it("masks", () => {
    expect(mask("DEMZA0001K")).toBe("DE******1K");
  });
});
