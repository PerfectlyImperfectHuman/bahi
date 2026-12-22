/**
 * Bill (POS) state that is not UI: cart lines, totals, the saved draft,
 * and which items this shop sells most (for the quick-pick grid).
 */
import { gs1CheckDigitOk } from "@/lib/scan";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { roundMoney, sumMoney } from "@/lib/utils";
import type { Pack, Product, TxnItem } from "@/types";

export interface CartLine {
  key: string;
  /** Real product id, or "custom:…" for a one-time line (no stock). */
  productId: string;
  name: string;
  unit: string;
  qty: number;
  unitPrice: number;
  costPrice: number;
  /** Pro: sold in a pack — `qty` counts packs of `perPack` base units. */
  pack?: string;
  perPack?: number;
  /** Pro: IMEI / serial codes of the pieces (qty = how many codes). */
  serials?: string[];
  /** Pro: batch and expiry of what is sold (medicines). */
  batch?: string;
  exp?: string;
  /** The price was typed by hand: a wholesale/retail switch leaves it alone. */
  manualPrice?: boolean;
  /**
   * Goods brought back from a saved bill: what that bill's line was really
   * paid (`net`, discount and tax shared in) and its tax, for `of` units, of
   * which `back` came back before. The refund is worked out from these so a
   * full return gives back exactly what was paid, never a rupee more or less.
   */
  ret?: { net: number; tax: number; of: number; back: number };
}

export const isCustom = (l: CartLine) => l.productId.startsWith("custom:");

/** The price an item sells at: its wholesale rate on a wholesale bill (when it has one). */
export function priceFor(p: Pick<Product, "price" | "wholesalePrice">, wholesale = false): number {
  return wholesale && (p.wholesalePrice ?? 0) > 0 ? p.wholesalePrice! : p.price;
}

export function lineFromProduct(p: Product, qty = 1, wholesale = false): CartLine {
  return {
    key: p.id,
    productId: p.id,
    name: p.name,
    unit: p.unit || "pcs",
    qty,
    unitPrice: priceFor(p, wholesale),
    costPrice: p.costPrice || 0,
  };
}

/** A pack of an item ("Carton" of 12): priced and costed per pack, stock moves 12 at a time. */
export function lineFromPack(p: Product, pack: Pack, qty = 1): CartLine {
  return {
    key: `${p.id}#${pack.name}`,
    productId: p.id,
    name: p.name,
    unit: p.unit || "pcs",
    qty,
    unitPrice: pack.price > 0 ? pack.price : roundMoney(p.price * pack.qty),
    costPrice: roundMoney((p.costPrice || 0) * pack.qty),
    pack: pack.name,
    perPack: pack.qty,
  };
}

/** A line copied from an old bill (repeat it, or bring goods back). */
export function lineFromItem(i: TxnItem, n: number): CartLine {
  return {
    key: i.productId.startsWith("custom:") ? `${i.productId}#${n}` : i.pack ? `${i.productId}#${i.pack}` : i.productId,
    productId: i.productId,
    name: i.name,
    unit: i.unit ?? "",
    qty: i.qty,
    unitPrice: i.unitPrice,
    costPrice: i.costPrice ?? 0,
    pack: i.pack,
    perPack: i.perPack,
    serials: i.serials,
    batch: i.batch,
    exp: i.exp,
  };
}

/** Reprice item lines for a wholesale or retail bill (hand-typed prices stay). */
export function repriceCart(cart: CartLine[], products: Product[], wholesale: boolean): CartLine[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  return cart.map((l) => {
    const p = byId.get(l.productId);
    if (!p || l.manualPrice || l.pack) return l;
    return { ...l, unitPrice: priceFor(p, wholesale) };
  });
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
  /** Paisa dropped so the bill is in whole rupees (0 or a small minus). */
  roundOff?: number;
  total: number;
  count: number;
}

/** Part of `whole` for `k` of `of` units, in whole rupees when the whole is (else paisa). */
function shareOf(whole: number, k: number, of: number): number {
  if (of <= 0) return 0;
  const unit = Number.isInteger(whole) ? 1 : 0.01;
  return roundMoney(Math.round((whole * k) / of / unit) * unit);
}

/** The refund (and tax in it) for bringing back `qty` of a line from a saved bill. */
export function refundOf(l: Pick<CartLine, "qty" | "ret">): { amount: number; tax: number } {
  const r = l.ret!;
  const q = Math.min(l.qty, Math.max(0, r.of - r.back));
  return {
    amount: roundMoney(shareOf(r.net, r.back + q, r.of) - shareOf(r.net, r.back, r.of)),
    tax: roundMoney(shareOf(r.tax, r.back + q, r.of) - shareOf(r.tax, r.back, r.of)),
  };
}

/** What a line comes to on the bill (before tax for goods brought back). */
export function lineAmount(l: Pick<CartLine, "qty" | "unitPrice" | "ret">): number {
  if (!l.ret) return roundMoney(l.qty * l.unitPrice);
  const r = refundOf(l);
  return roundMoney(r.amount - r.tax);
}

