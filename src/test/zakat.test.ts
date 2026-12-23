import { describe, expect, it } from "vitest";
import { nisabOf, zakatOf, SILVER_NISAB_TOLA, GOLD_NISAB_TOLA, TOLA_GRAMS, type ZakatInput } from "@/lib/zakat";

const base: ZakatInput = { cash: 0, stock: 0, receivable: 0, bank: 0, gold: 0, other: 0, payables: 0, nisabBy: "silver", ratePerTola: 2000 };

describe("zakat", () => {
  it("nisab is 52.5 tola silver (612.36 g) or 7.5 tola gold", () => {
    expect(SILVER_NISAB_TOLA * TOLA_GRAMS).toBeCloseTo(612.36, 1);
    expect(GOLD_NISAB_TOLA * TOLA_GRAMS).toBeCloseTo(87.48, 1);
    expect(nisabOf("silver", 2000)).toBe(105_000);
    expect(nisabOf("gold", 250_000)).toBe(1_875_000);
  });

  it("takes 2.5% of net wealth at or above the nisab", () => {
    const r = zakatOf({ ...base, cash: 100_000, stock: 300_000, receivable: 50_000, bank: 40_000, gold: 10_000 });
    expect(r.assets).toBe(500_000);
    expect(r.net).toBe(500_000);
    expect(r.above).toBe(true);
    expect(r.due).toBe(12_500);
    // Exactly at the nisab counts.
    expect(zakatOf({ ...base, cash: 105_000 }).due).toBe(2625);
  });

  it("no zakat below the nisab", () => {
    const r = zakatOf({ ...base, cash: 104_999 });
    expect(r.above).toBe(false);
    expect(r.due).toBe(0);
  });

  it("subtracts what the shop owes", () => {
    const r = zakatOf({ ...base, stock: 400_000, payables: 150_000 });
    expect(r.net).toBe(250_000);
    expect(r.due).toBe(6250);
    // Debts can push it under the nisab.
    expect(zakatOf({ ...base, stock: 200_000, payables: 100_000 }).due).toBe(0);
  });

  it("never goes negative and ignores junk", () => {
    const r = zakatOf({ ...base, cash: -5000, stock: NaN, other: Infinity, payables: 1_000_000 });
    expect(r.assets).toBe(0);
    expect(r.net).toBe(0);
    expect(r.due).toBe(0);
  });

  it("rounds up to the whole rupee", () => {
    expect(zakatOf({ ...base, cash: 200_001 }).due).toBe(5001); // 5000.025
    expect(zakatOf({ ...base, cash: 200_000.4 }).due).toBe(5001); // 5000.01
    expect(zakatOf({ ...base, cash: 200_000 }).due).toBe(5000);
  });

  it("needs a rate to decide", () => {
    const r = zakatOf({ ...base, cash: 10_000_000, ratePerTola: 0 });
    expect(r.rateKnown).toBe(false);
    expect(r.above).toBe(false);
    expect(r.due).toBe(0);
    expect(r.net).toBe(10_000_000);
  });
});
