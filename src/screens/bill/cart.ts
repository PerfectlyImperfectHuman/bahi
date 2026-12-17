/**
 * Bill (POS) state that is not UI: cart lines, totals, the saved draft,
 * and which items this shop sells most (for the quick-pick grid).
 */
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { roundMoney, sumMoney } from "@/lib/utils";
import type { Product, TxnItem } from "@/types";

export interface CartLine {
  key: string;
  /** Real product id, or "custom:…" for a one-time line (no stock). */
  productId: string;
  name: string;
  unit: string;
  qty: number;
  unitPrice: number;
  costPrice: number;
}

export const isCustom = (l: CartLine) => l.productId.startsWith("custom:");

export function lineFromProduct(p: Product, qty = 1): CartLine {
  return {
    key: p.id,
    productId: p.id,
    name: p.name,
    unit: p.unit || "pcs",
    qty,
    unitPrice: p.price,
    costPrice: p.costPrice || 0,
  };
}

export function customLine(name: string, amount: number): CartLine {
  const id = "custom:" + crypto.randomUUID();
  return { key: id, productId: id, name: name.trim() || "Item", unit: "", qty: 1, unitPrice: roundMoney(amount), costPrice: 0 };
}

export const roundQty = (n: number) => Math.round(n * 1000) / 1000;

/** Add to a line that is already in the cart, or append a new one. */
export function addLine(cart: CartLine[], line: CartLine): CartLine[] {
  const i = cart.findIndex((l) => l.key === line.key);
  if (i < 0) return [...cart, line];
  const next = [...cart];
  next[i] = { ...next[i], qty: roundQty(next[i].qty + line.qty) };
  return next;
}

export interface Totals {
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  count: number;
}

export function totals(cart: CartLine[], discountRaw: number, taxRatePct: number): Totals {
  const subtotal = sumMoney(cart.map((l) => roundMoney(l.qty * l.unitPrice)));
  const discount = roundMoney(Math.min(Math.max(0, discountRaw || 0), subtotal));
  const base = roundMoney(subtotal - discount);
  const rate = Math.min(100, Math.max(0, taxRatePct || 0));
  const tax = rate > 0 ? roundMoney(base * (rate / 100)) : 0;
  return { subtotal, discount, tax, total: roundMoney(base + tax), count: cart.length };
}

export function toTxnItems(cart: CartLine[]): TxnItem[] {
  return cart.map((l) => ({
    productId: l.productId,
    name: l.name,
    qty: l.qty,
    unitPrice: l.unitPrice,
    costPrice: l.costPrice,
    unit: l.unit || undefined,
  }));
}

/** Notes a cashier is likely to be handed for this total (exact, next 100, 500, 1000, 5000). */
export function cashSuggestions(total: number): number[] {
  if (total <= 0) return [];
  const out = new Set<number>([Math.ceil(total)]);
  for (const step of [100, 500, 1000, 5000]) {
    const up = Math.ceil(total / step) * step;
    if (up > total) out.add(up);
  }
  return [...out].sort((a, b) => a - b).slice(0, 4);
}

// ── draft (a bill in progress survives closing the app) ─────────────────────

const DRAFT = "bahi:billDraft";
export interface Draft {
  cart: CartLine[];
  customerId: string;
  discount: string;
}
export function loadDraft(): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT) ?? "null") as Draft | null;
    if (!d || !Array.isArray(d.cart)) return null;
    const cart = d.cart.filter(
      (l) => l && typeof l.key === "string" && typeof l.name === "string" && Number(l.qty) > 0 && Number.isFinite(Number(l.unitPrice)),
    );
    return { cart, customerId: typeof d.customerId === "string" ? d.customerId : "", discount: typeof d.discount === "string" ? d.discount : "" };
  } catch {
    return null;
  }
}
export function saveDraft(d: Draft) {
  try {
    if (!d.cart.length && !d.customerId) localStorage.removeItem(DRAFT);
    else localStorage.setItem(DRAFT, JSON.stringify(d));
  } catch {
    /* storage full — the bill just isn't kept */
  }
}
export function clearDraft() {
  localStorage.removeItem(DRAFT);
}

// ── what sells ───────────────────────────────────────────────────────────────

/** Product ids ranked by how often they were billed in the last 60 days. */
export function useTopSellers(limit = 12): string[] | undefined {
  return useLiveQuery(async () => {
    const since = new Date(Date.now() - 60 * 864e5).toISOString();
    const txns = await db.transactions.where("date").above(since).toArray();
    const score = new Map<string, number>();
    for (const t of txns) {
      if ((t.type !== "sale" && t.type !== "credit") || !t.items) continue;
      for (const it of t.items) {
        if (it.productId.startsWith("custom:")) continue;
        score.set(it.productId, (score.get(it.productId) ?? 0) + 1);
      }
    }
    return [...score.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id]) => id);
  }, [limit]);
}
