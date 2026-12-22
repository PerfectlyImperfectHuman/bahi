/**
 * liveStore.ts — one shared, live copy of the big tables for all screens.
 *
 * Before: every screen (and several hooks on one screen) asked IndexedDB for
 * all entries again when it opened, so a shop with tens of thousands of
 * entries waited on each tab. Now each table is read once, kept up to date
 * by Dexie's liveQuery, and shared. When no screen uses a table it stays live
 * for two more minutes (moving between tabs is instant), then is let go.
 */
import { liveQuery, type Subscription } from "dexie";
import { useSyncExternalStore } from "react";
import { db } from "./schema";
import type { Customer, Product, StockAdjustment, Supplier, Transaction } from "@/types";

interface Store<T> {
  value: T | undefined;
  listeners: Set<() => void>;
  sub: Subscription | null;
  linger: ReturnType<typeof setTimeout> | null;
  query: () => Promise<T>;
  subscribe: (fn: () => void) => () => void;
  get: () => T | undefined;
}

const LINGER_MS = 120_000;
const stores = new Map<string, Store<unknown>>();

function storeFor<T>(key: string, query: () => Promise<T>): Store<T> {
  const found = stores.get(key) as Store<T> | undefined;
  if (found) return found;
  const s: Store<T> = {
    value: undefined,
    listeners: new Set(),
    sub: null,
    linger: null,
    query,
    get: () => s.value,
    subscribe: (fn) => {
      s.listeners.add(fn);
      if (s.linger) {
        clearTimeout(s.linger);
        s.linger = null;
      }
      if (!s.sub) {
        s.sub = liveQuery(s.query).subscribe({
          next: (v) => {
            s.value = v;
            s.listeners.forEach((f) => f());
          },
          error: () => {
            // Leave the last good value; the next change re-runs the query.
          },
        });
      }
      return () => {
        s.listeners.delete(fn);
        if (!s.listeners.size && !s.linger)
          s.linger = setTimeout(() => {
            s.linger = null;
            if (s.listeners.size) return;
            s.sub?.unsubscribe();
            s.sub = null;
            s.value = undefined; // never show an old copy later
          }, LINGER_MS);
      };
    },
  };
  stores.set(key, s as Store<unknown>);
  return s;
}

function useStore<T>(key: string, query: () => Promise<T>): T | undefined {
  const s = storeFor(key, query);
  return useSyncExternalStore(s.subscribe, s.get, s.get);
}

export const useAllTransactions = (): Transaction[] | undefined => useStore("transactions", () => db.transactions.toArray());
export const useAllCustomers = (): Customer[] | undefined => useStore("customers", () => db.customers.toArray());
export const useAllSuppliers = (): Supplier[] | undefined => useStore("suppliers", () => db.suppliers.toArray());
export const useAllProducts = (): Product[] | undefined => useStore("products", () => db.products.toArray());
export const useAllAdjustments = (): StockAdjustment[] | undefined => useStore("stockAdjustments", () => db.stockAdjustments.toArray());

/**
 * Remember the last result of an expensive calculation: the same inputs
 * (same arrays, compared by identity) give the same answer without redoing
 * it, so a screen that opens again shows its numbers at once.
 */
export function memoLast<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  let lastArgs: A | null = null;
  let last: R;
  return (...args: A) => {
    if (lastArgs && lastArgs.length === args.length && lastArgs.every((a, i) => a === args[i])) return last;
    last = fn(...args);
    lastArgs = args;
    return last;
  };
}
