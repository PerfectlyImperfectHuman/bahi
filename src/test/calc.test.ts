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

import { csvNumber, headerKey } from "@/lib/utils";
import { csvToItems } from "@/lib/itemsFile";

describe("numbers and headers from spreadsheet files", () => {
  it("reads Pakistani price formats", () => {
    expect(csvNumber("Rs. 120")).toBe(120);
    expect(csvNumber("Rs.1,200")).toBe(1200);
    expect(csvNumber("120/-")).toBe(120);
    expect(csvNumber("۱۲۰")).toBe(120);
    expect(csvNumber("1,200.50")).toBe(1200.5);
    expect(csvNumber("PKR 99")).toBe(99);
    expect(csvNumber("(500)")).toBe(-500);
    expect(csvNumber("500 روپے")).toBe(500);
    expect(csvNumber("abc")).toBeNull();
    expect(csvNumber("")).toBeNull();
  });
  it("matches headers written in many ways", () => {
    expect(headerKey("Price (Rs)")).toBe("price");
    expect(headerKey("Qty.")).toBe("qty");
    expect(headerKey("\uFEFFName")).toBe("name");
    const items = csvToItems([["Item Name", "Price (Rs)", "Qty."], ["Sugar", "Rs. 160", "12"]])!;
    expect(items[0]).toMatchObject({ name: "Sugar", price: 160, stock: 12 });
  });
});

import { refundOf, roundOffDiscount, splitBill, totals, type CartLine } from "@/screens/bill/cart";
import { profitOf } from "@/data/ledger";
import type { Transaction } from "@/types";

const line = (qty: number, unitPrice: number, extra: Partial<CartLine> = {}): CartLine => ({ key: String(Math.random()), productId: "p", name: "x", unit: "pcs", qty, unitPrice, costPrice: 0, ...extra });

describe("bills in whole rupees, refunds to the paisa", () => {
  it("drops paisa (never rounds up)", () => {
    const t = totals([line(0.417, 240)], "", 0);
    expect(t.total).toBe(100);
    expect(t.roundOff).toBe(-0.08);
    const taxed = totals([line(1, 1234)], "", 17);
    expect(taxed.total).toBe(1443);
    expect(taxed.tax).toBe(209.78);
  });
  it("round-off button reaches a round ten with tax on", () => {
    const d = roundOffDiscount([line(1, 1234)], "", 17)!;
    expect(totals([line(1, 1234)], d, 17).total).toBe(1440);
  });
  it("splits a bill over its lines exactly", () => {
    const s = splitBill([1500, 300], 1493 + 300 - 10, 0);
    expect(Math.round((s[0].net + s[1].net) * 100)).toBe(178300);
  });
  it("a full return refunds exactly what was paid, in parts too", () => {
    // 200 × 7.50 with Rs 7 off = 1,493 paid.
    const [s] = splitBill([1500], 1493);
    const ret = { net: s.net, tax: 0, of: 200, back: 0 };
    expect(refundOf({ qty: 200, ret }).amount).toBe(1493);
    const a = refundOf({ qty: 3, ret }).amount;
    const b = refundOf({ qty: 197, ret: { ...ret, back: 3 } }).amount;
    expect(a + b).toBe(1493);
  });
  it("tax in a refund comes off tax, not income", () => {
    const [s] = splitBill([1000], 1170, 170);
    const t = totals([line(1, 1000, { ret: { net: s.net, tax: s.tax, of: 1, back: 0 } })], 0, 0);
    expect(t).toMatchObject({ total: 1170, tax: 170, subtotal: 1000 });
    const p = profitOf({ type: "return", amount: 1170, tax: 170, items: [{ productId: "p", name: "x", qty: 1, unitPrice: 1000, costPrice: 700 }] } as Transaction);
    expect(p.revenue).toBe(-1000);
  });
});
