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

// ── Reports upgrade ────────────────────────────────────────────────────────
import {
  biggestExpenses,
  categorySales,
  deadStock,
  expenseByMethod,
  gallaCounts,
  itemStats,
  moneyFlow,
  monthPace,
  runningOut,
  saleHour,
  salesByHour,
  salesByWeekday,
  stockWorth,
  supplierTotals,
  topCustomers,
  udharAges,
  weekStart,
} from "@/screens/reports/compute";
import { expensesCsv, itemsCsv, salesCsv } from "@/screens/reports/reportFile";
import type { DayCash, Product } from "@/types";

const atHour = (ymd: string, h: number, m = 0) => {
  const [y, mo, d] = ymd.split("-").map(Number);
  return new Date(y, mo - 1, d, h, m).toISOString();
};
const prod = (id: string, extra: Partial<Product> = {}): Product =>
  ({ id, name: id, category: "", sku: "", price: 100, costPrice: 80, stock: 0, unit: "pcs", minStock: 0, isActive: true, createdAt: at("2026-01-01"), updatedAt: at("2026-01-01"), ...extra }) as Product;
const line = (productId: string, qty: number, unitPrice: number, costPrice: number) => ({ productId, name: productId, qty, unitPrice, costPrice, unit: "pcs" });

describe("more report periods", () => {
  it("weeks start on Monday", () => {
    expect(weekStart("2026-12-21")).toBe("2026-12-21");
    expect(weekStart("2026-12-27")).toBe("2026-12-21");
    expect(weekStart("2026-12-24")).toBe("2026-12-21");
  });
  it("today has no comparison; this week compares to last week up to the same weekday", () => {
    expect(periodRanges("today", "2026-12-24")).toEqual({ cur: { start: "2026-12-24", end: "2026-12-24" }, prev: null });
    expect(periodRanges("week", "2026-12-24")).toEqual({
      cur: { start: "2026-12-21", end: "2026-12-24" },
      prev: { start: "2026-12-14", end: "2026-12-17" },
    });
  });
  it("picked dates compare with the same number of days just before, either order", () => {
    const want = { cur: { start: "2026-12-10", end: "2026-12-12" }, prev: { start: "2026-12-07", end: "2026-12-09" } };
    expect(periodRanges("custom", "2026-12-24", undefined, { start: "2026-12-10", end: "2026-12-12" })).toEqual(want);
    expect(periodRanges("custom", "2026-12-24", undefined, { start: "2026-12-12", end: "2026-12-10" })).toEqual(want);
  });
});

