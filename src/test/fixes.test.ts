/**
 * Regression tests for the data-safety fixes of the improvement pass.
 * Each test names the problem it guards against.
 */
import { describe, it, expect } from "vitest";
import {
  db,
  addCustomer,
  addProduct,
  addTransaction,
  addTransactions,
  deleteTransaction,
  updateTransaction,
  getCustomerBalance,
  getProductStock,
  setProductStock,
  adjustStock,
  listTrash,
  restoreFromTrash,
  restoreDeleted,
  addKistPlan,
  markInstallmentPaid,
  undoInstallmentPaid,
  exportData,
  parseBackup,
  applyImport,
  createSnapshot,
  listSnapshots,
  initSettings,
  updateSettings,
  setDayCash,
  ValidationError,
} from "@/lib/db";

const customer = (name = "Ali") =>
  addCustomer({ name, phone: "", address: "", notes: "", isActive: true, creditLimit: 0, cnic: "", email: "" });

const product = (stock = 10) =>
  addProduct({ name: "Sugar", category: "", sku: "", price: 150, costPrice: 120, stock, unit: "kg", minStock: 0, isActive: true });

const plan = async (customerId: string) => {
  const p = await addKistPlan({
    customerId,
    totalAmount: 3000,
    totalInstallments: 3,
    frequency: "monthly",
    startDate: new Date().toISOString(),
    description: "Fridge",
    addAsCredit: true,
  });
  const insts = await db.kistInstallments.where("kistPlanId").equals(p.id).sortBy("installmentNumber");
  return { plan: p, insts };
};

describe("merge import does not bring back deleted records", () => {
  it("leaves a record deleted after the backup was made in the bin", async () => {
    const c = await customer();
    const t = await addTransaction({ type: "credit", customerId: c.id, amount: 500 });
    const backup = await exportData();
    await deleteTransaction(t.id);
    expect(await getCustomerBalance(c.id)).toBe(0);

    const res = await applyImport(parseBackup(backup), "merge");
    expect(res.skippedDeleted).toBe(1);
    expect(await db.transactions.get(t.id)).toBeUndefined();
    expect(await getCustomerBalance(c.id)).toBe(0);
  });

  it("replace import still restores exactly the file", async () => {
    const c = await customer();
    const t = await addTransaction({ type: "credit", customerId: c.id, amount: 500 });
    const backup = await exportData();
    await deleteTransaction(t.id);
    await applyImport(parseBackup(backup), "replace");
    expect(await getCustomerBalance(c.id)).toBe(500);
  });
});

describe("restoring a deleted kist payment never pays twice", () => {
  it("keeps the old payment in the bin if the installment was paid again", async () => {
    const c = await customer();
    const { insts } = await plan(c.id);
    const first = await markInstallmentPaid(insts[0].id);
    await deleteTransaction(first!);
    await markInstallmentPaid(insts[0].id); // paid again, new payment
    expect(await getCustomerBalance(c.id)).toBe(2000);

    const entry = (await listTrash()).find((e) => e.records.some((r) => r.data.id === first));
    await restoreFromTrash(entry!.id);
    expect(await getCustomerBalance(c.id)).toBe(2000);
    expect(await db.transactions.get(first!)).toBeUndefined();
  });

  it("does not restore an installment whose plan was deleted", async () => {
    const c = await customer();
    const { plan: p, insts } = await plan(c.id);
    const pay = await markInstallmentPaid(insts[0].id);
    await deleteTransaction(pay!);
    await db.kistInstallments.where("kistPlanId").equals(p.id).delete();
    await db.kists.delete(p.id);
    const entry = (await listTrash()).find((e) => e.records.some((r) => r.data.id === pay));
    await restoreFromTrash(entry!.id);
    expect(await db.transactions.get(pay!)).toBeDefined(); // the money was really paid
    expect(await db.kistInstallments.get(insts[0].id)).toBeUndefined(); // no orphan
  });

  it("undo of a mistaken 'mark paid' removes that payment", async () => {
    const c = await customer();
    const { plan: p, insts } = await plan(c.id);
    const pay = await markInstallmentPaid(insts[0].id);
    expect(await markInstallmentPaid(insts[0].id)).toBeNull();
    await undoInstallmentPaid(insts[0].id, pay!);
    expect(await getCustomerBalance(c.id)).toBe(3000);
    expect((await db.kistInstallments.get(insts[0].id))?.isPaid).toBe(false);
    expect((await db.kists.get(p.id))?.paidInstallments).toBe(0);
  });

  it("refuses to change the amount of a kist payment", async () => {
    const c = await customer();
    const { insts } = await plan(c.id);
    const pay = await markInstallmentPaid(insts[0].id);
    await expect(updateTransaction(pay!, { amount: 1 })).rejects.toBeInstanceOf(ValidationError);
    await updateTransaction(pay!, { description: "note only" }); // other edits are fine
  });
});

