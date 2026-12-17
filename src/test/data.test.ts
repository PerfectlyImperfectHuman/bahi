import { describe, it, expect } from "vitest";
import Dexie from "dexie";
import {
  db,
  addCustomer,
  addSupplier,
  addProduct,
  updateProduct,
  addTransaction,
  deleteTransaction,
  updateTransaction,
  deleteCustomer,
  getCustomerBalance,
  getSupplierBalance,
  getProductsWithStock,
  getProductStock,
  setProductStock,
  adjustStock,
  listTrash,
  restoreFromTrash,
  addKistPlan,
  markInstallmentPaid,
  splitInstallments,
  kistDueDates,
  addCheque,
  clearCheque,
  updateChequeStatus,
  exportData,
  parseBackup,
  applyImport,
  wipeAllData,
  listSnapshots,
  getDashboardStats,
  summarizeDay,
  initSettings,
  updateSettings,
  ValidationError,
  profitOf,
} from "@/lib/db";
import { toLocalDateInput } from "@/lib/utils";

const customer = (name = "Ali") =>
  addCustomer({
    name,
    phone: "03001234567",
    address: "",
    notes: "",
    isActive: true,
    creditLimit: 0,
    cnic: "",
    email: "",
  });

const product = (name = "Sugar", stock = 10, price = 150, costPrice = 120) =>
  addProduct({
    name,
    category: "",
    sku: "",
    price,
    costPrice,
    stock,
    unit: "kg",
    minStock: 2,
    isActive: true,
  });

describe("transactions & balances", () => {
  it("computes customer balance from udhar and payments", async () => {
    const c = await customer();
    await addTransaction({ type: "credit", customerId: c.id, amount: 1000 });
    await addTransaction({ type: "credit", customerId: c.id, amount: 250.5 });
    await addTransaction({ type: "payment", customerId: c.id, amount: 300 });
    expect(await getCustomerBalance(c.id)).toBe(950.5);
  });

  it("does NOT count a cash sale against the customer's udhar", async () => {
    const c = await customer();
    await addTransaction({ type: "credit", customerId: c.id, amount: 500 });
    await addTransaction({ type: "sale", customerId: c.id, amount: 200 });
    expect(await getCustomerBalance(c.id)).toBe(500);
  });

  it("rejects invalid entries", async () => {
    const c = await customer();
    await expect(addTransaction({ type: "credit", customerId: c.id, amount: 0 })).rejects.toThrow(ValidationError);
    await expect(addTransaction({ type: "credit", customerId: c.id, amount: NaN })).rejects.toThrow(ValidationError);
    await expect(addTransaction({ type: "credit", customerId: "", amount: 10 })).rejects.toThrow(ValidationError);
    await expect(addTransaction({ type: "credit", customerId: "missing", amount: 10 })).rejects.toThrow(
      ValidationError,
    );
    await expect(addTransaction({ type: "purchase", amount: 10 })).rejects.toThrow(ValidationError);
    expect(await db.transactions.count()).toBe(0);
  });

  it("computes supplier balance including opening balance", async () => {
    const s = await addSupplier({ name: "Wholesaler", phone: "", address: "", notes: "", isActive: true, openingBalance: 5000 });
    await addTransaction({ type: "purchase", supplierId: s.id, amount: 2000 });
    await addTransaction({ type: "supplier_payment", supplierId: s.id, amount: 3000 });
    expect(await getSupplierBalance(s.id)).toBe(4000);
  });

  it("edits a simple entry but blocks amount edits on item entries", async () => {
    const c = await customer();
    const p = await product();
    const t1 = await addTransaction({ type: "credit", customerId: c.id, amount: 100 });
    await updateTransaction(t1.id, { amount: 120, description: "fixed" });
    expect((await db.transactions.get(t1.id))?.amount).toBe(120);
    const t2 = await addTransaction({
      type: "credit",
      customerId: c.id,
      amount: 150,
      items: [{ productId: p.id, name: p.name, qty: 1, unitPrice: 150, costPrice: 120 }],
    });
    await expect(updateTransaction(t2.id, { amount: 1 })).rejects.toThrow(ValidationError);
  });
});

