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

/** Stock direction of a transaction type: -1 goods out, +1 goods in, 0 none. */
export function stockSign(type: Transaction["type"]): -1 | 0 | 1 {
  if (type === "sale" || type === "credit") return -1;
  if (type === "purchase") return 1;
  return 0;
}

/**
 * Compute current stock for every product in one pass over entries and
 * adjustments. O(products + item lines + adjustments).
 */
export function computeStockMap(
  products: Product[],
  txns: Transaction[],
  adjustments: StockAdjustment[],
): Map<string, number> {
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
    milli.set(p.id, Math.round((c ? c.setTo! : openingStockOf(p)) * 1000));
  }
  // "After the count" means recorded after it (createdAt), not the date the
  // entry is filed under: a sale typed in later but dated earlier today was
  // still on the shelf when it was counted.
  const after = (productId: string, recordedAt: string) => {
    const c = lastCount.get(productId);
    return !c || recordedAt > (c.createdAt || c.date);
  };
  for (const t of txns) {
    const sign = stockSign(t.type);
    if (!sign || !t.items) continue;
    for (const it of t.items) {
      if (!milli.has(it.productId) || !after(it.productId, t.createdAt || t.date)) continue;
      milli.set(it.productId, milli.get(it.productId)! + sign * Math.round(it.qty * 1000));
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
): Product[] {
  const map = computeStockMap(products, txns, adjustments);
  return products.map((p) => ({ ...p, stock: map.get(p.id) ?? openingStockOf(p) }));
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
  };
}

async function assertSkuFree(sku: string, selfId?: string) {
  if (!sku) return;
  const dups = await db.products.where("sku").equals(sku).toArray();
  const dup = dups.find((d) => d.id !== selfId);
  if (dup) throw new ValidationError(`Barcode/SKU "${sku}" is already used by ${dup.name}`, "err_sku_dup", { sku, name: dup.name });
}

/** `stock` in the input is the opening stock of the new product. */
export async function addProduct(
  p: Omit<Product, "id" | "createdAt" | "updatedAt" | "openingStock">,
): Promise<Product> {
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
    await assertSkuFree(n.sku);
    await putRecord("products", asRec(n));
  });
  return n;
}

/**
 * Update product details. `stock` / `openingStock` in `updates` are IGNORED —
 * use setProductStock() so the change is recorded as an adjustment.
 */
export async function updateProduct(id: string, updates: Partial<Product>): Promise<void> {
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
    await assertSkuFree(updated.sku, id);
    await putRecord("products", asRec(updated));
  });
}

/** Record a stock change (+ received, − damaged/lost/correction). */
export async function adjustStock(productId: string, delta: number, reason = "Adjustment", setTo?: number): Promise<void> {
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
      } satisfies StockAdjustment),
    );
  });
}

/** Set stock to an exact counted quantity (records the difference). */
export async function setProductStock(productId: string, counted: number, reason = "Stock count"): Promise<void> {
  const target = roundQty(Number(counted));
  if (!Number.isFinite(target)) throw new ValidationError("Invalid stock quantity", "err_stock_qty");
  const current = await getProductStock(productId);
  await adjustStock(productId, roundQty(target - current), reason, target);
}

/** Backwards-compatible: move stock by delta. */
export async function updateProductStock(id: string, delta: number): Promise<void> {
  await adjustStock(id, delta, "Manual adjustment");
}

export async function deleteProduct(id: string): Promise<void> {
  await writeTx(["products", "trash"], async () => {
    const p = await db.products.get(id);
    if (!p) return;
    await addTrash("product", p.name, [{ table: "products", data: asRec(p) }]);
    await deleteRecord("products", id);
  });
}
