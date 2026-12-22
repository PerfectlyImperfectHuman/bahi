/**
 * cheques.ts — received / issued cheques. Clearing a cheque linked to a
 * customer or supplier posts the payment to their ledger atomically.
 */
import { settlePromises } from "./promises";
import { requirePerm } from "./actor";
import type { Cheque, ChequeStatus } from "@/types";
import { db } from "./schema";
import {
  writeTx,
  putRecord,
  deleteRecord,
  asRec,
  nowIso,
  stripUndefined,
  requireAmount,
  requireName,
  validIso,
  ValidationError,
  addTrash,
} from "./core";
import { buildTransaction } from "./transactions";

// ── Cheques ──────────────────────────────────────────────────────────────────

export async function addCheque(c: Omit<Cheque, "id" | "createdAt" | "updatedAt">): Promise<Cheque> {
  requirePerm("cheques");
  const now = nowIso();
  const cheque: Cheque = stripUndefined({
    ...c,
    amount: requireAmount(c.amount),
    partyName: requireName(c.partyName),
    chequeNo: String(c.chequeNo ?? "").trim(),
    bankName: String(c.bankName ?? "").trim(),
    chequeDate: validIso(c.chequeDate),
    status: "pending" as ChequeStatus,
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
  });
  await writeTx(["cheques"], () => putRecord("cheques", asRec(cheque)));
  return cheque;
}

/**
 * Correct a cheque that is not cleared yet (wrong amount, number, bank, date,
 * party). A cleared cheque's payment is already in the khata: undo the
 * clearing first (deleting its payment entry puts it back to "deposited").
 */
export async function updateCheque(
  id: string,
  u: Partial<Pick<Cheque, "partyName" | "partyId" | "partyType" | "amount" | "chequeNo" | "bankName" | "chequeDate" | "notes">>,
): Promise<void> {
  requirePerm("cheques");
  await writeTx(["cheques"], async () => {
    const existing = await db.cheques.get(id);
    if (!existing) throw new ValidationError("Cheque not found", "err_not_found");
    if (existing.status === "cleared")
      throw new ValidationError("A cleared cheque cannot change. Undo the clearing first.", "err_cheque_cleared");
    const next: Cheque = stripUndefined({
      ...existing,
      ...u,
      partyId: u.partyType === "other" ? undefined : u.partyId ?? existing.partyId,
      amount: u.amount !== undefined ? requireAmount(u.amount) : existing.amount,
      partyName: u.partyName !== undefined ? requireName(u.partyName) : existing.partyName,
      chequeNo: u.chequeNo !== undefined ? String(u.chequeNo).trim() : existing.chequeNo,
      bankName: u.bankName !== undefined ? String(u.bankName).trim() : existing.bankName,
      chequeDate: u.chequeDate !== undefined ? validIso(u.chequeDate) : existing.chequeDate,
      notes: u.notes !== undefined ? String(u.notes).trim() : existing.notes,
      updatedAt: nowIso(),
    });
    await putRecord("cheques", asRec(next));
  });
}

/**
 * A bounced cheque. Optionally the bank's bounce charge goes on the
 * customer's khata as udhar (received cheques from a customer only).
 */
export async function bounceCheque(id: string, charge = 0): Promise<void> {
  requirePerm("cheques");
  await writeTx(["cheques", "transactions", "customers"], async () => {
    const c = await db.cheques.get(id);
    if (!c) throw new ValidationError("Cheque not found", "err_not_found");
    if (c.status === "cleared")
      throw new ValidationError("A cleared cheque cannot change status. Delete its payment entry instead.", "err_cheque_cleared");
    const fee = Number(charge) > 0 ? requireAmount(charge) : 0;
    if (fee && c.type === "received" && c.partyType === "customer" && c.partyId) {
      if (!(await db.customers.get(c.partyId)))
        throw new ValidationError("Linked customer not found — restore the customer first", "err_restore_party");
      const t = buildTransaction({
        type: "credit",
        customerId: c.partyId,
        amount: fee,
        description: `Cheque bounce charge — #${c.chequeNo}${c.bankName ? ` (${c.bankName})` : ""}`,
      });
      await putRecord("transactions", asRec(t));
    }
    await putRecord(
      "cheques",
      asRec({ ...c, status: "bounced" as ChequeStatus, bounces: (Number(c.bounces) || 0) + 1, bouncedAt: nowIso(), updatedAt: nowIso() }),
    );
  });
}

