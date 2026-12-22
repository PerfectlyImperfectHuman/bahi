/**
 * inventory.ts — products and EVENT-SOURCED stock.
 *
 * Stock is never stored as a number that devices overwrite. It is computed:
 *
 *   stock = openingStock
 *         − qty sold   (items on "sale" and "credit" entries)
 *         + qty bought (items on "purchase" entries)
 *         + Σ manual adjustments (stockAdjustments table)
 *
 * Why: with a stored number, two phones selling the same item offline would
 * each write "stock = 9" and one sale would be lost (last-write-wins). Entries
 * and adjustments are append-only, so every device that has the same entries
 * computes the same stock. Deleting an entry automatically "returns" its stock
 * and restoring it from the Recycle Bin takes it out again — no special code.
 */
import { requirePerm } from "./actor";
import { MAIN_BRANCH, branchStamp, getBranch, inBranch } from "./branchState";
import type { Product, StockAdjustment, Transaction } from "@/types";
import { db } from "./schema";
import {
  writeTx,
  putRecord,
  deleteRecord,
  asRec,
  nowIso,
  nonNegative,
  roundQty,
  requireName,
  ValidationError,
  addTrash,
} from "./core";

/** Baseline stock of a product (older records only have `stock`). */
export function openingStockOf(p: Product): number {
  const v = p.openingStock ?? p.stock;
  return Number.isFinite(Number(v)) ? Number(v) : 0;
}

/**
 * Base units on a bill line. A pack line ("2 Carton" of 12) counts 24 pieces
 * of stock while its price and cost stay per carton, so money adds up exactly.
 */
export function baseQty(it: { qty: number; perPack?: number }): number {
  const per = Number(it.perPack);
  return Number.isFinite(per) && per > 0 ? Math.round(it.qty * per * 1000) / 1000 : it.qty;
}

/** Stock direction of a transaction type: -1 goods out, +1 goods in, 0 none. */
export function stockSign(type: Transaction["type"]): -1 | 0 | 1 {
  if (type === "sale" || type === "credit") return -1;
  if (type === "purchase" || type === "return") return 1;
  return 0;
}

/**
 * Compute current stock for every product in one pass over entries and
 * adjustments. O(products + item lines + adjustments).
 *
 * `branch` (Pro branches): only that branch's stock. Left out, it is the
 * branch this phone is at, or the whole shop when branches are not in use.
 * `null` is always the whole shop: each branch worked out on its own (a
 * stock count at one branch only resets that branch) and added up.
 */
export function computeStockMap(
  products: Product[],
  txns: Transaction[],
  adjustments: StockAdjustment[],
  branch: string | null = getBranch(),
): Map<string, number> {
  if (branch) return stockOf(products, txns.filter(inBranch(branch)), adjustments.filter(inBranch(branch)), branch === MAIN_BRANCH);
  const others = new Set<string>();
  for (const t of txns) if (t.branchId && t.branchId !== MAIN_BRANCH) others.add(t.branchId);
  for (const a of adjustments) if (a.branchId && a.branchId !== MAIN_BRANCH) others.add(a.branchId);
  if (!others.size) return stockOf(products, txns, adjustments, true);
  const total = stockOf(products, txns.filter(inBranch(MAIN_BRANCH)), adjustments.filter(inBranch(MAIN_BRANCH)), true);
  for (const b of others) {
    const m = stockOf(products, txns.filter(inBranch(b)), adjustments.filter(inBranch(b)), false);
    m.forEach((v, k) => total.set(k, Math.round(((total.get(k) ?? 0) + v) * 1000) / 1000));
  }
  return total;
}

/** Stock of every branch at once (Pro branches): branch id → product id → stock. */
export function stockByBranch(
  products: Product[],
  txns: Transaction[],
  adjustments: StockAdjustment[],
  branchIds: string[],
): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const b of [MAIN_BRANCH, ...branchIds.filter((x) => x !== MAIN_BRANCH)]) out.set(b, computeStockMap(products, txns, adjustments, b));
  return out;
}

