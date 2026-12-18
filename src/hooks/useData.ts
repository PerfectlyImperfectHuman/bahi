/**
 * useData.ts — live (auto-updating) read hooks shared by pages.
 *
 * Pages should read derived values (stock, balances) through these hooks so
 * every screen shows the same numbers, computed by the same functions.
 */
import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  db,
  withComputedStock,
  customerBalanceMap,
  supplierBalanceOf,
} from "@/lib/db";
import type { Customer, Product, Supplier, Transaction } from "@/types";
import { getSyncStatus, subscribeSyncStatus, type SyncStatus } from "@/lib/syncStatus";

/** Products with computed current stock. `undefined` while loading. */
export function useProducts(): Product[] | undefined {
  return useLiveQuery(async () => {
    const [products, txns, adjustments] = await Promise.all([
      db.products.toArray(),
      db.transactions.toArray(),
      db.stockAdjustments.toArray(),
    ]);
    return withComputedStock(products, txns, adjustments);
  }, []);
}

export interface CustomerWithBalance extends Customer {
  balance: number;
  lastActivity: string | null;
}

/** Customers with their udhar balance. `undefined` while loading. */
export function useCustomersWithBalance(): CustomerWithBalance[] | undefined {
  const customers = useLiveQuery(() => db.customers.toArray(), []);
  const txns = useLiveQuery(() => db.transactions.toArray(), []);
  return useMemo(() => {
    if (!customers || !txns) return undefined;
    const balances = customerBalanceMap(txns);
    const last = new Map<string, string>();
    for (const t of txns) {
      if (!t.customerId) continue;
      const prev = last.get(t.customerId);
      if (!prev || t.date > prev) last.set(t.customerId, t.date);
    }
    return customers.map((c) => ({
      ...c,
      balance: balances.get(c.id) ?? 0,
      lastActivity: last.get(c.id) ?? null,
    }));
  }, [customers, txns]);
}

export interface SupplierWithBalance extends Supplier {
  balance: number;
  lastActivity: string | null;
}

export function useSuppliersWithBalance(): SupplierWithBalance[] | undefined {
  const suppliers = useLiveQuery(() => db.suppliers.toArray(), []);
  const txns = useLiveQuery(() => db.transactions.where("partyType").equals("supplier").toArray(), []);
  return useMemo(() => {
    if (!suppliers || !txns) return undefined;
    const bySupplier = new Map<string, Transaction[]>();
    for (const t of txns) {
      if (!t.supplierId) continue;
      const list = bySupplier.get(t.supplierId) ?? [];
      list.push(t);
      bySupplier.set(t.supplierId, list);
    }
    return suppliers.map((s) => {
      const list = bySupplier.get(s.id) ?? [];
      let last: string | null = null;
      for (const t of list) if (!last || t.date > last) last = t.date;
      return {
        ...s,
        balance: supplierBalanceOf(s.openingBalance || 0, list),
        lastActivity: last,
      };
    });
  }, [suppliers, txns]);
}

export function useSettings() {
  return useLiveQuery(() => db.settings.get("default"), []);
}

/** Cloud sync state + number of changes waiting to upload. */
export function useSyncStatus(): SyncStatus & { pending: number; stuck: number } {
  const [status, setStatus] = useState<SyncStatus>(getSyncStatus());
  useEffect(() => subscribeSyncStatus(setStatus), []);
  const counts = useLiveQuery(async () => {
    // count() reads no record data; only a non-empty queue is scanned for stuck rows.
    const pending = await db.syncQueue.count();
    const stuck = pending ? await db.syncQueue.filter((i) => (i.retries ?? 0) >= 5).count() : 0;
    return { pending, stuck };
  }, []);
  return { ...status, pending: counts?.pending ?? 0, stuck: counts?.stuck ?? 0 };
}

/** Tracks navigator.onLine. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}