describe("event-sourced stock", () => {
  it("derives stock from sales, purchases and adjustments", async () => {
    const p = await product("Rice", 20);
    const c = await customer();
    const s = await addSupplier({ name: "S", phone: "", address: "", notes: "", isActive: true, openingBalance: 0 });
    const item = (qty: number) => [{ productId: p.id, name: p.name, qty, unitPrice: 100, costPrice: 80 }];

    await addTransaction({ type: "sale", amount: 300, items: item(3) });
    await addTransaction({ type: "credit", customerId: c.id, amount: 200, items: item(2) });
    await addTransaction({ type: "purchase", supplierId: s.id, amount: 800, items: item(10) });
    await adjustStock(p.id, -1.5, "Damaged");
    expect(await getProductStock(p.id)).toBe(23.5);
  });

  it("returns stock when an entry is deleted and takes it again on restore", async () => {
    const p = await product("Oil", 10);
    const sale = await addTransaction({
      type: "sale",
      amount: 900,
      items: [{ productId: p.id, name: "Oil", qty: 4, unitPrice: 225, costPrice: 200 }],
    });
    expect(await getProductStock(p.id)).toBe(6);
    await deleteTransaction(sale.id);
    expect(await getProductStock(p.id)).toBe(10);
    const [entry] = await listTrash();
    await restoreFromTrash(entry.id);
    expect(await getProductStock(p.id)).toBe(6);
  });

  it("allows negative (oversold) stock instead of silently clamping", async () => {
    const p = await product("Eggs", 1);
    await addTransaction({
      type: "sale",
      amount: 60,
      items: [{ productId: p.id, name: "Eggs", qty: 3, unitPrice: 20, costPrice: 15 }],
    });
    expect(await getProductStock(p.id)).toBe(-2);
  });

  it("sets an exact counted stock via an adjustment, ignoring stock in updateProduct", async () => {
    const p = await product("Tea", 10);
    await updateProduct(p.id, { stock: 999, price: 170 });
    expect(await getProductStock(p.id)).toBe(10);
    await setProductStock(p.id, 7);
    expect(await getProductStock(p.id)).toBe(7);
    expect(await db.stockAdjustments.count()).toBe(1);
  });

  it("rejects duplicate barcodes", async () => {
    await addProduct({ name: "A", category: "", sku: "123", price: 1, costPrice: 0, stock: 0, unit: "pcs", minStock: 0, isActive: true });
    await expect(
      addProduct({ name: "B", category: "", sku: "123", price: 1, costPrice: 0, stock: 0, unit: "pcs", minStock: 0, isActive: true }),
    ).rejects.toThrow(ValidationError);
  });

  it("migrates v7 stock into opening stock (schema v8)", async () => {
    db.close();
    await db.delete();
    const old = new Dexie("ShopManagementDB");
    old.version(7).stores({
      customers: "id, name, phone, isActive, createdAt, cnic",
      suppliers: "id, name, phone, isActive, createdAt",
      transactions: "id, customerId, supplierId, partyType, type, date, createdAt, productId",
      settings: "id",
      products: "id, name, category, sku, isActive",
      expenses: "id, date, category, createdAt",
      kists: "id, customerId, status, createdAt",
      kistInstallments: "id, kistPlanId, customerId, dueDate, isPaid",
      cheques: "id, type, partyId, status, chequeDate, createdAt",
      syncQueue: "id, table, timestamp",
      trash: "id, kind, deletedAt",
      meta: "key",
      snapshots: "id, createdAt",
    });
    await old.table("products").put({ id: "p1", name: "Old", stock: 12, price: 1, costPrice: 0, minStock: 0, isActive: true, unit: "pcs", category: "", sku: "", createdAt: "", updatedAt: "" });
    // A legacy entry without items must NOT be double-counted.
    await old.table("transactions").put({ id: "t1", type: "sale", customerId: "", amount: 5, description: "", date: new Date().toISOString(), createdAt: "" });
    old.close();
    await db.open();
    expect((await db.products.get("p1"))?.openingStock).toBe(12);
    expect(await getProductStock("p1")).toBe(12);
  });
});

describe("recycle bin", () => {
  it("restores a deleted customer with their whole ledger", async () => {
    const c = await customer("Bilal");
    await addTransaction({ type: "credit", customerId: c.id, amount: 700 });
    await addTransaction({ type: "payment", customerId: c.id, amount: 200 });
    await deleteCustomer(c.id);
    expect(await db.customers.get(c.id)).toBeUndefined();
    expect(await db.transactions.count()).toBe(0);
    const trash = await listTrash();
    expect(trash).toHaveLength(1);
    expect(trash[0].records).toHaveLength(3);
    await restoreFromTrash(trash[0].id);
    expect((await db.customers.get(c.id))?.name).toBe("Bilal");
    expect(await getCustomerBalance(c.id)).toBe(500);
    expect(await listTrash()).toHaveLength(0);
  });
});

