/**
 * reorder.ts — Pro: what to order again, from whom, and how much.
 *
 * An item is on the list when its stock is counted and
 *   - it is at or below its low-stock alert, or
 *   - at the speed it sold in the last 30 days it runs out within a week.
 * The suggested order covers two weeks of sales (at least back up to twice
 * the alert level), rounded up to whole cartons when the item has packs.
 * Suppliers come from the item ("usual supplier"), else from the last
 * purchase bill that had the item.
 */
import type { Product, Transaction } from "@/types";
import { baseQty, stockSign } from "./inventory";
import { db } from "./schema";
import { writeTx, putRecord, asRec, nowIso } from "./core";
import { addDaysLocal, toLocalDateInput } from "@/lib/utils";

export interface ReorderLine {
  product: Product;
  stock: number;
  /** Sold per day over the last 30 days (0 when it did not sell). */
  perDay: number;
  /** Days of stock left at that speed (null when it did not sell). */
  daysLeft: number | null;
  /** Suggested order in base units. */
  qty: number;
  /** The same order in the item's biggest pack, when it has packs. */
  packs?: { name: string; n: number; per: number };
  supplierId: string;
  why: "out" | "low" | "running";
}

const tracked = (p: Product) => p.stock > 0 || p.minStock > 0 || (p.openingStock ?? 0) > 0;

export function reorderList(products: Product[], txns: Transaction[], today: string, opts: { coverDays?: number; warnDays?: number } = {}): ReorderLine[] {
  const cover = opts.coverDays ?? 14;
  const warn = opts.warnDays ?? 7;
  const since = addDaysLocal(today, -29);
  const sold = new Map<string, number>();
  const lastSupplier = new Map<string, { at: string; id: string }>();
  for (const t of txns) {
    if (!t.items?.length) continue;
    const day = toLocalDateInput(t.date);
    if (t.type === "purchase" && t.supplierId)
      for (const i of t.items) {
        const prev = lastSupplier.get(i.productId);
        if (!prev || t.date > prev.at) lastSupplier.set(i.productId, { at: t.date, id: t.supplierId });
      }
    if (day < since || day > today) continue;
    const sign = stockSign(t.type);
    if (t.type !== "sale" && t.type !== "credit" && t.type !== "return") continue;
    for (const i of t.items) sold.set(i.productId, (sold.get(i.productId) ?? 0) - sign * baseQty(i));
  }
  const out: ReorderLine[] = [];
  for (const p of products) {
    if (p.isActive === false || !tracked(p)) continue;
    const perDay = Math.max(0, (sold.get(p.id) ?? 0) / 30);
    const daysLeft = perDay > 0 ? Math.max(0, p.stock) / perDay : null;
    const why: ReorderLine["why"] | null =
      p.stock <= 0 && (perDay > 0 || p.minStock > 0)
        ? "out"
        : p.minStock > 0 && p.stock <= p.minStock
          ? "low"
          : daysLeft !== null && daysLeft <= warn
            ? "running"
            : null;
    if (!why) continue;
    const need = Math.max(Math.ceil(perDay * cover - p.stock), Math.ceil(p.minStock * 2 - p.stock), 1);
    const big = [...(p.packs ?? [])].sort((a, b) => b.qty - a.qty)[0];
    const line: ReorderLine = {
      product: p,
      stock: p.stock,
      perDay: Math.round(perDay * 100) / 100,
      daysLeft: daysLeft === null ? null : Math.floor(daysLeft),
      qty: need,
      supplierId: p.supplierId || lastSupplier.get(p.id)?.id || "",
      why,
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
