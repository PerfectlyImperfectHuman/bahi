import { describe, expect, it } from "vitest";
import { amountOf, evaluate, expandShort, typedShort } from "@/lib/calc";
import { parseAmount } from "@/lib/utils";

describe("amounts as people type them", () => {
  it("reads Urdu and Arabic digits", () => {
    expect(parseAmount("۵۰۰")).toBe(500);
    expect(parseAmount("١٢٠٠")).toBe(1200);
    expect(parseAmount("۱۲٫۵")).toBe(12.5);
    expect(amountOf("۲۵۰+۱۲۰")).toBe(370);
  });
  it("reads short forms", () => {
    expect(amountOf("5k")).toBe(5000);
    expect(amountOf("2.5 lakh")).toBe(250000);
    expect(amountOf("2.5L")).toBe(250000);
    expect(amountOf("3 hazar")).toBe(3000);
    expect(amountOf("۲ لاکھ")).toBe(200000);
    expect(amountOf("1 cr")).toBe(10000000);
    expect(expandShort("12 kg")).toBe("12 kg");
  });
  it("turns k and l at the end of typing into zeros", () => {
    expect(typedShort("5k")).toBe("5000");
    expect(typedShort("2l")).toBe("200000");
    expect(typedShort("5")).toBe("5");
  });
  it("does percentages like a shop calculator", () => {
    expect(evaluate("1200-10%")).toBe(1080);
    expect(evaluate("1000+17%")).toBe(1170);
    expect(evaluate("200+300-10%")).toBe(450);
    expect(evaluate("500×10%")).toBe(50);
    expect(evaluate("10%")).toBeNull();
  });
});
