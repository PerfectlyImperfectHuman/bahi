import { describe, it, expect, vi } from "vitest";
import {
  db,
  addCustomer,
  addProduct,
  addTransaction,
  addTransactions,
  getCustomerBalance,
  getProductStock,
  summarizeDay,
  profitOf,
  deleteBill,
  billEntries,
  returnedQty,
  listTrash,
  restoreFromTrash,
  checkReturn,
  balanceAt,
} from "@/lib/db";
import { receiptFromEntries } from "@/screens/bill/Receipt";
import { billProfit } from "@/screens/bill/PaySheet";
import { sanitizeRecord } from "@/data/sanitize";
import { totals as reportTotals, topItems } from "@/screens/reports/compute";
import { todayLocal } from "@/lib/utils";

const customer = () => addCustomer({ name: "Ali", phone: "", address: "", notes: "", isActive: true, creditLimit: 0, cnic: "", email: "" });
const sugar = (stock = 10) => addProduct({ name: "Sugar", category: "", sku: "", price: 150, costPrice: 120, stock, unit: "kg", minStock: 0, isActive: true });
const line = (productId: string, qty: number) => ({ productId, name: "Sugar", qty, unitPrice: 150, costPrice: 120 });

describe("returns", () => {
  it("cash refund: stock comes back, drawer pays out, profit is undone", async () => {
    const p = await sugar(10);
    await addTransaction({ type: "sale", amount: 450, items: [line(p.id, 3)], receiptNo: "B-1" });
    await addTransaction({ type: "return", amount: 150, items: [line(p.id, 1)], receiptNo: "R-1", returnOf: "B-1" });
    expect(await getProductStock(p.id)).toBe(8);
    const all = await db.transactions.toArray();
    const day = summarizeDay(todayLocal(), all, []);
    expect(day.cashSales).toBe(450);
    expect(day.cashReturns).toBe(150);
    expect(day.returnCount).toBe(1);
    const ret = all.find((t) => t.type === "return")!;
    expect(profitOf(ret)).toEqual({ revenue: -150, cost: -120, known: true, estimated: 0 });
    expect((await returnedQty("B-1")).get(p.id)).toBe(1);
  });

  it("off khata: the customer owes less and no cash moves", async () => {
    const c = await customer();
    const p = await sugar(10);
    await addTransaction({ type: "credit", customerId: c.id, amount: 450, items: [line(p.id, 3)], receiptNo: "B-2" });
    await addTransaction({ type: "return", customerId: c.id, toKhata: true, amount: 300, items: [line(p.id, 2)], returnOf: "B-2", receiptNo: "R-2" });
    expect(await getCustomerBalance(c.id)).toBe(150);
    const day = summarizeDay(todayLocal(), await db.transactions.toArray(), []);
    expect(day.cashReturns).toBe(0);
    expect(day.returnsTotal).toBe(300);
  });

  it("a khata refund needs a customer", async () => {
    await expect(addTransaction({ type: "return", toKhata: true, amount: 10 })).rejects.toThrow();
  });

  it("reports count returns as negative sales", async () => {
    const p = await sugar(10);
    await addTransaction({ type: "sale", amount: 450, items: [line(p.id, 3)] });
    await addTransaction({ type: "return", amount: 150, items: [line(p.id, 1)] });
    const all = await db.transactions.toArray();
    const r = { start: todayLocal(), end: todayLocal() };
    const t = reportTotals(all, [], r);
    expect(t.revenue).toBe(300);
    expect(t.cogs).toBe(240);
    expect(t.saleCount).toBe(1);
    expect(t.returns).toBe(150);
    expect(topItems(all, r)[0]).toMatchObject({ qty: 2, revenue: 300, profit: 60 });
  });

  it("survives sync: the sanitizer keeps return fields", () => {
    const now = new Date().toISOString();
    const rec = sanitizeRecord("transactions", { id: "x", type: "return", amount: 5, date: now, createdAt: now, customerId: "c", toKhata: true, returnOf: "B-9", description: "" });
    expect(rec).toMatchObject({ type: "return", toKhata: true, returnOf: "B-9" });
    const sale = sanitizeRecord("transactions", { id: "y", type: "sale", amount: 5, date: now, createdAt: now, toKhata: true, description: "" });
    expect(sale?.toKhata).toBeUndefined();
  });
});

