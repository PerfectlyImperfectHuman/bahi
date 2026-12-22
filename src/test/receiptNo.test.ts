import { describe, expect, it } from "vitest";
import { addTransaction, billEntries, nextReceiptNo } from "@/lib/db";

describe("bill numbers", () => {
  it("count up per phone and never repeat", async () => {
    const seen = new Set<string>();
    let prev = "";
    for (let i = 0; i < 200; i++) {
      const no = await nextReceiptNo("B");
      expect(no).toMatch(/^B-[0-9A-Z]{3}-\d{6}$/);
      expect(seen.has(no)).toBe(false);
      expect(no > prev).toBe(true);
      seen.add(no);
      prev = no;
    }
  });
  it("continue from saved bills", async () => {
    const no = await nextReceiptNo("B");
    await addTransaction({ type: "sale", amount: 100, receiptNo: no, date: new Date().toISOString() });
    const next = await nextReceiptNo("B");
    expect(Number(next.slice(-6))).toBe(Number(no.slice(-6)) + 1);
    expect((await billEntries(no)).length).toBe(1);
  });
});