describe("kist (installments)", () => {
  it("splits totals exactly with no zero or negative installment", () => {
    for (const [total, count] of [
      [10000, 3],
      [5, 4],
      [10, 3],
      [1000, 7],
      [999.99, 6],
      [8, 8],
    ] as const) {
      const parts = splitInstallments(total, count);
      expect(parts).toHaveLength(count);
      expect(parts.every((p) => p > 0)).toBe(true);
      expect(Math.round(parts.reduce((a, b) => a + b, 0) * 100)).toBe(Math.round(total * 100));
    }
    expect(splitInstallments(10000, 3)).toEqual([3333, 3333, 3334]);
    expect(() => splitInstallments(0.05, 8)).toThrow(ValidationError);
  });

  it("schedules monthly dues without skipping short months", () => {
    const dues = kistDueDates(new Date(2025, 0, 31, 12).toISOString(), "monthly", 3);
    expect(dues.map((d) => toLocalDateInput(d))).toEqual(["2025-01-31", "2025-02-28", "2025-03-31"]);
  });

  it("records payments and reopens an installment if its payment is deleted", async () => {
    const c = await customer();
    const plan = await addKistPlan({
      customerId: c.id,
      totalAmount: 3000,
      totalInstallments: 3,
      frequency: "monthly",
      startDate: new Date().toISOString(),
      description: "Fridge",
      addAsCredit: true,
    });
    expect(await getCustomerBalance(c.id)).toBe(3000);
    const insts = await db.kistInstallments.where("kistPlanId").equals(plan.id).sortBy("installmentNumber");
    await markInstallmentPaid(insts[0].id);
    await markInstallmentPaid(insts[0].id); // double tap must not double-pay
    expect(await getCustomerBalance(c.id)).toBe(2000);
    expect((await db.kists.get(plan.id))?.paidInstallments).toBe(1);

    const paid = await db.kistInstallments.get(insts[0].id);
    await deleteTransaction(paid!.transactionId!);
    expect((await db.kistInstallments.get(insts[0].id))?.isPaid).toBe(false);
    expect((await db.kists.get(plan.id))?.paidInstallments).toBe(0);
    expect(await getCustomerBalance(c.id)).toBe(3000);

    const [entry] = await listTrash();
    await restoreFromTrash(entry.id);
    expect((await db.kistInstallments.get(insts[0].id))?.isPaid).toBe(true);
    expect((await db.kists.get(plan.id))?.paidInstallments).toBe(1);
  });
});

describe("cheques", () => {
  it("posts the payment once when cleared and blocks invalid transitions", async () => {
    const c = await customer();
    await addTransaction({ type: "credit", customerId: c.id, amount: 5000 });
    const ch = await addCheque({
      type: "received",
      partyName: c.name,
      partyId: c.id,
      partyType: "customer",
      amount: 2000,
      chequeNo: "001",
      bankName: "HBL",
      chequeDate: new Date().toISOString(),
      status: "pending",
      notes: "",
    });
    await clearCheque(ch.id);
    await clearCheque(ch.id);
    expect(await getCustomerBalance(c.id)).toBe(3000);
    await expect(updateChequeStatus(ch.id, "bounced")).rejects.toThrow(ValidationError);

    const ch2 = await addCheque({ ...ch, chequeNo: "002", partyId: undefined, partyType: "other" });
    await updateChequeStatus(ch2.id, "bounced");
    await expect(clearCheque(ch2.id)).rejects.toThrow(ValidationError);
  });
});

