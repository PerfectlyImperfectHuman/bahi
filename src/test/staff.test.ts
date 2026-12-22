import { afterEach, describe, expect, it } from "vitest";
import {
  db,
  addCustomer,
  addTransaction,
  addProduct,
  addExpense,
  deleteTransaction,
  updateTransaction,
  addStaff,
  updateStaff,
  deleteStaff,
  staffByPin,
  setActor,
  OWNER,
  can,
  updateSettings,
} from "@/lib/db";
import { sanitizeRecord } from "@/data/sanitize";

afterEach(() => setActor(OWNER));

describe("staff accounts", () => {
  it("stores only a salted hash and finds the person by PIN", async () => {
    const m = await addStaff({ name: "Asif", role: "cashier", pin: "1234" });
    const row = await db.staff.get(m.id);
    expect(JSON.stringify(row)).not.toContain("1234");
    expect(row!.pinHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.pinSalt).toMatch(/^[0-9a-f]{32}$/);
    expect(await staffByPin("1234")).toEqual({ id: m.id, name: "Asif", role: "cashier" });
    expect(await staffByPin("9999")).toBeNull();
  });

  it("refuses a PIN that is already used, including the owner's", async () => {
    await updateSettings({ pinCode: "4321", pinEnabled: true });
    await expect(addStaff({ name: "A", role: "cashier", pin: "4321" })).rejects.toMatchObject({ key: "err_pin_taken" });
    await addStaff({ name: "B", role: "cashier", pin: "1111" });
    await expect(addStaff({ name: "C", role: "manager", pin: "1111" })).rejects.toMatchObject({ key: "err_pin_taken" });
    await expect(addStaff({ name: "D", role: "manager", pin: "12a4" })).rejects.toMatchObject({ key: "err_pin_4" });
  });

  it("a stopped member cannot sign in; a changed PIN replaces the old one", async () => {
    const m = await addStaff({ name: "Asif", role: "cashier", pin: "1234" });
    await updateStaff(m.id, { pin: "5678" });
    expect(await staffByPin("1234")).toBeNull();
    expect((await staffByPin("5678"))?.id).toBe(m.id);
    await updateStaff(m.id, { isActive: false });
    expect(await staffByPin("5678")).toBeNull();
  });

  it("a cashier can sell and write khata, but not delete, edit, change items or take cash out", async () => {
    const c = await addCustomer({ name: "Ali", phone: "", address: "", notes: "", isActive: true, creditLimit: 0, cnic: "", email: "" });
    const m = await addStaff({ name: "Asif", role: "cashier", pin: "1234" });
    setActor({ id: m.id, name: "Asif", role: "cashier" });

    const t = await addTransaction({ customerId: c.id, type: "credit", amount: 500, description: "" });
    expect(t.by).toBe(m.id);
    await expect(deleteTransaction(t.id)).rejects.toMatchObject({ key: "err_not_allowed" });
    await expect(updateTransaction(t.id, { amount: 100 })).rejects.toMatchObject({ key: "err_not_allowed" });
    await expect(addProduct({ name: "Soap", price: 50, costPrice: 40, stock: 1, unit: "pcs", minStock: 0, category: "", sku: "" } as never)).rejects.toMatchObject({ key: "err_not_allowed" });
    await expect(addExpense({ date: new Date().toISOString(), category: "Other", amount: 10, note: "" })).rejects.toMatchObject({ key: "err_not_allowed" });
    await expect(addStaff({ name: "X", role: "manager", pin: "2222" })).rejects.toMatchObject({ key: "err_not_allowed" });
    expect(await db.transactions.count()).toBe(1);
  });

  it("a manager can delete and see profit but not manage staff", async () => {
    const c = await addCustomer({ name: "Ali", phone: "", address: "", notes: "", isActive: true, creditLimit: 0, cnic: "", email: "" });
    const t = await addTransaction({ customerId: c.id, type: "credit", amount: 500, description: "" });
    const s = await addStaff({ name: "Asif", role: "cashier", pin: "1234" });
    setActor({ id: "m1", name: "Bilal", role: "manager" });
    expect(can("profit")).toBe(true);
    expect(can("settings")).toBe(false);
    await deleteTransaction(t.id);
    await expect(deleteStaff(s.id)).rejects.toMatchObject({ key: "err_not_allowed" });
    setActor(OWNER);
    await deleteStaff(s.id);
    expect(await db.staff.count()).toBe(0);
    expect(await db.trash.count()).toBe(2);
  });

  it("synced staff records are cleaned; an unknown role becomes cashier", () => {
    const r = sanitizeRecord("staff", { id: "s1", name: "Asif", role: "admin", pinHash: "zz", pinSalt: "a".repeat(32), createdAt: "2026-01-01T00:00:00.000Z" });
    expect(r?.role).toBe("cashier");
    expect(r?.pinHash).toBeUndefined();
  });
});