describe("sales detail", () => {
  const r = { start: "2026-12-01", end: "2026-12-31" };
  const list = [
    tx("sale", 500, "2026-12-02", { discount: 20 }),
    tx("sale", 300, "2026-12-02", { method: "wallet" }),
    tx("sale", 200, "2026-12-02", { method: "bank", tax: 10 }),
    tx("credit", 700, "2026-12-03", { customerId: "c1" }),
    tx("credit", 900, "2026-12-03", { customerId: "c1", opening: true }),
    tx("return", 50, "2026-12-04"),
  ];
  it("splits sales by how they were paid, and adds discount, tax, biggest bill and returns", () => {
    const t = totals(list, [], r);
    expect(t.byMethod).toEqual({ cash: 500, wallet: 300, bank: 190, cheque: 0, udhar: 700 });
    expect(t.revenue).toBe(500 + 300 + 190 + 700 - 50);
    expect(t.discounts).toBe(20);
    expect(t.tax).toBe(10);
    expect(t.biggestBill).toBe(700);
    expect(t.returnCount).toBe(1);
    expect(t.saleCount).toBe(4);
  });
  it("hours come only from entries written on the day they happened", () => {
    const live = tx("sale", 400, "2026-12-05", { date: atHour("2026-12-05", 18, 30), createdAt: atHour("2026-12-05", 18, 30) });
    const late = tx("sale", 900, "2026-12-05", { date: atHour("2026-12-05", 9), createdAt: atHour("2026-12-06", 10) });
    expect(saleHour(live)).toBe(18);
    expect(saleHour(late)).toBeNull();
    const h = salesByHour([live, late], r);
    expect(h[18]).toEqual({ hour: 18, value: 400, count: 1 });
    expect(h.reduce((s, x) => s + x.count, 0)).toBe(1);
  });
  it("weekday averages divide by how many of that weekday there were since the first sale", () => {
    const w = salesByWeekday([tx("sale", 300, "2026-12-14"), tx("sale", 100, "2026-12-21"), tx("sale", 70, "2026-12-26")], { start: "2026-12-01", end: "2026-12-27" });
    expect(w[0]).toEqual({ dow: 1, total: 400, days: 2, avg: 200 }); // Monday first
    expect(w[5]).toEqual({ dow: 6, total: 70, days: 2, avg: 35 }); // Saturday
    expect(w.map((x) => x.dow)).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });
  it("money in and out is not profit: every sale paid now, payments, expenses, suppliers, cash refunds", () => {
    const f = moneyFlow(
      [
        tx("sale", 500, "2026-12-02"),
        tx("sale", 300, "2026-12-02", { method: "wallet" }),
        tx("credit", 999, "2026-12-02", { customerId: "c" }),
        tx("payment", 200, "2026-12-03", { customerId: "c" }),
        tx("payment", 5000, "2026-12-03", { customerId: "c", opening: true }),
        tx("supplier_payment", 100, "2026-12-03", { supplierId: "s" }),
        tx("return", 50, "2026-12-04"),
        tx("return", 40, "2026-12-04", { toKhata: true }),
      ],
      [ex(70, "2026-12-05")],
      r,
    );
    expect(f).toMatchObject({ moneyIn: 1000, moneyOut: 220, net: 780, received: 200, returnsPaid: 50 });
  });
  it("month pace needs three days and stops on the last day", () => {
    expect(monthPace(1000, "2026-12-10")).toEqual({ daysGone: 10, daysInMonth: 31, projected: 3100 });
    expect(monthPace(1000, "2026-12-02")).toBeNull();
    expect(monthPace(1000, "2026-12-31")).toBeNull();
    expect(monthPace(1000, "2026-02-14")!.daysInMonth).toBe(28);
  });
  it("galla counts add up short and over, and skip counts without an expected figure", () => {
    const rows = [
      { id: "2026-12-01", counted: 900, countedExpected: 1000 },
      { id: "2026-12-02", counted: 1010, countedExpected: 1000 },
      { id: "2026-12-03", counted: 500 },
      { id: "2026-11-30", counted: 0, countedExpected: 100 },
    ] as DayCash[];
    expect(gallaCounts(rows, r)).toEqual({ days: 2, short: 100, over: 10, net: -90 });
  });
});

