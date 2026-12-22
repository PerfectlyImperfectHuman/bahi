/**
 * batches.ts — Pro: medicine batches with expiry dates, and pieces with their
 * own code (a phone's IMEI, a serial number).
 *
 * BATCHES. A batch is a delivery: number, expiry, how many came. What is left
 * of each batch is NOT stored (two phones selling offline would overwrite
 * each other). It is worked out from the item's stock, the way a chemist
 * sells: the oldest expiry goes first, so the stock on the shelf is the
 * newest batches. A batch taken off the shelf as expired is marked
 * `writtenOff` and its stock is taken out in the same step.
 *
 * SERIALS. Each piece is a record with its code. Whether it is sold is read
 * from the bills: the last bill line that names the code decides (a sale →
 * sold, a return or a purchase → back in the shop). Undoing a bill therefore
 * puts its IMEIs back in stock with no special code.
 */
import { branchStamp } from "./branchState";
import { requirePerm } from "./actor";
import type { Batch, Product, Serial, StockAdjustment, Transaction } from "@/types";
import { db } from "./schema";
import { writeTx, putRecord, deleteRecord, asRec, nowIso, roundQty, ValidationError, addTrash } from "./core";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

// ── Batches ─────────────────────────────────────────────────────────────────

export interface BatchLeft extends Batch {
  /** Units of this batch still on the shelf (oldest expiry sold first). */
  left: number;
}

/**
 * Share the current stock over the batches, newest expiry first (the oldest
 * were sold first). Written-off batches hold nothing. Stock beyond what the
 * batches account for is `unknown` (stock from before batches were kept).
 */
export function batchesLeft(stock: number, batches: Batch[]): { list: BatchLeft[]; unknown: number } {
  let rest = Math.max(0, stock);
  const live = batches
    .filter((b) => !b.writtenOff)
    .sort((a, b) => b.expiry.localeCompare(a.expiry) || b.createdAt.localeCompare(a.createdAt));
  const left = new Map<string, number>();
  for (const b of live) {
    const take = Math.min(rest, b.qty);
    left.set(b.id, roundQty(take));
    rest = roundQty(rest - take);
  }
  const list = batches
    .map((b) => ({ ...b, left: left.get(b.id) ?? 0 }))
    .sort((a, b) => a.expiry.localeCompare(b.expiry));
  return { list, unknown: rest };
}

/** The batch a sale takes from now: the earliest expiry that still has stock. */
export function sellingBatch(stock: number, batches: Batch[]): BatchLeft | undefined {
  return batchesLeft(stock, batches).list.find((b) => b.left > 0);
}

/**
 * How a sale of `qty` is taken from the batches: earliest expiry first,
 * skipping expired ones, after what is already on the bill (`taken` per batch
 * id). Whatever no batch covers comes back as `rest`.
 */
export function splitSale(
  stock: number,
  batches: Batch[],
  qty: number,
  today: string,
  taken: Map<string, number> = new Map(),
): { parts: { batch: BatchLeft; qty: number }[]; rest: number; skippedExpired: BatchLeft[] } {
  const parts: { batch: BatchLeft; qty: number }[] = [];
  const skippedExpired: BatchLeft[] = [];
  let rest = qty;
  for (const b of batchesLeft(stock, batches).list) {
    const free = roundQty(b.left - (taken.get(b.id) ?? 0));
    if (free <= 0 || rest <= 0) continue;
    if (b.expiry < today) {
      skippedExpired.push(b);
      continue;
    }
    const q = Math.min(free, rest);
    parts.push({ batch: b, qty: roundQty(q) });
    rest = roundQty(rest - q);
  }
  return { parts, rest, skippedExpired };
}

