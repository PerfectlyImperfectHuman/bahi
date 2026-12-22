import { afterEach, describe, expect, it } from "vitest";
import {
  db,
  addProduct,
  addTransaction,
  addExpense,
  addBranch,
  deleteBranch,
  transferStock,
  listTransfers,
  undoTransfer,
  setProductStock,
  getProductStock,
  computeStockMap,
  loadGalla,
  setDayCash,
  setBranch,
  MAIN_BRANCH,
} from "@/lib/db";
import { sanitizeRecord } from "@/data/sanitize";
import { todayLocal } from "@/lib/utils";

const sugar = (stock = 10) => addProduct({ name: "Sugar", category: "", sku: "", price: 150, costPrice: 120, stock, unit: "kg", minStock: 0, isActive: true });
const line = (productId: string, qty: number) => ({ productId, name: "Sugar", qty, unitPrice: 150, costPrice: 120 });

afterEach(() => setBranch(null));

describe("branches", () => {
  it("keeps stock per branch; opening stock is the main branch's", async () => {
    const p = await sugar(10);
    const g = await addBranch({ name: "Gulberg", address: "Main Blvd" });
    await transferStock({ productId: p.id, qty: 4, from: MAIN_BRANCH, to: g.id, note: "rickshaw" });

    setBranch(g.id);
    await addTransaction({ type: "sale", amount: 150, items: [line(p.id, 1)], receiptNo: "B-G1" });
    expect(await getProductStock(p.id)).toBe(3);
    setBranch(MAIN_BRANCH);
    expect(await getProductStock(p.id)).toBe(6);
    // Whole shop: 10 − 1 sold.
    const [products, txns, adj] = await Promise.all([db.products.toArray(), db.transactions.toArray(), db.stockAdjustments.toArray()]);
    expect(computeStockMap(products, txns, adj, null).get(p.id)).toBe(9);

    const sale = txns.find((t) => t.receiptNo === "B-G1")!;
    expect(sale.branchId).toBe(g.id);
    const list = await listTransfers();
    expect(list).toEqual([expect.objectContaining({ productId: p.id, qty: 4, from: MAIN_BRANCH, to: g.id, note: "rickshaw" })]);
  });

  it("a stock count at one branch does not touch the other", async () => {
    const p = await sugar(10);
    const g = await addBranch({ name: "DHA" });
    await transferStock({ productId: p.id, qty: 5, from: MAIN_BRANCH, to: g.id });
    setBranch(g.id);
    await setProductStock(p.id, 2); // 3 lost at DHA
    expect(await getProductStock(p.id)).toBe(2);
    setBranch(MAIN_BRANCH);
    expect(await getProductStock(p.id)).toBe(5);
    const [products, txns, adj] = await Promise.all([db.products.toArray(), db.transactions.toArray(), db.stockAdjustments.toArray()]);
    expect(computeStockMap(products, txns, adj, null).get(p.id)).toBe(7);
  });

  it("undoing a transfer takes both halves back", async () => {
    const p = await sugar(10);
    const g = await addBranch({ name: "Saddar" });
    const id = await transferStock({ productId: p.id, qty: 3, from: MAIN_BRANCH, to: g.id });
    await undoTransfer(id);
    setBranch(g.id);
    expect(await getProductStock(p.id)).toBe(0);
    setBranch(MAIN_BRANCH);
    expect(await getProductStock(p.id)).toBe(10);
    expect(await listTransfers()).toEqual([]);
  });

  it("refuses bad transfers and duplicate names; a used branch cannot be deleted", async () => {
    const p = await sugar(1);
    const g = await addBranch({ name: "Johar Town" });
    await expect(addBranch({ name: " johar town " })).rejects.toMatchObject({ key: "err_branch_dup" });
    await expect(transferStock({ productId: p.id, qty: 1, from: g.id, to: g.id })).rejects.toMatchObject({ key: "err_branch_same" });
    await expect(transferStock({ productId: p.id, qty: 0, from: MAIN_BRANCH, to: g.id })).rejects.toMatchObject({ key: "err_qty" });
    await expect(transferStock({ productId: p.id, qty: 1, from: MAIN_BRANCH, to: "b_nope" })).rejects.toMatchObject({ key: "err_not_found" });
    await transferStock({ productId: p.id, qty: 1, from: MAIN_BRANCH, to: g.id });
    await expect(deleteBranch(g.id)).rejects.toMatchObject({ key: "err_branch_used" });
    const empty = await addBranch({ name: "Empty" });
    await deleteBranch(empty.id);
    expect(await db.branches.get(empty.id)).toBeUndefined();
  });

  it("each branch has its own galla", async () => {
    const day = todayLocal();
    const g = await addBranch({ name: "Gulberg" });
    await addTransaction({ type: "sale", amount: 1000 });
    await setDayCash(day, "opening", 500);
    setBranch(g.id);
    await addTransaction({ type: "sale", amount: 300 });
    await addExpense({ date: new Date().toISOString(), category: "Tea", amount: 50, note: "" });
    await setDayCash(day, "opening", 200);

    const gb = await loadGalla(day, 3, g.id);
    const today = gb.book[gb.book.length - 1];
    expect(today.opening).toBe(200);
    expect(today.expected).toBe(450);
    const mb = await loadGalla(day, 3, MAIN_BRANCH);
    expect(mb.book[mb.book.length - 1].expected).toBe(1500);
    expect(await db.dayCash.get(`${day}__${g.id}`)).toMatchObject({ opening: 200 });
    expect(await db.dayCash.get(day)).toMatchObject({ opening: 500 });
  });

  it("sync accepts branch records and per-branch galla rows", () => {
    expect(sanitizeRecord("dayCash", { id: "2026-12-22__b_abc123", opening: 10, createdAt: "2026-12-22T00:00:00.000Z" })?.id).toBe("2026-12-22__b_abc123");
    expect(sanitizeRecord("dayCash", { id: "2026-12-22__../x", createdAt: "2026-12-22T00:00:00.000Z" })).toBeNull();
    expect(sanitizeRecord("branches", { id: "b_1", name: "Gulberg", isActive: true, createdAt: "2026-12-22T00:00:00.000Z" })).toMatchObject({ name: "Gulberg" });
    expect(sanitizeRecord("stockAdjustments", { id: "a", productId: "p", delta: 2, reason: "x", date: "2026-12-22T00:00:00.000Z", branchId: "b_1", transferId: "t", createdAt: "2026-12-22T00:00:00.000Z" })).toMatchObject({ branchId: "b_1", transferId: "t" });
  });
});