/**
 * A saved bill's amount and tax shared over its lines by value, in paisa, with
 * the left-over paisa handed out largest-remainder first, so the lines add up
 * to the bill exactly.
 */
export function splitBill(lineGross: number[], amount: number, tax = 0): { net: number; tax: number }[] {
  const spread = (whole: number) => {
    const sum = lineGross.reduce((n, g) => n + g, 0);
    const cents = Math.round(whole * 100);
    if (sum <= 0) return lineGross.map((_, i) => (i === 0 ? cents : 0));
    const raw = lineGross.map((g) => (cents * g) / sum);
    const out = raw.map(Math.floor);
    let left = cents - out.reduce((n, x) => n + x, 0);
    const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
    for (let k = 0; left > 0 && k < order.length; k++, left--) out[order[k][1]] += 1;
    return out;
  };
  const a = spread(amount);
  const t = spread(tax);
  return lineGross.map((_, i) => ({ net: a[i] / 100, tax: t[i] / 100 }));
}

/** A bill discount typed as rupees ("50") or as a percent of the subtotal ("10%"). */
export function discountAmount(raw: string, subtotal: number): number {
  const s = (raw || "").trim();
  const pct = /%$/.test(s);
  const n = Number(s.replace(/[^\d.]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return roundMoney(Math.min(subtotal, pct ? (subtotal * Math.min(n, 100)) / 100 : n));
}

export function totals(cart: CartLine[], discountRaw: number | string, taxRatePct: number): Totals {
  if (cart.length && cart.every((l) => l.ret)) {
    // Bringing back goods from a saved bill: refund what was paid for them.
    const parts = cart.map(refundOf);
    const total = sumMoney(parts.map((p) => p.amount));
    const tax = sumMoney(parts.map((p) => p.tax));
    return { subtotal: roundMoney(total - tax), discount: 0, tax, roundOff: 0, total, count: cart.length };
  }
  const subtotal = sumMoney(cart.map((l) => roundMoney(l.qty * l.unitPrice)));
  const asked = typeof discountRaw === "string" ? discountAmount(discountRaw, subtotal) : discountRaw;
  const discount = roundMoney(Math.min(Math.max(0, asked || 0), subtotal));
  const base = roundMoney(subtotal - discount);
  const rate = Math.min(100, Math.max(0, taxRatePct || 0));
  const tax = rate > 0 ? roundMoney(base * (rate / 100)) : 0;
  const exact = roundMoney(base + tax);
  // No shop can hand over paisa: the bill is in whole rupees, rounded down (never overcharge).
  const total = exact >= 1 ? Math.floor(exact + 1e-9) : exact;
  return { subtotal, discount, tax, roundOff: roundMoney(total - exact), total, count: cart.length };
}

/**
 * The discount that brings the bill down to a round ten (1,439 → 1,430), tax
 * included. null when the bill is already round or too small.
 */
export function roundOffDiscount(cart: CartLine[], discountRaw: string, taxRatePct: number): number | null {
  const t = totals(cart, discountRaw, taxRatePct);
  if (t.subtotal < 100 || t.total % 10 === 0) return null;
  const target = Math.floor(t.total / 10) * 10;
  const rate = Math.min(100, Math.max(0, taxRatePct || 0)) / 100;
  const ideal = Math.floor((t.subtotal - target / (1 + rate)) * 100) / 100;
  for (let k = 0; k <= 10; k++) {
    for (const d of [roundMoney(ideal - k * 0.01), roundMoney(ideal + k * 0.01)]) {
      if (d > 0 && totals(cart, d, taxRatePct).total === target) return d;
    }
  }
  return null;
}

export function toTxnItems(cart: CartLine[]): TxnItem[] {
  return cart.map((l) => ({
    productId: l.productId,
    name: l.name,
    qty: l.qty,
    unitPrice: l.unitPrice,
    costPrice: l.costPrice,
    unit: l.unit || undefined,
    ...(l.pack && l.perPack ? { pack: l.pack, perPack: l.perPack } : {}),
    ...(l.serials?.length ? { serials: l.serials } : {}),
    ...(l.batch ? { batch: l.batch } : {}),
    ...(l.exp ? { exp: l.exp } : {}),
  }));
}

/** "2 Carton", "3 kg" — the quantity as the line was sold. */
export function lineQtyLabel(l: { qty: number; unit?: string; pack?: string }, unitText: (u: string) => string): string {
  const n = Math.round(l.qty * 1000) / 1000;
  if (l.pack) return `${n} ${l.pack}`;
  return l.unit && l.unit !== "pcs" ? `${n} ${unitText(l.unit)}` : String(n);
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
const HELD = "bahi:billHeld";
export interface Draft {
  cart: CartLine[];
  customerId: string;
  discount: string;
  /** Goods coming back instead of going out. */
  returning?: boolean;
  /** Receipt number of the bill being returned against. */
  returnOf?: string;
  /** Pro: wholesale rates on this bill. */
  wholesale?: boolean;
}
export interface HeldBill extends Draft {
  id: string;
  at: string;
}

function cleanDraft(d: Partial<Draft> | null | undefined): Draft | null {
  if (!d || !Array.isArray(d.cart)) return null;
  const cart = d.cart.filter(
    (l) => l && typeof l.key === "string" && typeof l.name === "string" && Number(l.qty) > 0 && Number.isFinite(Number(l.unitPrice)),
  );
  return {
    cart,
    customerId: typeof d.customerId === "string" ? d.customerId : "",
    discount: typeof d.discount === "string" ? d.discount : "",
    returning: d.returning === true || undefined,
    returnOf: typeof d.returnOf === "string" ? d.returnOf : undefined,
    wholesale: d.wholesale === true || undefined,
  };
}

/** Bills put aside while another customer is served (kept on this phone). */
export function loadHeld(): HeldBill[] {
  try {
    const list = JSON.parse(localStorage.getItem(HELD) ?? "[]") as HeldBill[];
    if (!Array.isArray(list)) return [];
    return list
      .map((h) => {
        const d = cleanDraft(h);
        return d && d.cart.length ? { ...d, id: String(h.id || crypto.randomUUID()), at: String(h.at || new Date().toISOString()) } : null;
      })
      .filter((h): h is HeldBill => !!h);
  } catch {
    return [];
  }
}
export function saveHeld(list: HeldBill[]) {
  try {
    if (!list.length) localStorage.removeItem(HELD);
    else localStorage.setItem(HELD, JSON.stringify(list.slice(0, 20)));
  } catch {
    /* storage full */
  }
}
export function loadDraft(): Draft | null {
  try {
    return cleanDraft(JSON.parse(localStorage.getItem(DRAFT) ?? "null") as Draft | null);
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

// ── typing and scanning shortcuts ────────────────────────────────────────────

/** "3*8961…", "3x sugar", "2.5 × 8961…": a quantity before the code or name. */
export function splitQty(input: string): { qty: number; rest: string } {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[*x×]\s*(.+)$/i.exec(input);
  if (!m) return { qty: 1, rest: input.trim() };
  const qty = Number(m[1]);
  return qty > 0 && qty <= 100000 ? { qty: roundQty(qty), rest: m[2].trim() } : { qty: 1, rest: input.trim() };
}

export type ScaleMode = "off" | "weight" | "price" | "price2";

/**
 * Labels printed by a shop's weighing scale: EAN-13 "2F IIIII VVVVV C" with a
 * 5-digit item code (I) and a 5-digit value (V) that is the weight in grams
 * or the price in rupees. Returns the item code and quantity/price read.
 */
export function readScaleLabel(code: string, mode: ScaleMode): { itemCode: string; value: number } | null {
  // The last digit checks the rest: a misread or mistyped sticker is refused, never a wrong amount.
  if (mode === "off" || !/^2\d{12}$/.test(code) || !gs1CheckDigitOk(code)) return null;
  const itemCode = code.slice(2, 7).replace(/^0+/, "");
  // "price2": scales that print the price with paisa (13750 = Rs 137.50).
  const value = Number(code.slice(7, 12)) / (mode === "price2" ? 100 : 1);
  if (!itemCode || !(value > 0)) return null;
  return { itemCode, value };
}

/** The item a scale label is for: its barcode field holds the scale's item code. */
export function scaleProduct<T extends { sku: string }>(products: T[], itemCode: string): T | undefined {
  return products.find((p) => p.sku && /^\d{1,6}$/.test(p.sku) && p.sku.replace(/^0+/, "") === itemCode);
}

/** Quantity on a scale label: grams → the item's unit, or price ÷ price per unit. */
export function scaleQty(value: number, mode: ScaleMode, p: { unit: string; price: number }): number {
  if (mode === "price" || mode === "price2") return p.price > 0 ? roundQty(value / p.price) : 0;
  const grams = value;
  if (p.unit === "g") return grams;
  return roundQty(grams / 1000);
}

/** What a customer buys most often (last 120 days), for one-tap adding. */
export function useCustomerUsual(customerId: string, limit = 8): string[] | undefined {
  return useLiveQuery(async () => {
    if (!customerId) return [];
    const since = new Date(Date.now() - 120 * 864e5).toISOString();
    const txns = await db.transactions.where("customerId").equals(customerId).toArray();
    const score = new Map<string, number>();
    for (const t of txns) {
      if ((t.type !== "sale" && t.type !== "credit") || !t.items || t.date < since) continue;
      for (const it of t.items) {
        if (it.productId.startsWith("custom:")) continue;
        score.set(it.productId, (score.get(it.productId) ?? 0) + 1);
      }
    }
    return [...score.entries()]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id]) => id);
  }, [customerId, limit]);
}