/** A bounced cheque given to the bank again, on a new date. */
export async function presentAgain(id: string, chequeDate: string): Promise<void> {
  requirePerm("cheques");
  await writeTx(["cheques"], async () => {
    const c = await db.cheques.get(id);
    if (!c) throw new ValidationError("Cheque not found", "err_not_found");
    if (c.status !== "bounced") throw new ValidationError("Only a bounced cheque can be given again", "err_cheque_state");
    await putRecord("cheques", asRec({ ...c, status: "pending" as ChequeStatus, chequeDate: validIso(chequeDate), updatedAt: nowIso() }));
  });
}

/**
 * The next number in this shop's own cheque book: the last cheque it issued
 * (from the same bank, if given) plus one, keeping leading zeros.
 */
export function nextChequeNo(cheques: Cheque[], bank = ""): string {
  const b = bank.trim().toLowerCase();
  const mine = cheques
    .filter((c) => c.type === "issued" && /^\d+$/.test(c.chequeNo.replace(/[\s-]/g, "")))
    .filter((c) => !b || c.bankName.trim().toLowerCase() === b)
    .sort((x, y) => y.createdAt.localeCompare(x.createdAt));
  if (!mine.length) return "";
  const last = mine[0].chequeNo.replace(/[\s-]/g, "");
  if (last.length > 15) return "";
  const next = String(Number(last) + 1);
  return next.padStart(last.length, "0");
}

/** Change status. "cleared" must go through clearCheque(). Cleared cheques are final. */
export async function updateChequeStatus(id: string, status: ChequeStatus): Promise<void> {
  requirePerm("cheques");
  if (status === "cleared") {
    await clearCheque(id);
    return;
  }
  await writeTx(["cheques"], async () => {
    const existing = await db.cheques.get(id);
    if (!existing) throw new ValidationError("Cheque not found", "err_not_found");
    if (existing.status === "cleared")
      throw new ValidationError("A cleared cheque cannot change status. Delete its payment entry instead.", "err_cheque_cleared");
    await putRecord("cheques", asRec({ ...existing, status, updatedAt: nowIso() }));
  });
}

/**
 * Mark cleared and post the payment to the linked customer/supplier ledger.
 * Returns the id of the posted entry, or undefined when the cheque has no
 * customer/supplier ledger to post to (e.g. "other" party).
 */
export async function clearCheque(chequeId: string): Promise<string | undefined> {
  requirePerm("cheques");
  return writeTx(["cheques", "transactions", "customers", "suppliers"], async () => {
    const cheque = await db.cheques.get(chequeId);
    if (!cheque) throw new ValidationError("Cheque not found", "err_not_found");
    if (cheque.status === "cleared") return cheque.clearedTransactionId;
    if (cheque.status === "cancelled" || cheque.status === "bounced")
      throw new ValidationError(`A ${cheque.status} cheque cannot be cleared`, "err_cheque_state");

    let txnId: string | undefined;
    const desc = `Cheque cleared — #${cheque.chequeNo}${cheque.bankName ? ` (${cheque.bankName})` : ""}`;
    const postsToCustomer = !!cheque.partyId && cheque.type === "received" && cheque.partyType === "customer";
    const postsToSupplier = !!cheque.partyId && cheque.type === "issued" && cheque.partyType === "supplier";
    // Never mark cleared without posting when a ledger is linked: the balance
    // would stay wrong forever (cleared cheques are final).
    if (postsToCustomer && !(await db.customers.get(cheque.partyId!)))
      throw new ValidationError("Linked customer not found — restore the customer first", "err_restore_party");
    if (postsToSupplier && !(await db.suppliers.get(cheque.partyId!)))
      throw new ValidationError("Linked supplier not found — restore the supplier first", "err_restore_party");
    if (postsToCustomer) {
      const t = buildTransaction({ type: "payment", customerId: cheque.partyId, amount: cheque.amount, description: desc, method: "cheque" });
      await putRecord("transactions", asRec(t));
      txnId = t.id;
    } else if (postsToSupplier) {
      const t = buildTransaction({ type: "supplier_payment", supplierId: cheque.partyId, amount: cheque.amount, description: desc, method: "cheque" });
      await putRecord("transactions", asRec(t));
      txnId = t.id;
    }
    if (txnId) await settlePromises([(await db.transactions.get(txnId))!]);
    await putRecord(
      "cheques",
      asRec(stripUndefined({ ...cheque, status: "cleared", clearedTransactionId: txnId, clearedAt: nowIso(), updatedAt: nowIso() })),
    );
    return txnId;
  });
}

export async function deleteCheque(id: string): Promise<void> {
  requirePerm("delete");
  await writeTx(["cheques", "trash"], async () => {
    const c = await db.cheques.get(id);
    if (!c) return;
    await addTrash("cheque", `#${c.chequeNo} ${c.partyName}`, [{ table: "cheques", data: asRec(c) }]);
    await deleteRecord("cheques", id);
  });
}

