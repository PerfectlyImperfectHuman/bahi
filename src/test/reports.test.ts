import { describe, expect, it } from "vitest";
import { expenseBreakdown, periodRanges, salesBuckets, slowPayers, topItems, totals } from "@/screens/reports/compute";
import type { Expense, Transaction } from "@/types";

/** ISO for local noon of a YYYY-MM-DD day (stays on that day in any zone). */
const at = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d, 12).toISOString();
};
let n = 0;
const tx = (type: Transaction["type"], amount: number, ymd: string, extra: Partial<Transaction> = {}): Transaction =>
  ({ id: `t${n++}`, type, amount, date: at(ymd), customerId: "", description: "", createdAt: at(ymd), ...extra }) as Transaction;
const ex = (amount: number, ymd: string, category = "Rent"): Expense => ({ id: `e${n++}`, amount, date: at(ymd), category, note: "", createdAt: at(ymd) });

describe("report periods", () => {
  it("compares this month with last month up to the same date", () => {
    expect(periodRanges("month", "2026-03-31")).toEqual({
      cur: { start: "2026-03-01", end: "2026-03-31" },
      prev: { start: "2026-02-01", end: "2026-02-28" },
    });
  });
  it("last month is the whole month, compared with the month before", () => {
    expect(periodRanges("lastmonth", "2026-01-15")).toEqual({
      cur: { start: "2025-12-01", end: "2025-12-31" },
      prev: { start: "2025-11-01", end: "2025-11-30" },
    });
  });
  it("this year to date against last year to date; all has no comparison", () => {
    expect(periodRanges("year", "2026-12-18").prev).toEqual({ start: "2025-01-01", end: "2025-12-18" });
    expect(periodRanges("all", "2026-12-18", "2024-05-02")).toEqual({ cur: { start: "2024-05-02", end: "2026-12-18" }, prev: null });
  });
});

describe("report totals", () => {
  const r = { start: "2026-12-01", end: "2026-12-31" };
  const item = (qty: number, unitPrice: number, costPrice: number, productId = "p1", name = "Sugar") => ({ productId, name, qty, unitPrice, costPrice, unit: "kg" });
  const txns = [
    tx("sale", 500, "2026-12-02", { items: [item(2, 160, 140), item(1, 180, 0, "p2", "Oil")] }),
    tx("credit", 1000, "2026-12-03", { customerId: "c1" }),
    tx("credit", 5000, "2026-12-03", { customerId: "c1", opening: true }),
    tx("payment", 400, "2026-12-04", { customerId: "c1" }),
    tx("sale", 320, "2026-12-05", { items: [item(2, 160, 140)] }),
    tx("sale", 999, "2026-11-30"),
  ];
  const exps = [ex(100, "2026-12-02"), ex(50, "2026-12-09", "Tea / Food"), ex(70, "2026-12-10")];

  it("profit counts only sales with a known cost, and says what was left out", () => {
    const t = totals(txns, exps, r);
    expect(t.revenue).toBe(1820);
    expect(t.cashSales).toBe(820);
    expect(t.udharSales).toBe(1000);
    expect(t.costedRevenue).toBe(320);
    expect(t.cogs).toBe(280);
    expect(t.uncosted).toBe(1500);
    expect(t.expenses).toBe(220);
    expect(t.profit).toBe(320 - 280 - 220);
    expect(t.revenue - t.uncosted - t.cogs - t.expenses).toBe(t.profit);
    expect(t.udharGiven).toBe(1000);
    expect(t.recovered).toBe(400);
  });
  it("buckets sales per day inside a month", () => {
    const b = salesBuckets(txns, r);
    expect(b.unit).toBe("day");
    expect(b.buckets).toHaveLength(31);
    expect(b.buckets.find((x) => x.key === "2026-12-03")!.value).toBe(1000);
  });
  it("buckets per month for long ranges, last 12 only", () => {
    const b = salesBuckets(txns, { start: "2025-01-01", end: "2026-12-31" });
    expect(b.unit).toBe("month");
    expect(b.buckets).toHaveLength(12);
    expect(b.buckets[b.buckets.length - 1]).toEqual({ key: "2026-12", value: 1820 });
  });
  it("ranks items by money taken, with profit where cost is known", () => {
    const top = topItems(txns, r);
    expect(top[0]).toMatchObject({ name: "Sugar", qty: 4, revenue: 640, profit: 80 });
    expect(top[1]).toMatchObject({ name: "Oil", revenue: 180, profit: null });
  });
  it("groups expenses by category", () => {
    expect(expenseBreakdown(exps, r)).toEqual([
      { category: "Rent", amount: 170 },
      { category: "Tea / Food", amount: 50 },
    ]);
  });
});

describe("slow payers", () => {
  it("lists people who owe and have not paid for a month", () => {
    const txns = [
      tx("credit", 900, "2026-10-01", { customerId: "a" }),
      tx("payment", 100, "2026-10-20", { customerId: "a" }),
      tx("credit", 500, "2026-12-10", { customerId: "b" }),
      tx("credit", 300, "2026-09-01", { customerId: "c" }),
    ];
    const list = slowPayers(
      [
        { id: "a", name: "A", balance: 800 },
        { id: "b", name: "B", balance: 500 },
        { id: "c", name: "C", balance: 300 },
      ],
      txns,
      "2026-12-18",
    );
    expect(list.map((x) => [x.id, x.days, x.neverPaid])).toEqual([
      ["a", 59, false],
      ["c", 108, true],
    ]);
  });
});