describe("items and stock", () => {
  const r = { start: "2026-12-01", end: "2026-12-31" };
  it("flags items sold below cost and groups by category", () => {
    const rows = itemStats([tx("sale", 0, "2026-12-02", { items: [line("a", 2, 90, 100), line("b", 1, 50, 40)] })], r);
    expect(rows.find((x) => x.key === "a")).toMatchObject({ revenue: 180, cost: 200, profit: -20, belowCost: 20 });
    expect(rows.find((x) => x.key === "b")!.belowCost).toBe(0);
    const cats = categorySales(rows, [prod("a", { category: "Ghee" }), prod("b")]);
    expect(cats).toEqual([
      { category: "Ghee", revenue: 180, profit: -20 },
      { category: "", revenue: 50, profit: 10 },
    ]);
  });
  it("stock worth counts only what is on the shelf", () => {
    const w = stockWorth([
      prod("a", { stock: 10, price: 120, costPrice: 100, minStock: 10 }),
      prod("b", { stock: 2, price: 50, costPrice: 0 }),
      prod("c", { stock: 0, openingStock: 5 }),
      prod("untracked", { stock: -3 }),
      prod("d", { stock: 5, isActive: false }),
    ]);
    expect(w).toEqual({ items: 4, inStock: 2, atCost: 1000, atPrice: 1300, noCost: 1, low: 1, out: 1 });
  });
  it("stuck stock: nothing sold for 60 days, most money first", () => {
    const products = [
      prod("old", { stock: 4, costPrice: 50 }),
      prod("never", { stock: 10, costPrice: 0, price: 30 }),
      prod("fresh", { stock: 3 }),
      prod("new", { stock: 9, createdAt: at("2026-12-01") }),
    ];
    const txns = [tx("sale", 0, "2026-09-01", { items: [line("old", 1, 60, 50)] }), tx("sale", 0, "2026-12-10", { items: [line("fresh", 1, 100, 80)] })];
    const d = deadStock(products, txns, "2026-12-21");
    expect(d.map((x) => [x.id, x.value, x.lastSold])).toEqual([
      ["never", 300, null],
      ["old", 200, "2026-09-01"],
    ]);
  });
  it("running out: at the last 30 days' pace, soonest first, finished ones too", () => {
    const products = [
      prod("fast", { stock: 6 }),
      prod("slow", { stock: 100 }),
      prod("gone", { stock: 0, openingStock: 2 }),
      prod("untracked", { stock: -40 }),
      prod("newish", { stock: 5, createdAt: at("2026-12-17") }),
    ];
    const txns = [
      tx("sale", 0, "2026-12-10", { items: [line("fast", 30, 1, 0)] }), // 1 a day → 6 days left
      tx("sale", 0, "2026-12-10", { items: [line("slow", 3, 1, 0)] }),
      tx("sale", 0, "2026-12-20", { items: [line("gone", 2, 1, 0)] }),
      tx("sale", 0, "2026-12-20", { items: [line("untracked", 40, 1, 0)] }),
      tx("sale", 0, "2026-12-20", { items: [line("newish", 5, 1, 0)] }), // 5 in 5 days → 5 left
      tx("sale", 0, "2026-10-01", { items: [line("fast", 500, 1, 0)] }), // too old to count
    ];
    const list = runningOut(products, txns, "2026-12-21");
    expect(list.find((x) => x.id === "fast")).toMatchObject({ sold: 30, days: 30, perDay: 1 });
    expect(list.find((x) => x.id === "newish")).toMatchObject({ sold: 5, days: 5 });
    expect(list.map((x) => [x.id, x.daysLeft])).toEqual([
      ["gone", 0],
      ["newish", 5],
      ["fast", 6],
    ]);
  });
});

describe("khata and expenses in reports", () => {
  const r = { start: "2026-12-01", end: "2026-12-31" };
  it("best customers by what they bought; suppliers by what was bought from them", () => {
    const names = new Map([["a", "Ali"], ["b", "Bilal"]]);
    const txns = [
      tx("sale", 300, "2026-12-02", { customerId: "a" }),
      tx("credit", 500, "2026-12-03", { customerId: "a" }),
      tx("credit", 600, "2026-12-03", { customerId: "b" }),
      tx("payment", 100, "2026-12-04", { customerId: "b" }),
      tx("credit", 9999, "2026-12-03", { customerId: "b", opening: true }),
    ];
    expect(topCustomers(txns, r, names)).toEqual([
      { id: "a", name: "Ali", bought: 800, bills: 2, paid: 0 },
      { id: "b", name: "Bilal", bought: 600, bills: 1, paid: 100 },
    ]);
    const s = supplierTotals(
      [tx("purchase", 1000, "2026-12-02", { supplierId: "s1", partyType: "supplier" }), tx("supplier_payment", 400, "2026-12-03", { supplierId: "s1", partyType: "supplier" })],
      r,
      new Map([["s1", "Haji"]]),
    );
    expect(s).toEqual([{ id: "s1", name: "Haji", bought: 1000, paid: 400 }]);
  });
  it("udhar by age: the oldest udhar is paid first", () => {
    const txns = [
      tx("credit", 500, "2026-08-01", { customerId: "a" }),
      tx("credit", 300, "2026-12-10", { customerId: "a" }),
      tx("payment", 500, "2026-12-15", { customerId: "a" }),
      tx("credit", 200, "2026-10-01", { customerId: "b" }),
    ];
    const ages = udharAges([{ id: "a", balance: 300 }, { id: "b", balance: 200 }, { id: "c", balance: 0 }], txns, "2026-12-21");
    expect(ages[0]).toEqual({ amount: 300, people: 1 });
    expect(ages[2]).toEqual({ amount: 200, people: 1 });
    expect(ages[3]).toEqual({ amount: 0, people: 0 });
  });
  it("expenses by how they were paid, and the biggest ones", () => {
    const list = [ex(100, "2026-12-02"), { ...ex(300, "2026-12-03"), method: "bank" as const }, { ...ex(50, "2026-12-04"), method: "wallet" as const }, ex(999, "2026-11-01")];
    expect(expenseByMethod(list, r)).toEqual({ cash: 100, wallet: 50, bank: 300 });
    expect(biggestExpenses(list, r, 2).map((e) => e.amount)).toEqual([300, 100]);
  });
});

