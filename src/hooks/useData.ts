/**
 * useData.ts — live (auto-updating) read hooks shared by pages.
 *
 * Pages should read derived values (stock, balances) through these hooks so
 * every screen shows the same numbers, computed by the same functions.
 */
import { getBranch, subscribeBranch } from "@/data/branchState";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  db,
  withComputedStock,
  customerBalanceMap,
  supplierBalanceOf,
  khataStats,
  deltaOf,
  type Kind,
} from "@/lib/db";
import { toLocalDateInput } from "@/lib/utils";
import type { Customer, Product, StockAdjustment, Supplier, Transaction } from "@/types";
import { memoLast, useAllAdjustments, useAllCustomers, useAllProducts, useAllSuppliers, useAllTransactions } from "@/data/liveStore";
import { getSyncStatus, subscribeSyncStatus, type SyncStatus } from "@/lib/syncStatus";

const stockMemo = new Map<string, (p: Product[], t: Transaction[], a: StockAdjustment[], b: string | null) => Product[]>();
function stockFor(products: Product[], txns: Transaction[], adj: StockAdjustment[], branch: string | null): Product[] {
  const key = branch ?? "*";
  let f = stockMemo.get(key);
  if (!f) stockMemo.set(key, (f = memoLast(withComputedStock)));
  return f(products, txns, adj, branch);
}

/** Products with computed current stock. `undefined` while loading. */
export function useProducts(at?: string | null): Product[] | undefined {
  // With Pro branches, the stock at this phone's branch (or at `at`; null = whole shop).
  const mine = useSyncExternalStore(subscribeBranch, getBranch, getBranch);
  const branch = at === undefined ? mine : at;
  const products = useAllProducts();
  const txns = useAllTransactions();
  const adjustments = useAllAdjustments();
  return useMemo(
    () => (products && txns && adjustments ? stockFor(products, txns, adjustments, branch) : undefined),
    [products, txns, adjustments, branch],
  );
}

export interface KhataExtras {
  /** Oldest unpaid udhar (payments count against the oldest first); null when nothing is owed. */
  owedSince: string | null;
  lastPayment: string | null;
  lastPaymentAmount: number;
  /** Added to / taken off the khata today. */
  todayPlus: number;
  todayMinus: number;
  /** What is still unpaid, entry by entry (oldest first). */
  lots: { date: string; amount: number }[];
}

function extrasOf(kind: Kind, list: Transaction[], opening: number, openingDate: string, today: string): KhataExtras {
  const st = khataStats(kind, list, opening, openingDate, today);
  let todayPlus = 0;
  let todayMinus = 0;
  for (const t of list) {
    if (toLocalDateInput(t.date) !== today || t.opening) continue;
    const d = deltaOf(kind, t);
    if (d > 0) todayPlus += d;
    else todayMinus -= d;
  }
  return { owedSince: st.owedSince, lastPayment: st.lastPayment, lastPaymentAmount: st.lastPaymentAmount, todayPlus, todayMinus, lots: st.lots };
}

function groupBy(txns: Transaction[], key: "customerId" | "supplierId"): Map<string, Transaction[]> {
  const out = new Map<string, Transaction[]>();
  for (const t of txns) {
    const id = t[key];
    if (!id) continue;
    const list = out.get(id);
    if (list) list.push(t);
    else out.set(id, [t]);
  }
  return out;
}

export interface CustomerWithBalance extends Customer, KhataExtras {
  balance: number;
  lastActivity: string | null;
}

const customersMemo = memoLast((customers: Customer[], txns: Transaction[], today: string): CustomerWithBalance[] => {
    const balances = customerBalanceMap(txns);
    const byC = groupBy(txns, "customerId");
    return customers.map((c) => {
      const list = byC.get(c.id) ?? [];
      let last: string | null = null;
      for (const t of list) if (!last || t.date > last) last = t.date;
      return {
        ...c,
        ...extrasOf("c", list, 0, c.createdAt, today),
        balance: balances.get(c.id) ?? 0,
        lastActivity: last,
      };
    });
});

/** Customers with their udhar balance. `undefined` while loading. */
export function useCustomersWithBalance(): CustomerWithBalance[] | undefined {
  const customers = useAllCustomers();
  const txns = useAllTransactions();
  const today = toLocalDateInput();
  return useMemo(() => (customers && txns ? customersMemo(customers, txns, today) : undefined), [customers, txns, today]);
}

export interface SupplierWithBalance extends Supplier, KhataExtras {
  balance: number;
  lastActivity: string | null;
}

const suppliersMemo = memoLast((suppliers: Supplier[], all: Transaction[], today: string): SupplierWithBalance[] => {
    const txns = all.filter((t) => t.partyType === "supplier");
    const bySupplier = groupBy(txns, "supplierId");
    return suppliers.map((s) => {
      const list = bySupplier.get(s.id) ?? [];
      let last: string | null = null;
      for (const t of list) if (!last || t.date > last) last = t.date;
      return {
        ...s,
        ...extrasOf("s", list, s.openingBalance || 0, s.createdAt, today),
        balance: supplierBalanceOf(s.openingBalance || 0, list),
        lastActivity: last,
      };
    });
});

export function useSuppliersWithBalance(): SupplierWithBalance[] | undefined {
  const suppliers = useAllSuppliers();
  const txns = useAllTransactions();
  const today = toLocalDateInput();
  return useMemo(() => (suppliers && txns ? suppliersMemo(suppliers, txns, today) : undefined), [suppliers, txns, today]);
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