function stockOf(products: Product[], txns: Transaction[], adjustments: StockAdjustment[], withOpening: boolean): Map<string, number> {
  const milli = new Map<string, number>(); // thousandths, to avoid float drift
  // The latest stock count per product is the new starting point; only what
  // moved after it is added on top.
  const lastCount = new Map<string, StockAdjustment>();
  for (const a of adjustments) {
    if (a.setTo === undefined || !Number.isFinite(a.setTo)) continue;
    const prev = lastCount.get(a.productId);
    if (!prev || countOrder(a) > countOrder(prev)) lastCount.set(a.productId, a);
  }
  for (const p of products) {
    const c = lastCount.get(p.id);
    milli.set(p.id, Math.round((c ? c.setTo! : withOpening ? openingStockOf(p) : 0) * 1000));
  }
  // "After the count" means recorded after it (createdAt), not the date the
  // entry is filed under: a sale typed in later but dated earlier today was
  // still on the shelf when it was counted.
  // Recorded in the same millisecond as the count: this phone writes one
  // thing at a time, so it came after the count (the count was saved first).
  const after = (productId: string, recordedAt: string) => {
    const c = lastCount.get(productId);
    return !c || recordedAt >= (c.createdAt || c.date);
  };
  for (const t of txns) {
    const sign = stockSign(t.type);
    if (!sign || !t.items) continue;
    for (const it of t.items) {
      if (!milli.has(it.productId) || !after(it.productId, t.createdAt || t.date)) continue;
      milli.set(it.productId, milli.get(it.productId)! + sign * Math.round(baseQty(it) * 1000));
    }
  }
  for (const a of adjustments) {
    if (!milli.has(a.productId) || a.setTo !== undefined || !after(a.productId, a.createdAt || a.date)) continue;
    milli.set(a.productId, milli.get(a.productId)! + Math.round(a.delta * 1000));
  }
  const out = new Map<string, number>();
  milli.forEach((v, k) => out.set(k, v / 1000));
  return out;
}

const countOrder = (a: StockAdjustment) => `${a.createdAt || a.date}|${a.id}`;

/** Products with `stock` replaced by the computed current stock. */
export function withComputedStock(
  products: Product[],
  txns: Transaction[],
  adjustments: StockAdjustment[],
  branch: string | null = getBranch(),
): Product[] {
  const map = computeStockMap(products, txns, adjustments, branch);
  return products.map((p) => ({ ...p, stock: map.get(p.id) ?? 0 }));
}

export async function getProductsWithStock(activeOnly = false): Promise<Product[]> {
  const [products, txns, adjustments] = await Promise.all([
    db.products.toArray(),
    db.transactions.toArray(),
    db.stockAdjustments.toArray(),
  ]);
  const list = withComputedStock(products, txns, adjustments);
  return activeOnly ? list.filter((p) => p.isActive) : list;
}

/** Alias kept for older call sites. */
export const getProducts = getProductsWithStock;

export async function getProductStock(productId: string): Promise<number> {
  const p = await db.products.get(productId);
  if (!p) return 0;
  const [txns, adjustments] = await Promise.all([
    db.transactions.toArray(),
    db.stockAdjustments.where("productId").equals(productId).toArray(),
  ]);
  return computeStockMap([p], txns, adjustments).get(productId) ?? 0;
}

export async function getProduct(id: string): Promise<Product | undefined> {
  const p = await db.products.get(id);
  if (!p) return undefined;
  return { ...p, stock: await getProductStock(id) };
}

export function isLowStock(p: Product): boolean {
  return p.isActive && p.minStock > 0 && p.stock <= p.minStock;
}

function cleanProductFields<T extends Partial<Product>>(p: T): T {
  return {
    ...p,
    price: nonNegative(p.price),
    costPrice: nonNegative(p.costPrice),
    minStock: Math.max(0, roundQty(Number(p.minStock) || 0)),
    unit: (p.unit ?? "pcs").toString().trim() || "pcs",
    category: (p.category ?? "").toString().trim(),
    sku: (p.sku ?? "").toString().trim(),
    imageUrl: safeImageUrl(p.imageUrl),
    wholesalePrice: Number(p.wholesalePrice) > 0 ? nonNegative(p.wholesalePrice) : undefined,
    packs: cleanPacks(p.packs),
    track: p.track === "expiry" || p.track === "serial" ? p.track : undefined,
    supplierId: p.supplierId ? String(p.supplierId) : undefined,
    pct: cleanPct(p.pct),
  };
}

