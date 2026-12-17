import { describe, expect, it } from "vitest";
import { amountOf, evaluate, hasOperator } from "@/lib/calc";
import { gs1CheckDigitOk, readConfidence } from "@/lib/scan";
import { addLine, cashSuggestions, customLine, totals, type CartLine } from "@/screens/bill/cart";
import { buildRegister } from "@/screens/khata/PartyPage";
import { amountInWords } from "@/lib/tr";
import type { Transaction } from "@/types";

describe("amount calculator", () => {
  it("adds, multiplies and keeps precedence", () => {
    expect(evaluate("250+120+80")).toBe(450);
    expect(evaluate("12×45")).toBe(540);
    expect(evaluate("100+2*50")).toBe(200);
    expect(evaluate("1,000-250")).toBe(750);
    expect(evaluate("90÷4")).toBe(22.5);
  });
  it("reads a dangling operator while typing", () => {
    expect(evaluate("250+")).toBe(250);
  });
  it("rejects junk and division by zero", () => {
    expect(evaluate("abc")).toBeNull();
    expect(evaluate("5÷0")).toBeNull();
    expect(evaluate("+5")).toBeNull();
  });
  it("amountOf: plain numbers, sums, and no negatives", () => {
    expect(amountOf("1,250")).toBe(1250);
    expect(amountOf("200+50")).toBe(250);
    expect(amountOf("50-200")).toBeNull();
    expect(hasOperator("1,250")).toBe(false);
    expect(hasOperator("12x3")).toBe(true);
  });
});

describe("barcode checks", () => {
  it("validates GS1 check digits", () => {
    expect(gs1CheckDigitOk("4006381333931")).toBe(true); // EAN-13
    expect(gs1CheckDigitOk("4006381333932")).toBe(false);
    expect(gs1CheckDigitOk("96385074")).toBe(true); // EAN-8
    expect(gs1CheckDigitOk("036000291452")).toBe(true); // UPC-A
  });
  it("accepts checksummed reads at once, others need a second read", () => {
    expect(readConfidence("4006381333931", "ean_13")).toBe("sure");
    expect(readConfidence("4006381333932", "ean_13")).toBe("bad");
    expect(readConfidence("ABC-1234", "code_128")).toBe("maybe");
    expect(readConfidence("ab", "code_128")).toBe("bad");
  });
});

describe("bill cart", () => {
  const line = (key: string, qty: number, unitPrice: number): CartLine => ({ key, productId: key, name: key, unit: "pcs", qty, unitPrice, costPrice: 0 });
  it("merges the same item and keeps others", () => {
    let c = addLine([], line("a", 1, 10));
    c = addLine(c, line("a", 2, 10));
    c = addLine(c, line("b", 0.5, 300));
    expect(c).toHaveLength(2);
    expect(c[0].qty).toBe(3);
  });
  it("totals with discount capped at subtotal and tax after discount", () => {
    const c = [line("a", 3, 10), line("b", 0.5, 300)];
    expect(totals(c, 0, 0)).toMatchObject({ subtotal: 180, total: 180 });
    expect(totals(c, 30, 10)).toMatchObject({ discount: 30, tax: 15, total: 165 });
    expect(totals(c, 999, 0).total).toBe(0);
  });
  it("one-time lines carry no stock id", () => {
    const l = customLine("Repair", 450);
    expect(l.productId.startsWith("custom:")).toBe(true);
    expect(l.unitPrice).toBe(450);
  });
  it("suggests the notes a customer hands over", () => {
    expect(cashSuggestions(1240)).toEqual([1240, 1300, 1500, 2000]);
    expect(cashSuggestions(500)).toEqual([500, 1000, 5000]);
  });
});

describe("party register", () => {
  const t = (type: Transaction["type"], amount: number, date: string): Transaction =>
    ({ id: date + type, type, amount, date, customerId: "c", description: "", createdAt: date }) as Transaction;
  it("runs the balance oldest first and skips cash bills", () => {
    const lines = buildRegister("c", [t("payment", 300, "2026-01-03T10:00:00Z"), t("credit", 1000, "2026-01-01T10:00:00Z"), t("sale", 50, "2026-01-02T10:00:00Z")], 0);
    expect(lines.map((l) => l.balance)).toEqual([1000, 1000, 700]);
    expect(lines[1].info).toBe(true);
  });
  it("starts suppliers from the opening balance", () => {
    const lines = buildRegister("s", [{ ...t("purchase", 500, "2026-01-01T00:00:00Z"), supplierId: "s" }], 200);
    expect(lines[0].balance).toBe(700);
  });
});

describe("amount in words", () => {
  it("speaks lakh and crore", () => {
    expect(amountInWords(125500, "en")).toBe("1 lakh 25 thousand 500 rupees");
    expect(amountInWords(20000000, "en")).toBe("2 crore rupees");
  });
});

describe("opening dues", () => {
  it("count in the balance but not as the day's udhar or revenue", async () => {
    const { summarizeDay, profitOf, customerBalanceOf } = await import("@/data/ledger");
    const now = new Date().toISOString();
    const { toLocalDateInput } = await import("@/lib/utils");
    const ymd = toLocalDateInput(now);
    const base = { customerId: "c", description: "", createdAt: now, date: now } as const;
    const txns = [
      { ...base, id: "1", type: "credit", amount: 2500, opening: true },
      { ...base, id: "2", type: "credit", amount: 300 },
    ] as Transaction[];
    expect(customerBalanceOf(txns)).toBe(2800);
    expect(profitOf(txns[0]).revenue).toBe(0);
    const day = summarizeDay(ymd, txns, []);
    expect(day.creditGiven).toBe(300);
  });
});