describe("cloud outbox", () => {
  it("queues nothing until the device is linked, then one row per record", async () => {
    await customer("Unlinked");
    expect(await db.syncQueue.count()).toBe(0);
    await db.meta.put({ key: "linkedUid", value: "uid-1" });
    const c = await customer("Linked");
    await addTransaction({ type: "credit", customerId: c.id, amount: 10 });
    await addTransaction({ type: "credit", customerId: c.id, amount: 20 });
    expect(await db.syncQueue.count()).toBe(3);
    await deleteCustomer(c.id);
    const ops = (await db.syncQueue.toArray()).map((q) => q.op);
    expect(ops.every((o) => o === "delete")).toBe(true);
  });

  it("rolls back everything when part of an operation fails", async () => {
    await db.meta.put({ key: "linkedUid", value: "uid-1" });
    await expect(
      addTransaction({ type: "credit", customerId: "nope", amount: 10 }),
    ).rejects.toThrow();
    expect(await db.transactions.count()).toBe(0);
    expect(await db.syncQueue.count()).toBe(0);
  });
});

describe("backup export / import", () => {
  it("round-trips all tables and never exports the PIN", async () => {
    await updateSettings({ pinEnabled: true, pinCode: "1234", shopName: "Ali Store" });
    const c = await customer();
    const p = await product();
    await addTransaction({ type: "credit", customerId: c.id, amount: 150, items: [{ productId: p.id, name: p.name, qty: 1, unitPrice: 150, costPrice: 120 }] });
    await adjustStock(p.id, 5);
    const json = await exportData();
    expect(json).not.toContain('"1234"');
    const preview = parseBackup(json);
    expect(preview.counts.customers).toBe(1);
    expect(preview.counts.stockAdjustments).toBe(1);

    await wipeAllData();
    expect(await db.customers.count()).toBe(0);
    expect((await listSnapshots()).length).toBe(1);

    const res = await applyImport(preview, "merge");
    expect(res.added).toBe(preview.total);
    expect(await getCustomerBalance(c.id)).toBe(150);
    expect(await getProductStock(p.id)).toBe(14);
    expect((await initSettings()).pinCode).toBe("1234"); // device PIN kept
  });

  it("merge never deletes; replace mirrors the backup", async () => {
    const a = await customer("A");
    const json = await exportData();
    const b = await customer("B");
    await applyImport(parseBackup(json), "merge");
    expect(await db.customers.get(b.id)).toBeDefined();
    const res = await applyImport(parseBackup(json), "replace");
    expect(res.removed).toBe(1);
    expect(await db.customers.get(b.id)).toBeUndefined();
    expect(await db.customers.get(a.id)).toBeDefined();
  });

  it("rejects files that are not backups and skips broken records", () => {
    expect(() => parseBackup("not json")).toThrow(ValidationError);
    expect(() => parseBackup("[]")).toThrow(ValidationError);
    expect(() => parseBackup('{"hello":1}')).toThrow(ValidationError);
    const p = parseBackup(JSON.stringify({ customers: [{ id: "1", name: "X" }, { name: "no id" }, 5] }));
    expect(p.counts.customers).toBe(1);
    expect(p.skipped).toBe(2);
  });

  it("imports old v3 backups (stock taken as opening stock)", async () => {
    const legacy = {
      version: 3,
      customers: [{ id: "c1", name: "Old", phone: "", isActive: true, createdAt: "2024-01-01T00:00:00Z" }],
      products: [{ id: "p1", name: "Old product", stock: 9, price: 10, costPrice: 5, minStock: 1, createdAt: "2024-01-01T00:00:00Z" }],
      transactions: [{ id: "t1", customerId: "c1", type: "credit", amount: "300", description: "", date: "2024-01-02T00:00:00Z" }],
    };
    await applyImport(parseBackup(JSON.stringify(legacy)), "merge");
    expect(await getCustomerBalance("c1")).toBe(300);
    expect((await getProductsWithStock())[0].stock).toBe(9);
  });
});

