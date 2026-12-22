/**
 * parties.ts — customers and suppliers.
 */
import { requirePerm } from "./actor";
import type { Customer, Supplier } from "@/types";
import { roundMoney } from "@/lib/utils";
import { db } from "./schema";
import {
  writeTx,
  putRecord,
  deleteRecord,
  asRec,
  nowIso,
  nonNegative,
  requireName,
  ValidationError,
  addTrash,
} from "./core";
import { customerBalanceOf, supplierBalanceOf } from "./ledger";
import { buildTransaction } from "./transactions";

// ── Customers ────────────────────────────────────────────────────────────────

/**
 * Add a customer. `openingDue` (old dues from before Bahi) is written in the
 * same transaction, so a failure never leaves a customer without their dues
 * (and a retry never adds the customer twice).
 */
export async function addCustomer(
  c: Omit<Customer, "id" | "createdAt" | "updatedAt">,
  openingDue?: { amount: number; description: string; date?: string },
): Promise<Customer> {
  const now = nowIso();
  const n: Customer = {
    name: requireName(c.name),
    phone: (c.phone ?? "").trim(),
    address: (c.address ?? "").trim(),
    notes: (c.notes ?? "").trim(),
    cnic: (c.cnic ?? "").trim(),
    email: (c.email ?? "").trim(),
    isActive: c.isActive !== false,
    creditLimit: nonNegative(c.creditLimit),
    priceList: c.priceList === "wholesale" ? "wholesale" : undefined,
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
  };
  const due = openingDue && openingDue.amount > 0
    ? buildTransaction({
        type: "credit",
        customerId: n.id,
        amount: openingDue.amount,
        description: openingDue.description,
        opening: true,
        // Old dues from the paper register keep their real age (never in the future).
        ...(openingDue.date && openingDue.date < now ? { date: openingDue.date } : {}),
      })
    : null;
  await writeTx(["customers", "transactions"], async () => {
    await putRecord("customers", asRec(n));
    if (due) await putRecord("transactions", asRec(due));
  });
  return n;
}

export async function updateCustomer(id: string, updates: Partial<Customer>): Promise<void> {
  await writeTx(["customers"], async () => {
    const existing = await db.customers.get(id);
    if (!existing) throw new ValidationError("Customer not found", "err_not_found");
    const updated: Customer = {
      ...existing,
      ...updates,
      id,
      createdAt: existing.createdAt,
      updatedAt: nowIso(),
    };
    updated.name = requireName(updated.name);
    updated.creditLimit = nonNegative(updated.creditLimit);
    if (updated.priceList !== "wholesale") delete updated.priceList;
    await putRecord("customers", asRec(updated));
  });
}

/**
 * Remove a customer (to the Recycle Bin, with their kist plans).
 *
 * Their past entries are KEPT: sales and udhar lines moved real stock and are
 * part of the shop's history, so deleting a person must not change stock,
 * daily closes or reports. Balances of removed customers are left out of the
 * receivable totals (see customerBalanceMap). Restoring the customer brings
 * everything back together.
 */
export async function deleteCustomer(id: string): Promise<void> {
  requirePerm("delete");
  await writeTx(["customers", "kists", "kistInstallments", "trash"], async () => {
    const customer = await db.customers.get(id);
    if (!customer) return;
    const [kists, insts] = await Promise.all([
      db.kists.where("customerId").equals(id).toArray(),
      db.kistInstallments.where("customerId").equals(id).toArray(),
    ]);
    await addTrash("customer", customer.name, [
      { table: "customers", data: asRec(customer) },
      ...kists.map((k) => ({ table: "kists", data: asRec(k) })),
      ...insts.map((i) => ({ table: "kistInstallments", data: asRec(i) })),
    ]);
    for (const k of kists) await deleteRecord("kists", k.id);
    for (const i of insts) await deleteRecord("kistInstallments", i.id);
    await deleteRecord("customers", id);
  });
}

export async function getCustomers(activeOnly = false): Promise<Customer[]> {
  const all = await db.customers.toArray();
  return activeOnly ? all.filter((c) => c.isActive) : all;
}

export async function getCustomer(id: string): Promise<Customer | undefined> {
  return db.customers.get(id);
}

export async function getCustomerBalance(customerId: string): Promise<number> {
  const txns = await db.transactions.where("customerId").equals(customerId).toArray();
  return customerBalanceOf(txns);
}


// ── Suppliers ────────────────────────────────────────────────────────────────

export async function addSupplier(
  s: Omit<Supplier, "id" | "createdAt" | "updatedAt">,
  /** When the opening balance started (the khata with them began): ages it right. */
  since?: string,
): Promise<Supplier> {
  const now = nowIso();
  const n: Supplier = {
    name: requireName(s.name),
    phone: (s.phone ?? "").trim(),
    address: (s.address ?? "").trim(),
    notes: (s.notes ?? "").trim(),
    isActive: s.isActive !== false,
    openingBalance: roundMoney(Number(s.openingBalance) || 0),
    id: crypto.randomUUID(),
    createdAt: since && since < now ? since : now,
    updatedAt: now,
  };
  await writeTx(["suppliers"], () => putRecord("suppliers", asRec(n)));
  return n;
}

export async function updateSupplier(id: string, updates: Partial<Supplier>): Promise<void> {
  await writeTx(["suppliers"], async () => {
    const existing = await db.suppliers.get(id);
    if (!existing) throw new ValidationError("Supplier not found", "err_not_found");
    const updated: Supplier = {
      ...existing,
      ...updates,
      id,
      createdAt: existing.createdAt,
      updatedAt: nowIso(),
    };
    updated.name = requireName(updated.name);
    updated.openingBalance = roundMoney(Number(updated.openingBalance) || 0);
    await putRecord("suppliers", asRec(updated));
  });
}

/** Remove a supplier (to the Recycle Bin). Past purchases/payments are kept — see deleteCustomer. */
export async function deleteSupplier(id: string): Promise<void> {
  requirePerm("delete");
  await writeTx(["suppliers", "trash"], async () => {
    const supplier = await db.suppliers.get(id);
    if (!supplier) return;
    await addTrash("supplier", supplier.name, [{ table: "suppliers", data: asRec(supplier) }]);
    await deleteRecord("suppliers", id);
  });
}

export async function getSuppliers(activeOnly = false): Promise<Supplier[]> {
  const all = await db.suppliers.toArray();
  return activeOnly ? all.filter((s) => s.isActive) : all;
}

export async function getSupplier(id: string): Promise<Supplier | undefined> {
  return db.suppliers.get(id);
}

export async function getSupplierBalance(supplierId: string): Promise<number> {
  const [supplier, txns] = await Promise.all([
    db.suppliers.get(supplierId),
    db.transactions.where("supplierId").equals(supplierId).toArray(),
  ]);
  return supplierBalanceOf(supplier?.openingBalance || 0, txns);
}