describe("wallet and bank sales", () => {
  it("are sales but not drawer cash", async () => {
    await addTransaction({ type: "sale", amount: 1000 });
    await addTransaction({ type: "sale", amount: 400, method: "wallet" });
    const day = summarizeDay(todayLocal(), await db.transactions.toArray(), []);
    expect(day.cashSales).toBe(1400);
    expect(day.nonCashSales).toBe(400);
    expect(day.nonCashReceived).toBe(400);
  });
});

describe("undo a bill", () => {
  it("removes the bill and the part paid on it together, and restores both", async () => {
    const c = await customer();
    const p = await sugar(10);
    await addTransactions([
      { type: "credit", customerId: c.id, amount: 450, items: [line(p.id, 3)], receiptNo: "B-3" },
      { type: "payment", customerId: c.id, amount: 200, receiptNo: "B-3", description: "Paid on bill B-3" },
    ]);
    expect(await getCustomerBalance(c.id)).toBe(250);
    expect(await billEntries("B-3")).toHaveLength(2);
    expect(await deleteBill("B-3")).toBe(2);
    expect(await getCustomerBalance(c.id)).toBe(0);
    expect(await getProductStock(p.id)).toBe(10);
    const [bin] = await listTrash();
    expect(bin.records).toHaveLength(2);
    await restoreFromTrash(bin.id);
    expect(await getCustomerBalance(c.id)).toBe(250);
    expect(await getProductStock(p.id)).toBe(7);
  });

  it("finds older part-payments by their note", async () => {
    const c = await customer();
    await addTransactions([
      { type: "credit", customerId: c.id, amount: 300, items: [line("p", 2)], receiptNo: "B-4" },
      { type: "payment", customerId: c.id, amount: 100, description: "Paid on bill B-4" },
    ]);
    expect(await billEntries("B-4")).toHaveLength(2);
  });

  it("refuses while goods from it were returned", async () => {
    const p = await sugar(10);
    await addTransaction({ type: "sale", amount: 450, items: [line(p.id, 3)], receiptNo: "B-5" });
    await addTransaction({ type: "return", amount: 150, items: [line(p.id, 1)], receiptNo: "R-5", returnOf: "B-5" });
    await expect(deleteBill("B-5")).rejects.toThrow();
    // The return itself can be undone, then the bill.
    await deleteBill("R-5");
    await deleteBill("B-5");
    expect(await getProductStock(p.id)).toBe(10);
  });
});

import { discountAmount, splitQty, readScaleLabel, scaleProduct, scaleQty, totals as billTotals, loadHeld, saveHeld } from "@/screens/bill/cart";