/** Days from `today` to the expiry (negative = expired). */
export function daysToExpiry(expiry: string, today: string): number {
  const [y1, m1, d1] = today.split("-").map(Number);
  const [y2, m2, d2] = expiry.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

export interface ExpiryRow {
  product: Product;
  batch: BatchLeft;
  days: number;
}

/** Batches still on the shelf that expire within `within` days (or already did), soonest first. */
export function expiringSoon(products: Product[], batches: Batch[], today: string, within: number): ExpiryRow[] {
  const byProduct = new Map<string, Batch[]>();
  for (const b of batches) byProduct.set(b.productId, [...(byProduct.get(b.productId) ?? []), b]);
  const out: ExpiryRow[] = [];
  for (const p of products) {
    if (p.track !== "expiry" || p.isActive === false) continue;
    const mine = byProduct.get(p.id);
    if (!mine) continue;
    for (const b of batchesLeft(p.stock, mine).list) {
      if (b.left <= 0 || b.writtenOff) continue;
      const days = daysToExpiry(b.expiry, today);
      if (days <= within) out.push({ product: p, batch: b, days });
    }
  }
  return out.sort((a, b) => a.days - b.days);
}

/** A delivery arrived: write the batch and (by default) add its quantity to stock, together. */
export async function addBatch(
  productId: string,
  input: { batchNo: string; expiry: string; qty: number },
  addStock = true,
): Promise<Batch> {
  requirePerm("items");
  const qty = roundQty(Number(input.qty));
  if (!Number.isFinite(qty) || qty <= 0) throw new ValidationError("Write how many came", "err_stock_qty");
  if (!YMD.test(input.expiry)) throw new ValidationError("Pick the expiry date", "err_expiry");
  const now = nowIso();
  const batch: Batch = {
    id: crypto.randomUUID(),
    productId,
    batchNo: String(input.batchNo ?? "").trim().slice(0, 40),
    expiry: input.expiry,
    qty,
    createdAt: now,
    updatedAt: now,
  };
  await writeTx(["products", "batches", "stockAdjustments"], async () => {
    if (!(await db.products.get(productId))) throw new ValidationError("Product not found", "err_not_found");
    await putRecord("batches", asRec(batch));
    if (addStock)
      await putRecord(
        "stockAdjustments",
        asRec({
          id: crypto.randomUUID(),
          productId,
          delta: qty,
          reason: `Batch ${batch.batchNo || "—"} received (exp ${batch.expiry})`.slice(0, 120),
          date: now,
          createdAt: now,
          ...branchStamp(),
        } satisfies StockAdjustment),
      );
  });
  return batch;
}

/** Take an expired (or damaged) batch off the shelf: its stock goes out and it is marked. */
export async function writeOffBatch(batchId: string, left: number): Promise<void> {
  requirePerm("items");
  await writeTx(["batches", "stockAdjustments"], async () => {
    const b = await db.batches.get(batchId);
    if (!b) throw new ValidationError("Batch not found", "err_not_found");
    if (b.writtenOff) return;
    const now = nowIso();
    const qty = roundQty(Math.max(0, Number(left) || 0));
    if (qty > 0)
      await putRecord(
        "stockAdjustments",
        asRec({
          id: crypto.randomUUID(),
          productId: b.productId,
          delta: -qty,
          reason: `Expired batch ${b.batchNo || "—"} removed`.slice(0, 120),
          date: now,
          createdAt: now,
          ...branchStamp(),
        } satisfies StockAdjustment),
      );
    await putRecord("batches", asRec({ ...b, writtenOff: true, updatedAt: now }));
  });
}

/** Remove a batch written by mistake (stock is not changed; count it if needed). */
export async function deleteBatch(id: string): Promise<void> {
  requirePerm("delete");
  await writeTx(["batches", "trash"], async () => {
    const b = await db.batches.get(id);
    if (!b) return;
    await addTrash("batch", `${b.batchNo || "Batch"} · ${b.expiry}`, [{ table: "batches", data: asRec(b) }]);
    await deleteRecord("batches", id);
  });
}

// ── Serials / IMEI ──────────────────────────────────────────────────────────

/** Codes as people type or scan them: no spaces, upper case letters. */
export const cleanSerial = (c: string) => c.replace(/\s+/g, "").toUpperCase().slice(0, 40);

export interface SerialState {
  sold: boolean;
  /** The bill that sold it (when sold). */
  soldIn?: Transaction;
  /** The bill it came back on (when returned after a sale). */
  returnedIn?: Transaction;
}

/** Sold or in the shop, for every code that appears on a bill line. */
export function serialStates(txns: Transaction[]): Map<string, SerialState> {
  const out = new Map<string, SerialState>();
  const withCodes = txns
    .filter((t) => t.items?.some((i) => i.serials?.length))
    .sort((a, b) => (a.createdAt || a.date).localeCompare(b.createdAt || b.date));
  for (const t of withCodes)
    for (const i of t.items ?? [])
      for (const raw of i.serials ?? []) {
        const code = cleanSerial(raw);
        const prev = out.get(code);
        if (t.type === "sale" || t.type === "credit") out.set(code, { sold: true, soldIn: t });
        else if (t.type === "return") out.set(code, { sold: false, soldIn: prev?.soldIn, returnedIn: t });
        else if (t.type === "purchase") out.set(code, { sold: false });
      }
  return out;
}

/** The pieces of one item still in the shop. */
export function serialsInShop(productId: string, serials: Serial[], states: Map<string, SerialState>): Serial[] {
  return serials.filter((s) => s.productId === productId && !states.get(cleanSerial(s.code))?.sold);
}

/**
 * New pieces arrived: one record per code, and (by default) the same number
 * added to stock — all or nothing. A code already in the shop is refused.
 */
export async function addSerials(productId: string, codes: string[], note = "", addStock = true): Promise<number> {
  requirePerm("items");
  const clean = [...new Set(codes.map(cleanSerial).filter((c) => c.length >= 4))];
  if (!clean.length) throw new ValidationError("Scan or type at least one code", "err_serial_none");
  await writeTx(["products", "serials", "stockAdjustments"], async () => {
    if (!(await db.products.get(productId))) throw new ValidationError("Product not found", "err_not_found");
    for (const code of clean) {
      const dup = await db.serials.where("code").equals(code).first();
      if (dup) {
        const owner = await db.products.get(dup.productId);
        throw new ValidationError(`${code} is already saved`, "err_serial_dup", { code, name: owner?.name ?? "" });
      }
    }
    const now = nowIso();
    for (const code of clean)
      await putRecord("serials", asRec({ id: crypto.randomUUID(), productId, code, note: note.trim().slice(0, 200), createdAt: now, updatedAt: now } satisfies Serial));
    if (addStock)
      await putRecord(
        "stockAdjustments",
        asRec({
          id: crypto.randomUUID(),
          productId,
          delta: clean.length,
          reason: `${clean.length} IMEI/serial added`,
          date: now,
          createdAt: now,
          ...branchStamp(),
        } satisfies StockAdjustment),
      );
  });
  return clean.length;
}

export async function deleteSerial(id: string): Promise<void> {
  requirePerm("delete");
  await writeTx(["serials", "trash"], async () => {
    const s = await db.serials.get(id);
    if (!s) return;
    await addTrash("serial", s.code, [{ table: "serials", data: asRec(s) }]);
    await deleteRecord("serials", id);
  });
}

/** Everything known about one code: the item, when it came, who bought it. */
export async function findSerial(code: string): Promise<{ serial: Serial; product?: Product; state?: SerialState } | null> {
  const c = cleanSerial(code);
  if (!c) return null;
  const serial = await db.serials.where("code").equals(c).first();
  if (!serial) return null;
  const [product, txns] = await Promise.all([db.products.get(serial.productId), db.transactions.where("type").anyOf("sale", "credit", "return", "purchase").toArray()]);
  return { serial, product, state: serialStates(txns).get(c) };
}
