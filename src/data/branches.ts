/**
 * branches.ts — the shop's other branches and stock moved between them (Pro).
 *
 * The first shop is the main branch; it has no record. Products, prices and
 * the khata are shared by every branch; stock, the galla and the day book are
 * kept per branch (each entry carries the branch it was written at).
 */
import type { Branch, StockAdjustment } from "@/types";
import { db } from "./schema";
import { addTrash, asRec, deleteRecord, nowIso, putRecord, requireName, roundQty, ValidationError, writeTx } from "./core";
import { requirePerm } from "./actor";
import { MAIN_BRANCH, branchOf } from "./branchState";

const clip = (s: string | undefined, n: number) => (s ?? "").trim().slice(0, n) || undefined;

export async function addBranch(b: { name: string; address?: string; phone?: string }): Promise<Branch> {
  requirePerm("settings");
  const name = requireName(b.name);
  const now = nowIso();
  const out: Branch = { id: `b_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`, name, address: clip(b.address, 200), phone: clip(b.phone, 30), isActive: true, createdAt: now, updatedAt: now };
  await writeTx(["branches"], async () => {
    const same = (await db.branches.toArray()).find((x) => x.name.trim().toLowerCase() === name.toLowerCase());
    if (same) throw new ValidationError("A branch with this name exists", "err_branch_dup", { name });
    await putRecord("branches", asRec(out));
  });
  return out;
}

export async function updateBranch(id: string, u: Partial<Pick<Branch, "name" | "address" | "phone" | "isActive">>): Promise<void> {
  requirePerm("settings");
  await writeTx(["branches"], async () => {
    const b = await db.branches.get(id);
    if (!b) throw new ValidationError("Branch not found", "err_not_found");
    const next: Branch = {
      ...b,
      ...(u.name !== undefined ? { name: requireName(u.name) } : {}),
      ...(u.address !== undefined ? { address: clip(u.address, 200) } : {}),
      ...(u.phone !== undefined ? { phone: clip(u.phone, 30) } : {}),
      ...(u.isActive !== undefined ? { isActive: u.isActive } : {}),
      updatedAt: nowIso(),
    };
    await putRecord("branches", asRec(next));
  });
}

/** Has anything been written at this branch? (Such a branch can be closed, not deleted.) */
export async function branchInUse(id: string): Promise<boolean> {
  const hit = (r: { branchId?: string }) => r.branchId === id;
  return (
    !!(await db.transactions.filter(hit).first()) ||
    !!(await db.stockAdjustments.filter(hit).first()) ||
    !!(await db.expenses.filter(hit).first()) ||
    !!(await db.cashMoves.filter(hit).first())
  );
}

/** Delete a branch nothing was written at (to the recycle bin). */
export async function deleteBranch(id: string): Promise<void> {
  requirePerm("settings");
  if (await branchInUse(id)) throw new ValidationError("This branch has entries; close it instead", "err_branch_used");
  await writeTx(["branches", "trash"], async () => {
    const b = await db.branches.get(id);
    if (!b) return;
    await addTrash("branch", b.name, [{ table: "branches", data: asRec(b) }]);
    await deleteRecord("branches", id);
  });
}

/**
 * Move stock from one branch to another: two stock changes with the same
 * transfer id, so neither branch's count can be lost or counted twice.
 */
export async function transferStock(t: { productId: string; qty: number; from: string; to: string; note?: string }): Promise<string> {
  requirePerm("items");
  const qty = roundQty(Number(t.qty));
  if (!Number.isFinite(qty) || qty <= 0) throw new ValidationError("Write how many", "err_qty");
  if (t.from === t.to) throw new ValidationError("Pick two different branches", "err_branch_same");
  const transferId = crypto.randomUUID();
  await writeTx(["products", "branches", "stockAdjustments"], async () => {
    const p = await db.products.get(t.productId);
    if (!p) throw new ValidationError("Product not found", "err_not_found");
    const names = new Map((await db.branches.toArray()).map((b) => [b.id, b.name]));
    for (const b of [t.from, t.to]) if (b !== MAIN_BRANCH && !names.has(b)) throw new ValidationError("Branch not found", "err_not_found");
    const label = (b: string) => (b === MAIN_BRANCH ? "Main" : names.get(b)!);
    const note = (t.note ?? "").trim().slice(0, 60);
    const now = nowIso();
    const half = (branch: string, delta: number, reason: string): StockAdjustment => ({
      id: crypto.randomUUID(),
      productId: t.productId,
      delta,
      reason: (note ? `${reason} · ${note}` : reason).slice(0, 120),
      date: now,
      createdAt: now,
      transferId,
      ...(branch !== MAIN_BRANCH ? { branchId: branch } : {}),
    });
    await putRecord("stockAdjustments", asRec(half(t.from, -qty, `Sent to ${label(t.to)}`)));
    await putRecord("stockAdjustments", asRec(half(t.to, qty, `Received from ${label(t.from)}`)));
  });
  return transferId;
}

export interface Transfer {
  id: string;
  productId: string;
  qty: number;
  from: string;
  to: string;
  date: string;
  note: string;
}

/** Stock transfers, newest first. */
export async function listTransfers(limit = 100): Promise<Transfer[]> {
  const rows = await db.stockAdjustments.filter((a) => !!a.transferId).toArray();
  const by = new Map<string, StockAdjustment[]>();
  for (const a of rows) by.set(a.transferId!, [...(by.get(a.transferId!) ?? []), a]);
  const out: Transfer[] = [];
  for (const [id, pair] of by) {
    const out1 = pair.find((a) => a.delta < 0);
    const in1 = pair.find((a) => a.delta > 0);
    if (!out1 || !in1) continue; // half a transfer (the other half not synced yet)
    const note = out1.reason.includes(" · ") ? out1.reason.slice(out1.reason.indexOf(" · ") + 3) : "";
    out.push({ id, productId: out1.productId, qty: in1.delta, from: branchOf(out1), to: branchOf(in1), date: out1.date, note });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
}

/** Undo a stock transfer (both halves go to the recycle bin together). */
export async function undoTransfer(transferId: string): Promise<void> {
  requirePerm("delete");
  await writeTx(["products", "stockAdjustments", "trash"], async () => {
    const pair = await db.stockAdjustments.filter((a) => a.transferId === transferId).toArray();
    if (!pair.length) return;
    const p = await db.products.get(pair[0].productId);
    await addTrash("product", `Transfer — ${p?.name ?? ""}`.trim(), pair.map((a) => ({ table: "stockAdjustments" as const, data: asRec(a) })));
    for (const a of pair) await deleteRecord("stockAdjustments", a.id);
  });
}