describe("bill shortcuts", () => {
  it("reads a discount in rupees or percent, never above the subtotal", () => {
    expect(discountAmount("50", 1000)).toBe(50);
    expect(discountAmount("10%", 1250)).toBe(125);
    expect(discountAmount("150%", 200)).toBe(200);
    expect(discountAmount("", 100)).toBe(0);
    expect(billTotals([{ key: "a", productId: "a", name: "A", unit: "pcs", qty: 2, unitPrice: 500, costPrice: 0 }], "10%", 0).total).toBe(900);
  });
  it("reads a quantity typed before a code", () => {
    expect(splitQty("3*8961103600707")).toEqual({ qty: 3, rest: "8961103600707" });
    expect(splitQty("2.5 x sugar")).toEqual({ qty: 2.5, rest: "sugar" });
    expect(splitQty("8961103600707")).toEqual({ qty: 1, rest: "8961103600707" });
    expect(splitQty("0*abc")).toEqual({ qty: 1, rest: "0*abc" });
  });
  it("reads weighing-scale labels", () => {
    // 21 | item 00012 | 01250 g | check digit
    const r = readScaleLabel("2100012012508", "weight")!;
    expect(r).toEqual({ itemCode: "12", value: 1250 });
    expect(readScaleLabel("2100012012508", "off")).toBeNull();
    expect(readScaleLabel("8961103600707", "weight")).toBeNull();
    const items = [{ sku: "8961103600707", unit: "kg", price: 100 }, { sku: "012", unit: "kg", price: 160 }];
    expect(scaleProduct(items, "12")).toBe(items[1]);
    expect(scaleQty(1250, "weight", { unit: "kg", price: 160 })).toBe(1.25);
    expect(scaleQty(1250, "weight", { unit: "g", price: 1 })).toBe(1250);
    expect(scaleQty(200, "price", { unit: "kg", price: 160 })).toBe(1.25);
  });
  it("keeps held bills across a restart", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    saveHeld([{ id: "h1", at: "2026-12-21T10:00:00Z", cart: [{ key: "a", productId: "a", name: "A", unit: "pcs", qty: 1, unitPrice: 5, costPrice: 0 }], customerId: "", discount: "" }]);
    expect(loadHeld().map((h) => h.id)).toEqual(["h1"]);
    saveHeld([]);
    expect(loadHeld()).toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe("returns against a bill", () => {
  it("can't bring back more than is left on the bill", async () => {
    const p = await sugar(10);
    await addTransaction({ type: "sale", amount: 450, items: [line(p.id, 3)], receiptNo: "B-9" });
    await expect(checkReturn("B-9", [line(p.id, 3)])).resolves.toBeUndefined();
    await addTransaction({ type: "return", amount: 300, items: [line(p.id, 2)], receiptNo: "R-9", returnOf: "B-9" });
    await expect(checkReturn("B-9", [line(p.id, 1)])).resolves.toBeUndefined();
    await expect(checkReturn("B-9", [line(p.id, 2)])).rejects.toMatchObject({ key: "err_return_too_many" });
    await expect(checkReturn("B-9", [line("other", 1)])).rejects.toMatchObject({ key: "err_return_too_many" });
    await expect(checkReturn("NOPE", [line(p.id, 1)])).rejects.toMatchObject({ key: "err_not_found" });
  });
});

describe("old bills", () => {
  it("rebuild the receipt with the khata balance as it was then", async () => {
    const c = await customer();
    const p = await sugar(10);
    const at = new Date(Date.now() - 60_000).toISOString();
    await addTransactions([
      { type: "credit", customerId: c.id, amount: 405, items: [line(p.id, 3)], discount: 45, receiptNo: "B-5", date: at },
      { type: "payment", customerId: c.id, amount: 100, receiptNo: "B-5", description: "Paid on bill B-5", date: at },
    ]);
    // A later payment must not change what the old bill shows.
    await addTransaction({ type: "payment", customerId: c.id, amount: 200 });
    expect(await getCustomerBalance(c.id)).toBe(105);
    const bal = await balanceAt(c.id, at);
    expect(bal).toBe(305);
    const r = receiptFromEntries(await billEntries("B-5"), { customerName: "Ali", balanceAfter: bal })!;
    expect(r.mode).toBe("udhar");
    expect(r.totals).toEqual({ subtotal: 450, discount: 45, tax: 0, roundOff: 0, total: 405, count: 1 });
    expect(r.paidNow).toBe(100);
    expect(r.balanceAfter).toBe(305);
  });

  it("show online sales and returns for what they are", async () => {
    const p = await sugar(10);
    await addTransaction({ type: "sale", amount: 150, items: [line(p.id, 1)], receiptNo: "B-6", method: "wallet" });
    await addTransaction({ type: "return", amount: 150, items: [line(p.id, 1)], receiptNo: "R-6", returnOf: "B-6", method: "bank" });
    const sale = receiptFromEntries(await billEntries("B-6"), {})!;
    expect([sale.mode, sale.method, sale.returning]).toEqual(["online", "wallet", undefined]);
    const ret = receiptFromEntries(await billEntries("R-6"), {})!;
    expect([ret.mode, ret.method, ret.returning, ret.returnOf]).toEqual(["online", "bank", true, "B-6"]);
  });
});

describe("bill profit", () => {
  it("counts only lines with a purchase price, after the discount", () => {
    const l = (o: Partial<{ productId: string; unitPrice: number; costPrice: number; qty: number }>) => ({
      key: o.productId ?? "x",
      productId: o.productId ?? "x",
      name: "x",
      unit: "",
      qty: o.qty ?? 1,
      unitPrice: o.unitPrice ?? 100,
      costPrice: o.costPrice ?? 0,
    });
    expect(billProfit([l({ productId: "a", costPrice: 80, qty: 2 })], 10)).toEqual({ amount: 30, complete: true });
    expect(billProfit([l({ productId: "a", costPrice: 80 }), l({ productId: "custom:1" })], 0)).toEqual({ amount: 20, complete: false });
  });
});