describe("stock counts are exact values", () => {
  it("a count sets the stock; later sales come off it", async () => {
    const p = await product(10);
    await setProductStock(p.id, 7);
    expect(await getProductStock(p.id)).toBe(7);
    await addTransaction({ type: "sale", amount: 300, items: [{ productId: p.id, name: "Sugar", qty: 2, unitPrice: 150, costPrice: 120 }] });
    expect(await getProductStock(p.id)).toBe(5);
  });

  it("a sale saved in the same millisecond as the count still comes off", async () => {
    const p = await product(10);
    const at = "2026-12-21T10:00:00.000Z";
    await db.stockAdjustments.add({ id: "count", productId: p.id, delta: -3, setTo: 7, reason: "Stock count", date: at, createdAt: at });
    await db.transactions.add({ id: "sale", type: "sale", amount: 300, date: at, createdAt: at, updatedAt: at, customerId: "", description: "", items: [{ productId: p.id, name: "Sugar", qty: 2, unitPrice: 150, costPrice: 120 }] } as never);
    expect(await getProductStock(p.id)).toBe(5);
  });

  it("two phones counting the same shelf don't double the change", async () => {
    const p = await product(10);
    await setProductStock(p.id, 7);
    // The other phone also counted 7 from the same starting 10 and synced its record later.
    const now = new Date(Date.now() + 1000).toISOString();
    await db.stockAdjustments.add({ id: "other-phone", productId: p.id, delta: -3, setTo: 7, reason: "Stock count", date: now, createdAt: now });
    expect(await getProductStock(p.id)).toBe(7);
  });

  it("stock in / out still adds up", async () => {
    const p = await product(10);
    await adjustStock(p.id, 5);
    await adjustStock(p.id, -2);
    expect(await getProductStock(p.id)).toBe(13);
  });
});

describe("other fixes", () => {
  it("an udhar bill and the part paid are saved together", async () => {
    const c = await customer();
    await addTransactions([
      { type: "credit", customerId: c.id, amount: 1000 },
      { type: "payment", customerId: c.id, amount: 400 },
    ]);
    expect(await getCustomerBalance(c.id)).toBe(600);
    // One bad entry: nothing is saved.
    await expect(
      addTransactions([
        { type: "credit", customerId: c.id, amount: 100 },
        { type: "payment", customerId: "missing", amount: 50 },
      ]),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await getCustomerBalance(c.id)).toBe(600);
  });

  it("a new customer with old udhar is one save", async () => {
    const c = await addCustomer(
      { name: "Bilal", phone: "", address: "", notes: "", isActive: true, creditLimit: 0, cnic: "", email: "" },
      { amount: 750, description: "Old udhar" },
    );
    expect(await getCustomerBalance(c.id)).toBe(750);
  });

  it("importing a backup without a shop level keeps this phone's level", async () => {
    await initSettings();
    await updateSettings({ shopType: "pro", shopName: "My Store" });
    const file = JSON.stringify({ version: 2, settings: [{ id: "default", shopName: "Old Store" }] });
    await applyImport(parseBackup(file), "replace");
    const s = await db.settings.get("default");
    expect(s?.shopType).toBe("pro");
    expect(s?.shopName).toBe("Old Store");
  });

  it("daily copies never push out the safety copy", async () => {
    await customer();
    await createSnapshot("Before delete-all");
    for (let i = 0; i < 8; i++) await createSnapshot("Daily automatic");
    const list = await listSnapshots();
    expect(list.some((s) => s.reason === "Before delete-all")).toBe(true);
    expect(list.filter((s) => s.reason === "Daily automatic")).toHaveLength(4);
  });

  it("day cash is stored per day and can be cleared", async () => {
    await setDayCash("2026-12-01", "opening", 2000);
    await setDayCash("2026-12-01", "counted", 5400);
    expect(await db.dayCash.get("2026-12-01")).toMatchObject({ opening: 2000, counted: 5400 });
    await setDayCash("2026-12-01", "counted", null);
    expect((await db.dayCash.get("2026-12-01"))?.counted).toBeUndefined();
    await expect(setDayCash("01-12-2026", "opening", 1)).rejects.toBeInstanceOf(ValidationError);
  });

  it("undo after delete restores the entry", async () => {
    const c = await customer();
    const t = await addTransaction({ type: "credit", customerId: c.id, amount: 300 });
    await deleteTransaction(t.id);
    expect(await restoreDeleted(t.id)).toBe(true);
    expect(await getCustomerBalance(c.id)).toBe(300);
    expect(await restoreDeleted(t.id)).toBe(false);
  });
});
