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