/** A PCT (tariff) code as FBR writes it: "2106.9090"; 8 digits are formatted, anything else dropped. */
export function cleanPct(v: unknown): string | undefined {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4)}` : undefined;
}

/** Packs as saved: a name, more than one base unit, a price ≥ 0; at most 6, names unique. */
export function cleanPacks(list: Product["packs"]): Product["packs"] {
  if (!Array.isArray(list)) return undefined;
  const seen = new Set<string>();
  const out: NonNullable<Product["packs"]> = [];
  for (const pk of list) {
    const name = String(pk?.name ?? "").trim().slice(0, 30);
    const qty = roundQty(Number(pk?.qty));
    if (!name || !Number.isFinite(qty) || qty <= 0 || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const sku = String(pk?.sku ?? "").trim().slice(0, 60);
    out.push({ name, qty, price: nonNegative(pk?.price), ...(sku ? { sku } : {}) });
    if (out.length >= 6) break;
  }
  return out.length ? out : undefined;
}

/** Product photos come only from the open product databases' image servers. */
export function safeImageUrl(v: unknown): string | undefined {
  return typeof v === "string" && v.length <= 300 && /^https:\/\/images\.open(food|beauty|petfood|products)facts\.org\//.test(v) ? v : undefined;
}

async function assertSkuFree(sku: string, selfId?: string, packs?: Product["packs"]) {
  const codes = [sku, ...(packs ?? []).map((pk) => pk.sku ?? "")].filter(Boolean);
  if (!codes.length) return;
  if (new Set(codes).size !== codes.length) throw new ValidationError(`Barcode/SKU "${codes[0]}" is used twice`, "err_sku_dup", { sku: codes[0], name: "" });
  if (sku) {
    const dups = await db.products.where("sku").equals(sku).toArray();
    const dup = dups.find((d) => d.id !== selfId);
    if (dup) throw new ValidationError(`Barcode/SKU "${sku}" is already used by ${dup.name}`, "err_sku_dup", { sku, name: dup.name });
  }
  // A carton's barcode may not be another item's (or another carton's) code.
  const withPacks = await db.products.filter((p) => !!p.packs?.length || codes.includes(p.sku)).toArray();
  for (const other of withPacks) {
    if (other.id === selfId) continue;
    const theirs = [other.sku, ...(other.packs ?? []).map((pk) => pk.sku ?? "")].filter(Boolean);
    const clash = codes.find((c) => theirs.includes(c));
    if (clash) throw new ValidationError(`Barcode/SKU "${clash}" is already used by ${other.name}`, "err_sku_dup", { sku: clash, name: other.name });
  }
}

/** `stock` in the input is the opening stock of the new product. */
export async function addProduct(
  p: Omit<Product, "id" | "createdAt" | "updatedAt" | "openingStock">,
): Promise<Product> {
  requirePerm("items");
  const now = nowIso();
  const opening = roundQty(Number(p.stock) || 0);
  const n: Product = {
    ...cleanProductFields(p),
    name: requireName(p.name),
    isActive: p.isActive !== false,
    openingStock: opening,
    stock: opening,
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
  };
  await writeTx(["products"], async () => {
    await assertSkuFree(n.sku, undefined, n.packs);
    await putRecord("products", asRec(n));
  });
  return n;
}

/**
 * Add many items in ONE step (bulk scan, file import): either all are saved
 * or none. Barcodes must be free, in the shop and within the list.
 */
export async function addProducts(
  list: Omit<Product, "id" | "createdAt" | "updatedAt" | "openingStock">[],
): Promise<Product[]> {
  requirePerm("items");
  const now = nowIso();
  const made: Product[] = list.map((p) => {
    const opening = roundQty(Number(p.stock) || 0);
    return {
      ...cleanProductFields(p),
      name: requireName(p.name),
      isActive: p.isActive !== false,
      openingStock: opening,
      stock: opening,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
  });
  const seen = new Map<string, string>();
  for (const p of made) {
    if (!p.sku) continue;
    const other = seen.get(p.sku);
    if (other) throw new ValidationError(`Barcode/SKU "${p.sku}" is used twice`, "err_sku_dup", { sku: p.sku, name: other });
    seen.set(p.sku, p.name);
  }
  if (!made.length) return [];
  await writeTx(["products"], async () => {
    for (const p of made) await assertSkuFree(p.sku);
    for (const p of made) await putRecord("products", asRec(p));
  });
  return made;
}

/**
 * Change many prices in ONE step (price rise, rounding). Either every price
 * changes or none does. Prices below zero are refused.
 */
export async function setPrices(changes: { id: string; price?: number; costPrice?: number }[]): Promise<number> {
  requirePerm("items");
  const clean = changes.filter((c) => c.price !== undefined || c.costPrice !== undefined);
  if (!clean.length) return 0;
  for (const c of clean)
    for (const v of [c.price, c.costPrice])
      if (v !== undefined && (!Number.isFinite(v) || v < 0)) throw new ValidationError("Price can't be below zero", "err_price_negative");
  let n = 0;
  await writeTx(["products"], async () => {
    const now = nowIso();
    for (const c of clean) {
      const existing = await db.products.get(c.id);
      if (!existing) continue;
      const next: Product = { ...existing, updatedAt: now };
      if (c.price !== undefined) next.price = nonNegative(c.price);
      if (c.costPrice !== undefined) next.costPrice = nonNegative(c.costPrice);
      if (next.price === existing.price && next.costPrice === existing.costPrice) continue;
      await putRecord("products", asRec(next));
      n++;
    }
  });
  return n;
}

/**
 * Update product details. `stock` / `openingStock` in `updates` are IGNORED —
 * use setProductStock() so the change is recorded as an adjustment.
 */
export async function updateProduct(id: string, updates: Partial<Product>): Promise<void> {
  requirePerm("items");
  await writeTx(["products"], async () => {
    const existing = await db.products.get(id);
    if (!existing) throw new ValidationError("Product not found", "err_not_found");
    const { stock: _s, openingStock: _o, ...rest } = updates;
    const updated: Product = cleanProductFields({
      ...existing,
      ...rest,
      id,
      openingStock: openingStockOf(existing),
      stock: openingStockOf(existing),
      createdAt: existing.createdAt,
      updatedAt: nowIso(),
    });
    updated.name = requireName(updated.name);
    await assertSkuFree(updated.sku, id, updated.packs);
    await putRecord("products", asRec(updated));
  });
}

/** Record a stock change (+ received, − damaged/lost/correction). */
export async function adjustStock(productId: string, delta: number, reason = "Adjustment", setTo?: number): Promise<void> {
  requirePerm("items");
  const d = roundQty(Number(delta));
  if (!Number.isFinite(d) || d === 0) return;
  await writeTx(["products", "stockAdjustments"], async () => {
    if (!(await db.products.get(productId))) throw new ValidationError("Product not found", "err_not_found");
    const now = nowIso();
    await putRecord(
      "stockAdjustments",
      asRec({
        id: crypto.randomUUID(),
        productId,
        delta: d,
        ...(setTo !== undefined ? { setTo: roundQty(setTo) } : {}),
        reason: reason.trim().slice(0, 120) || "Adjustment",
        date: now,
        createdAt: now,
        ...branchStamp(),
      } satisfies StockAdjustment),
    );
  });
}

/** Set stock to an exact counted quantity (records the difference). */
export async function setProductStock(productId: string, counted: number, reason = "Stock count"): Promise<void> {
  requirePerm("items");
  const target = roundQty(Number(counted));
  if (!Number.isFinite(target)) throw new ValidationError("Invalid stock quantity", "err_stock_qty");
  const current = await getProductStock(productId);
  await adjustStock(productId, roundQty(target - current), reason, target);
}

/** Backwards-compatible: move stock by delta. */
export async function updateProductStock(id: string, delta: number): Promise<void> {
  requirePerm("items");
  await adjustStock(id, delta, "Manual adjustment");
}

export async function deleteProduct(id: string): Promise<void> {
  requirePerm("delete");
  await writeTx(["products", "trash"], async () => {
    const p = await db.products.get(id);
    if (!p) return;
    await addTrash("product", p.name, [{ table: "products", data: asRec(p) }]);
    await deleteRecord("products", id);
  });
}
