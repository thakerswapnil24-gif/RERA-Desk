/**
 * Money helpers.
 *
 * Every amount in RERA Desk is an integer number of PAISE (₹1 = 100 paise).
 * No decimals and no floating-point money anywhere: this avoids the classic
 * "0.1 + 0.2" rounding errors in reconciliations.
 *
 * Percentages are stored in BASIS POINTS: 10000 bps = 100%, 7000 bps = 70%,
 * 4250 bps = 42.50%.
 */

export type Paise = number;
export type Bps = number;

export const BPS_100 = 10000;

/** Throws if the value is not a whole number of paise that JavaScript can hold exactly. */
export function assertPaise(value: number, label = "amount"): Paise {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a whole number of paise, got ${value}`);
  }
  return value;
}

/** Convert a database BigInt (or number) to paise. */
export function fromDb(value: bigint | number | null | undefined): Paise {
  if (value === null || value === undefined) return 0;
  const n = typeof value === "bigint" ? Number(value) : value;
  return assertPaise(n, "database amount");
}

/** Convert paise to a BigInt for the database. */
export function toDb(value: Paise): bigint {
  return BigInt(assertPaise(value));
}

/** Rupees -> paise. Handy in tests and seed data: rupees(1_00_000) = ₹1 lakh. */
export function rupees(r: number): Paise {
  return assertPaise(Math.round(r * 100), "rupees");
}

/** ₹ in lakh -> paise. lakh(1) = ₹1,00,000. */
export function lakh(l: number): Paise {
  return assertPaise(Math.round(l * 100_000 * 100), "lakh");
}

/** ₹ in crore -> paise. crore(1) = ₹1,00,00,000. */
export function crore(c: number): Paise {
  return assertPaise(Math.round(c * 10_000_000 * 100), "crore");
}

/** Round half away from zero for BigInt division. */
function divRound(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new Error("Division by zero");
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  let q = n / d;
  if ((n % d) * 2n >= d) q += 1n;
  return negative ? -q : q;
}

/**
 * amount × percentage, rounded to the nearest paisa (half away from zero).
 * Uses BigInt internally so large project values never lose precision.
 * Example: mulBps(100001, 7000) = 70001 (70% of ₹1,000.01 = ₹700.007 -> ₹700.01).
 */
export function mulBps(amount: Paise, bps: Bps): Paise {
  assertPaise(amount);
  if (!Number.isInteger(bps)) throw new Error(`bps must be an integer, got ${bps}`);
  return assertPaise(Number(divRound(BigInt(amount) * BigInt(bps), BigInt(BPS_100))));
}

/** numerator ÷ denominator as basis points, rounded. ratioBps(36, 100) = 3600 (36.00%). */
export function ratioBps(numerator: Paise, denominator: Paise): Bps {
  if (denominator === 0) return 0;
  return Number(divRound(BigInt(numerator) * BigInt(BPS_100), BigInt(denominator)));
}

export function sum(values: Paise[]): Paise {
  return assertPaise(values.reduce((a, b) => a + b, 0), "sum");
}

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** ₹12,34,567.89 (Indian digit grouping). */
export function formatINR(p: Paise): string {
  return inr.format(p / 100);
}

/** Short form for dashboards: ₹1.25 Cr, ₹45.20 L, ₹9,500.00. */
export function formatINRShort(p: Paise): string {
  const abs = Math.abs(p);
  const sign = p < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}₹${(abs / 1_000_000_000).toFixed(2)} Cr`;
  if (abs >= 10_000_000) return `${sign}₹${(abs / 10_000_000).toFixed(2)} L`;
  return formatINR(p);
}

/** 4250 -> "42.50%" */
export function formatBps(bps: Bps): string {
  return `${(bps / 100).toFixed(2)}%`;
}
