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
  deleteSupplier,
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
    // History is kept (stock, daily close and reports must not change)...
    expect(await db.transactions.count()).toBe(2);
    // ...but a removed customer's balance is not counted as receivable.
    expect((await getDashboardStats()).outstandingBalance).toBe(0);
    const trash = await listTrash();
    expect(trash).toHaveLength(1);
    expect(trash[0].records).toHaveLength(1);
    await restoreFromTrash(trash[0].id);
    expect((await db.customers.get(c.id))?.name).toBe("Bilal");
    expect(await getCustomerBalance(c.id)).toBe(500);
    expect((await getDashboardStats()).outstandingBalance).toBe(500);
    expect(await listTrash()).toHaveLength(0);
  });

  it("deleting a customer or supplier never changes stock", async () => {
    const p = await product("Rice", 10);
    const c = await customer("Buyer");
    const s = await addSupplier({ name: "Wholesaler", phone: "", address: "", notes: "", isActive: true, openingBalance: 0 });
    await addTransaction({ type: "credit", customerId: c.id, amount: 450,
      items: [{ productId: p.id, name: "Rice", qty: 3, unitPrice: 150, costPrice: 120 }] });
    await addTransaction({ type: "purchase", supplierId: s.id, amount: 600,
      items: [{ productId: p.id, name: "Rice", qty: 5, unitPrice: 120, costPrice: 120 }] });
    expect(await getProductStock(p.id)).toBe(12);
    await deleteCustomer(c.id);
    await deleteSupplier(s.id);
    expect(await getProductStock(p.id)).toBe(12);
  });

  it("restore does not overwrite a newer payment of the same installment", async () => {
    const c = await customer("Kist");
    const plan = await addKistPlan({ customerId: c.id, totalAmount: 1000, totalInstallments: 2,
      frequency: "monthly", startDate: toLocalDateInput(new Date()), description: "Fan", addAsCredit: true });
    const inst = (await db.kistInstallments.where("kistPlanId").equals(plan.id).sortBy("installmentNumber"))[0];
    await markInstallmentPaid(inst.id);
    const p1 = (await db.kistInstallments.get(inst.id))!.transactionId!;
    await deleteTransaction(p1);
    await markInstallmentPaid(inst.id);
    const p2 = (await db.kistInstallments.get(inst.id))!.transactionId!;
    const entry = (await listTrash()).find((e) => e.records.some((r) => r.data.id === p1))!;
    await restoreFromTrash(entry.id);
    // The installment still points to the later payment.
    expect((await db.kistInstallments.get(inst.id))!.transactionId).toBe(p2);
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

  it("never clears without posting, and undoing the payment reopens the cheque", async () => {
    const c = await customer("Cheque Party");
    await addTransaction({ type: "credit", customerId: c.id, amount: 5000 });
    const base = { type: "received" as const, partyName: c.name, partyId: c.id, partyType: "customer" as const,
      amount: 5000, chequeNo: "9", bankName: "MCB", chequeDate: new Date().toISOString(), status: "pending" as const, notes: "" };
    const ch = await addCheque(base);
    await deleteCustomer(c.id);
    await expect(clearCheque(ch.id)).rejects.toThrow(ValidationError);
    expect((await db.cheques.get(ch.id))!.status).toBe("pending");
    await restoreFromTrash((await listTrash())[0].id);

    const txnId = await clearCheque(ch.id);
    expect(txnId).toBeTruthy();
    const posted = (await db.transactions.get(txnId!))!;
    expect(posted.method).toBe("cheque"); // not drawer cash
    expect(await getCustomerBalance(c.id)).toBe(0);

    await deleteTransaction(txnId!);
    expect((await db.cheques.get(ch.id))!.status).toBe("deposited");
    expect(await getCustomerBalance(c.id)).toBe(5000);
    await clearCheque(ch.id); // can be cleared again
    expect(await getCustomerBalance(c.id)).toBe(0);
  });
});