describe("aggregates", () => {
  it("separates receivables from advances and summarises a local day", async () => {
    const a = await customer("A");
    const b = await customer("B");
    await addTransaction({ type: "credit", customerId: a.id, amount: 1000 });
    await addTransaction({ type: "payment", customerId: b.id, amount: 300 }); // advance
    await addTransaction({ type: "sale", amount: 450 });
    const s = await getDashboardStats();
    expect(s.outstandingBalance).toBe(1000);
    expect(s.customerAdvances).toBe(300);
    expect(s.todayCashSales).toBe(450);

    const today = toLocalDateInput(new Date());
    const sum = summarizeDay(today, await db.transactions.toArray(), []);
    expect(sum.creditGiven).toBe(1000);
    expect(sum.paymentsReceived).toBe(300);
    expect(sum.cashSales).toBe(450);
  });

  it("computes profit only from known cost prices", () => {
    const base = { id: "x", customerId: "", description: "", date: "", createdAt: "" };
    expect(
      profitOf({ ...base, type: "sale", amount: 300, items: [{ productId: "p", name: "", qty: 2, unitPrice: 150, costPrice: 100 }] }),
    ).toEqual({ revenue: 300, cost: 200, known: true });
    expect(profitOf({ ...base, type: "sale", amount: 300 }).known).toBe(false);
    // Sales tax collected is not shop income.
    expect(
      profitOf({ ...base, type: "sale", amount: 345, tax: 45, items: [{ productId: "p", name: "", qty: 2, unitPrice: 150, costPrice: 100 }] }),
    ).toEqual({ revenue: 300, cost: 200, known: true });
    // Payments are not revenue.
    expect(profitOf({ ...base, type: "payment", amount: 500 }).revenue).toBe(0);
  });
});

describe("tier order migration (Pro is the top tier)", () => {
  it("swaps old stored modes once so each shop keeps its features", async () => {
    // Old scheme: "pro" was the middle tier, "advanced" the top tier.
    await db.settings.put({ ...(await initSettings()), shopType: "pro", modeScheme: undefined });
    let s = await initSettings();
    expect(s.shopType).toBe("advanced");
    expect(s.modeScheme).toBe(2);
    // Running again must not swap back.
    s = await initSettings();
    expect(s.shopType).toBe("advanced");

    await db.settings.put({ ...s, shopType: "advanced", modeScheme: undefined });
    expect((await initSettings()).shopType).toBe("pro");

    await db.settings.put({ ...s, shopType: "kiryana", modeScheme: undefined });
    expect((await initSettings()).shopType).toBe("simple");
  });

  it("fresh installs and new writes use the current scheme", async () => {
    await db.settings.clear();
    const s = await initSettings();
    expect(s.modeScheme).toBe(2);
    await updateSettings({ shopType: "pro" });
    expect((await initSettings()).shopType).toBe("pro");
  });

  it("translates the mode in old backup files, not in new ones", async () => {
    await updateSettings({ shopName: "My Shop", shopType: "simple" });
    const oldFile = JSON.stringify({ version: 6, settings: [{ id: "default", shopName: "Old", shopType: "advanced" }] });
    await applyImport(parseBackup(oldFile), "replace");
    expect((await initSettings()).shopType).toBe("pro");

    const newFile = JSON.stringify({ version: 7, settings: [{ id: "default", shopName: "New", shopType: "advanced", modeScheme: 2 }] });
    await applyImport(parseBackup(newFile), "replace");
    expect((await initSettings()).shopType).toBe("advanced");
  });
});

describe("forgotten app-lock PIN", () => {
  it("removes the lock only after the waiting period, never the data", async () => {
    const { requestLockReset, cancelLockReset, lockResetRemainingMs, removeAppLock, LOCK_RESET_DELAY_MS } =
      await import("@/lib/db");
    await updateSettings({ pinEnabled: true, pinCode: "1234" });
    await customer("Kept");
    const s = await requestLockReset();
    const t0 = Date.parse(s.lockResetRequestedAt!);
    expect(lockResetRemainingMs(s, t0)).toBe(LOCK_RESET_DELAY_MS);
    expect(lockResetRemainingMs(s, t0 + LOCK_RESET_DELAY_MS - 1)).toBe(1);
    expect(lockResetRemainingMs(s, t0 + LOCK_RESET_DELAY_MS)).toBe(0);
    // Clock moved back: the wait starts again instead of unlocking.
    expect(lockResetRemainingMs(s, t0 - 3_600_000)).toBe(LOCK_RESET_DELAY_MS);
    // A second request does not restart the clock.
    expect((await requestLockReset()).lockResetRequestedAt).toBe(s.lockResetRequestedAt);
    // The owner unlocking cancels it.
    expect(await cancelLockReset()).toBe(true);
    expect(await cancelLockReset()).toBe(false);
    expect(lockResetRemainingMs(await initSettings())).toBeNull();

    const after = await removeAppLock();
    expect(after.pinEnabled).toBe(false);
    expect(after.pinCode).toBe("");
    expect((await db.customers.toArray()).some((c) => c.name === "Kept")).toBe(true);
  });
});
