/**
 * reorder.ts — Pro: what to order again, from whom, and how much.
 *
 * For each counted item (see forecast.ts for the maths):
 *   - demand per day from the last 8 weeks, recent weeks counting more,
 *     out-of-stock days left out, slow movers by Croston/SBA;
 *   - lead time: how many days this supplier took from "ordered" to the
 *     purchase bill before (middle value), else 3 days;
 *   - reorder point = demand × lead time + safety stock (95%);
 *   - on the list when it is out, at or below its low-stock alert, at or
 *     below its reorder point, or runs out within a week;
 *   - suggested order brings stock up to demand × (lead time + days to
 *     cover) + safety stock (at least back up to twice the alert level),
 *     rounded up to whole cartons when the item has packs.
 * Suppliers come from the item ("usual supplier"), else from the last
 * purchase bill that had the item.
 */
import type { Product, StockAdjustment, Transaction } from "@/types";
import { baseQty, stockSign } from "./inventory";
import { estimateDemand, median, safetyStock } from "./forecast";
import { db } from "./schema";
import { writeTx, putRecord, asRec, nowIso } from "./core";
import { addDaysLocal, toLocalDateInput } from "@/lib/utils";

export interface ReorderLine {
  product: Product;
  stock: number;
  /** Expected sales per day. */
  perDay: number;
  /** Days of stock left at that speed (null when it does not sell). */
  daysLeft: number | null;
  /** Suggested order in base units. */
  qty: number;
  /** The same order in the item's biggest pack, when it has packs. */
  packs?: { name: string; n: number; per: number };
  supplierId: string;
  why: "out" | "low" | "running";
  /** Days an order takes to arrive (learnt from this supplier, else the default). */
  leadDays: number;
  /** True when the lead time was learnt from past orders. */
  leadLearnt: boolean;
  /** Extra kept for uneven sales (units). */
  safety: number;
  /** Sells only now and then. */
  slow: boolean;
}

const WINDOW = 56;
const DEFAULT_LEAD = 3;

const tracked = (p: Product) => p.stock > 0 || p.minStock > 0 || (p.openingStock ?? 0) > 0;