describe("dashboard dates", () => {
  it("does not count future-dated entries as today", async () => {
    const c = await customer("Future");
    const next = new Date();
    next.setDate(next.getDate() + 20);
    await addTransaction({ type: "credit", customerId: c.id, amount: 900, date: next.toISOString() });
    await addTransaction({ type: "credit", customerId: c.id, amount: 100 });
    const st = await getDashboardStats();
    expect(st.todayCredit).toBe(100);
    expect(st.weekCredit).toBe(100);
  });

  it("dates the kist udhar today, not on the first due date", async () => {
    const c = await customer("Kist Today");
    const due = new Date();
    due.setMonth(due.getMonth() + 1);
    await addKistPlan({ customerId: c.id, totalAmount: 3000, totalInstallments: 3, frequency: "monthly",
      startDate: toLocalDateInput(due), description: "TV", addAsCredit: true });
    const credit = (await db.transactions.where("customerId").equals(c.id).toArray())[0];
    expect(toLocalDateInput(new Date(credit.date))).toBe(toLocalDateInput(new Date()));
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
    const queue = await db.syncQueue.toArray();
    expect(queue.find((q) => q.recordId === c.id)?.op).toBe("delete");
    expect(queue.filter((q) => q.table === "transactions").every((q) => q.op === "put")).toBe(true);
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

  it("keeps cheque money out of the cash drawer", async () => {
    const c = await customer("Chq");
    const sup = await addSupplier({ name: "S", phone: "", address: "", notes: "", isActive: true, openingBalance: 0 });
    await addTransaction({ type: "credit", customerId: c.id, amount: 5000 });
    await addTransaction({ type: "payment", customerId: c.id, amount: 500 }); // cash
    const base = { partyName: "x", amount: 2000, bankName: "HBL", chequeDate: new Date().toISOString(), status: "pending" as const, notes: "" };
    const inCheque = await addCheque({ ...base, type: "received", partyId: c.id, partyType: "customer", chequeNo: "1" });
    const outCheque = await addCheque({ ...base, type: "issued", partyId: sup.id, partyType: "supplier", chequeNo: "2", amount: 700 });
    expect(await clearCheque(inCheque.id)).toBeTruthy();
    expect(await clearCheque(outCheque.id)).toBeTruthy();

    const sum = summarizeDay(toLocalDateInput(new Date()), await db.transactions.toArray(), []);
    expect(sum.paymentsReceived).toBe(2500); // both reduce the customer's udhar
    expect(sum.nonCashReceived).toBe(2000); // ...but only 500 went into the drawer
    expect(sum.supplierPayments).toBe(700);
    expect(sum.nonCashPaid).toBe(700); // nothing left the drawer
    expect(await getCustomerBalance(c.id)).toBe(2500);
  });

  it("computes profit only from known cost prices", () => {
    const base = { id: "x", customerId: "", description: "", date: "", createdAt: "" };
    expect(
      profitOf({ ...base, type: "sale", amount: 300, items: [{ productId: "p", name: "", qty: 2, unitPrice: 150, costPrice: 100 }] }),
    ).toEqual({ revenue: 300, cost: 200, known: true, estimated: 0 });
    expect(profitOf({ ...base, type: "sale", amount: 300 }).known).toBe(false);
    // Sales tax collected is not shop income.
    expect(
      profitOf({ ...base, type: "sale", amount: 345, tax: 45, items: [{ productId: "p", name: "", qty: 2, unitPrice: 150, costPrice: 100 }] }),
    ).toEqual({ revenue: 300, cost: 200, known: true, estimated: 0 });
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

describe("import and cloud data are sanitized", () => {
  it("drops unusable rows and repairs bad fields instead of corrupting data", async () => {
    const p = await product("Oil", 10);
    const file = JSON.stringify({
      format: "bahi-backup",
      version: 7,
      customers: [
        { id: "c-ok", name: "Ok", phone: { evil: true }, createdAt: "2026-01-01T00:00:00.000Z" },
        { id: "c-bad", name: { x: 1 } },
      ],
      stockAdjustments: [{ id: "a1", productId: p.id }], // no delta → rejected
      transactions: [
        { id: "t1", type: "sale", amount: 300, date: "2026-01-02T10:00:00.000Z",
          items: [{ productId: p.id, qty: 2, unitPrice: 150, costPrice: 100 }, { productId: p.id }] },
        { id: "t2", type: "hack", amount: 5, date: "2026-01-02T10:00:00.000Z" },
      ],
      settings: [{ shopName: { evil: 1 }, currency: "PKR", pinCode: "0000", pinEnabled: true }],
    });
    const preview = parseBackup(file);
    expect(preview.counts.customers).toBe(1);
    expect(preview.counts.stockAdjustments).toBe(0);
    expect(preview.counts.transactions).toBe(1);
    expect(preview.skipped).toBe(3);
    await updateSettings({ shopName: "My Shop" });
    await applyImport(preview, "merge");
    expect((await db.customers.get("c-ok"))!.phone).toBe("");
    expect(await getProductStock(p.id)).toBe(8); // the item line without qty was dropped, not NaN
    const s = await initSettings();
    expect(s.currency).toBe("PKR");
    expect(typeof s.shopName).toBe("string");
    expect(s.pinCode).not.toBe("0000");
  });

  it("replace mode never wipes a table the file does not contain", async () => {
    const c = await customer("Keeps cheques");
    await addCheque({ type: "received", partyName: c.name, partyId: c.id, partyType: "customer", amount: 100,
      chequeNo: "1", bankName: "", chequeDate: new Date().toISOString(), status: "pending", notes: "" });
    const old = JSON.stringify({ version: 5, customers: [{ id: c.id, name: c.name }] });
    await applyImport(parseBackup(old), "replace");
    expect(await db.cheques.count()).toBe(1);
  });
});