describe("report spreadsheets", () => {
  const r = { start: "2026-12-01", end: "2026-12-31" };
  it("sales CSV: one row per sale, returns negative, profit blank without cost, formulas made text", () => {
    const text = salesCsv(
      [
        tx("sale", 200, "2026-12-03", { method: "wallet", receiptNo: "B-2", items: [line("a", 2, 100, 80)] }),
        tx("credit", 150, "2026-12-02", { customerId: "c", description: "=HYPERLINK(1)" }),
        tx("return", 40, "2026-12-04", { toKhata: true, customerId: "c" }),
        tx("credit", 999, "2026-12-02", { customerId: "c", opening: true }),
      ],
      r,
      new Map([["c", "Ali, Khan"]]),
    );
    const rows = text.replace("\uFEFF", "").trim().split("\r\n");
    expect(rows[0]).toBe("date,time,bill_no,type,customer,paid_by,amount,discount,tax,cost,profit,items_or_note");
    expect(rows).toHaveLength(4);
    expect(rows[1]).toContain(`Udhar,"Ali, Khan",Udhar,150,0,0,,,'=HYPERLINK(1)`);
    expect(rows[2]).toContain("B-2,Sale,,JazzCash/Easypaisa,200,0,0,160,40,a x2");
    expect(rows[3]).toContain("Return,\"Ali, Khan\",Off khata,-40");
  });
  it("items and expenses CSV", () => {
    expect(itemsCsv(itemStats([tx("sale", 0, "2026-12-02", { items: [line("a", 2, 90, 100)] })], r))).toContain("a,pcs,2,180,200,-20,20");
    const e = expensesCsv([{ ...ex(300, "2026-12-03", "Bijli"), method: "bank", note: "Dec" }], r);
    expect(e).toContain("2026-12-03,Bijli,Bank,300,Dec");
  });
});

describe("profit with old bills that had no purchase price", () => {
  it("borrows today's purchase price, labelled as an estimate", async () => {
    const { costFillFrom, itemStats } = await import("@/screens/reports/compute");
    const r = { start: "2026-12-01", end: "2026-12-31" };
    const tx = (items: { productId: string; qty: number; unitPrice: number; costPrice: number; pack?: string; perPack?: number }[]) =>
      ({
        id: Math.random().toString(36),
        type: "sale",
        amount: items.reduce((n, i) => n + i.qty * i.unitPrice, 0),
        date: "2026-12-10T10:00:00.000Z",
        description: "",
        createdAt: "2026-12-10T10:00:00.000Z",
        items: items.map((i) => ({ name: i.productId, ...i })),
      }) as never;
    const txns = [tx([{ productId: "tea", qty: 2, unitPrice: 100, costPrice: 0 }]), tx([{ productId: "tea", qty: 1, unitPrice: 1200, costPrice: 0, pack: "Carton", perPack: 12 }])];
    const fill = costFillFrom([{ id: "tea", costPrice: 80 }]);
    const t = totals(txns, [], r, fill);
    expect(t.cogs).toBe(160 + 960);
    expect(t.estimatedCost).toBe(1120);
    expect(t.uncosted).toBe(0);
    expect(totals(txns, [], r).uncosted).toBe(1400);
    expect(itemStats(txns, r, fill)[0].belowCost).toBe(0);
  });
});