export function reorderList(
  products: Product[],
  txns: Transaction[],
  today: string,
  opts: { coverDays?: number; warnDays?: number; adjustments?: StockAdjustment[]; defaultLead?: number } = {},
): ReorderLine[] {
  const cover = opts.coverDays ?? 14;
  const warn = opts.warnDays ?? 7;
  const since = addDaysLocal(today, -(WINDOW - 1));
  const dayIndex = (day: string) => {
    const t = Date.parse(`${day}T12:00:00Z`) - Date.parse(`${since}T12:00:00Z`);
    return Math.round(t / 86_400_000);
  };
  const sold = new Map<string, number[]>();
  const moved = new Map<string, number[]>(); // net stock movement per day
  const row = (m: Map<string, number[]>, id: string) => {
    let r = m.get(id);
    if (!r) m.set(id, (r = new Array<number>(WINDOW).fill(0)));
    return r;
  };
  const lastSupplier = new Map<string, { at: string; id: string }>();
  const purchasesOf = new Map<string, { day: string; supplierId: string }[]>();
  for (const t of txns) {
    if (!t.items?.length) continue;
    const day = toLocalDateInput(t.date);
    if (t.type === "purchase")
      for (const i of t.items) {
        if (t.supplierId) {
          const prev = lastSupplier.get(i.productId);
          if (!prev || t.date > prev.at) lastSupplier.set(i.productId, { at: t.date, id: t.supplierId });
        }
        const list = purchasesOf.get(i.productId) ?? [];
        list.push({ day, supplierId: t.supplierId ?? "" });
        purchasesOf.set(i.productId, list);
      }
    if (day < since || day > today) continue;
    const sign = stockSign(t.type);
    if (!sign) continue;
    const d = dayIndex(day);
    for (const i of t.items) {
      const q = baseQty(i);
      row(moved, i.productId)[d] += sign * q;
      if (t.type === "sale" || t.type === "credit" || t.type === "return") row(sold, i.productId)[d] -= sign * q;
    }
  }
  for (const a of opts.adjustments ?? []) {
    const day = toLocalDateInput(a.date);
    if (day < since || day > today) continue;
    row(moved, a.productId)[dayIndex(day)] += Number(a.delta) || 0;
  }

  // Lead time per supplier: days from "ordered" to the next purchase of that item.
  const leads = new Map<string, number[]>();
  for (const p of products) {
    if (!p.orderedAt) continue;
    const from = toLocalDateInput(p.orderedAt);
    const next = (purchasesOf.get(p.id) ?? []).filter((x) => x.day >= from).sort((a, b) => a.day.localeCompare(b.day))[0];
    if (!next) continue;
    const days = dayIndexBetween(from, next.day);
    if (days < 0 || days > 60) continue;
    const sup = p.supplierId || next.supplierId;
    if (!sup) continue;
    const l = leads.get(sup) ?? [];
    l.push(Math.max(1, days));
    leads.set(sup, l);
  }

  const out: ReorderLine[] = [];
  for (const p of products) {
    if (p.isActive === false || !tracked(p)) continue;
    const s = sold.get(p.id) ?? new Array<number>(WINDOW).fill(0);
    const m = moved.get(p.id) ?? new Array<number>(WINDOW).fill(0);
    // Stock at the start of each day, rebuilt backwards from today's stock.
    const start = new Array<number | null>(WINDOW).fill(null);
    let end = p.stock;
    for (let i = WINDOW - 1; i >= 0; i--) {
      start[i] = end - m[i];
      end = start[i] as number;
    }
    // Days before the item existed say nothing.
    const born = p.createdAt ? toLocalDateInput(p.createdAt) : "";
    const first = born && born > since ? Math.min(WINDOW, dayIndex(born)) : 0;
    const demand = estimateDemand(s.slice(first), start.slice(first));
    const rate = demand.rate;
    const supplierId = p.supplierId || lastSupplier.get(p.id)?.id || "";
    const learnt = supplierId ? leads.get(supplierId) : undefined;
    const lead = Math.min(30, Math.max(1, learnt?.length ? Math.round(median(learnt)) : (opts.defaultLead ?? DEFAULT_LEAD)));
    const safety = rate > 0 ? safetyStock(demand.sd, lead) : 0;
    const point = rate * lead + safety;
    const daysLeft = rate > 0 ? Math.max(0, p.stock) / rate : null;
    const why: ReorderLine["why"] | null =
      p.stock <= 0 && (rate > 0 || p.minStock > 0)
        ? "out"
        : p.minStock > 0 && p.stock <= p.minStock
          ? "low"
          : rate > 0 && (p.stock <= point || (daysLeft !== null && daysLeft <= warn))
            ? "running"
            : null;
    if (!why) continue;
    const need = Math.max(Math.ceil(rate * (lead + cover) + safety - p.stock - 1e-9), Math.ceil(p.minStock * 2 - p.stock), 1);
    const big = [...(p.packs ?? [])].sort((a, b) => b.qty - a.qty)[0];
    const line: ReorderLine = {
      product: p,
      stock: p.stock,
      perDay: Math.round(rate * 100) / 100,
      daysLeft: daysLeft === null ? null : Math.floor(daysLeft),
      qty: need,
      supplierId,
      why,
      leadDays: lead,
      leadLearnt: !!learnt?.length,
      safety: Math.round(safety * 10) / 10,
      slow: demand.slow,
    };
    if (big && big.qty > 1) {
      const n = Math.max(1, Math.ceil(need / big.qty));
      line.packs = { name: big.name, n, per: big.qty };
      line.qty = n * big.qty;
    }
    out.push(line);
  }
  const rank = { out: 0, low: 1, running: 2 } as const;
  return out.sort((a, b) => rank[a.why] - rank[b.why] || (a.daysLeft ?? 99) - (b.daysLeft ?? 99) || a.product.name.localeCompare(b.product.name));
}

function dayIndexBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

/** The order as a WhatsApp message to the supplier. */
export function orderMessage(
  lang: "en" | "ur",
  shop: string,
  lines: { name: string; qty: number; unit: string; pack?: { name: string; n: number; per: number } }[],
): string {
  const head = lang === "ur" ? `السلام علیکم، ${shop || "ہماری دکان"} کا آرڈر:` : `Assalam-o-Alaikum, order from ${shop || "our shop"}:`;
  const body = lines.map((l, i) => {
    const qty = l.pack ? `${l.pack.n} ${l.pack.name} (${l.pack.n * l.pack.per} ${l.unit})` : `${l.qty} ${l.unit}`;
    return `${i + 1}. ${l.name} — ${qty}`;
  });
  const tail = lang === "ur" ? "براہ کرم ریٹ اور ڈیلیوری کا دن بتا دیں۔ شکریہ" : "Please confirm the rate and delivery day. Thank you.";
  return [head, "", ...body, "", tail].join("\n");
}

/** Remember the items were ordered (so the list can say "ordered 2 days ago"). */
export async function markOrdered(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await writeTx(["products"], async () => {
    const now = nowIso();
    for (const id of ids) {
      const p = await db.products.get(id);
      if (p) await putRecord("products", asRec({ ...p, orderedAt: now, updatedAt: now }));
    }
  });
}
