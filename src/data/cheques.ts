/**
 * cheques.ts — received / issued cheques. Clearing a cheque linked to a
 * customer or supplier posts the payment to their ledger atomically.
 */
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

/** Change status. "cleared" must go through clearCheque(). Cleared cheques are final. */
export async function updateChequeStatus(id: string, status: ChequeStatus): Promise<void> {
  if (status === "cleared") return clearCheque(id);
  await writeTx(["cheques"], async () => {
    const existing = await db.cheques.get(id);
    if (!existing) throw new ValidationError("Cheque not found");
    if (existing.status === "cleared")
      throw new ValidationError("A cleared cheque cannot change status. Delete its payment entry instead.");
    await putRecord("cheques", asRec({ ...existing, status, updatedAt: nowIso() }));
  });
}

/** Mark cleared and post the payment to the linked customer/supplier ledger. */
export async function clearCheque(chequeId: string): Promise<void> {
  await writeTx(["cheques", "transactions", "customers", "suppliers"], async () => {
    const cheque = await db.cheques.get(chequeId);
    if (!cheque) throw new ValidationError("Cheque not found");
    if (cheque.status === "cleared") return;
    if (cheque.status === "cancelled" || cheque.status === "bounced")
      throw new ValidationError(`A ${cheque.status} cheque cannot be cleared`);

    let txnId: string | undefined;
    const desc = `Cheque cleared — #${cheque.chequeNo}${cheque.bankName ? ` (${cheque.bankName})` : ""}`;
    if (cheque.partyId && cheque.type === "received" && cheque.partyType === "customer" && (await db.customers.get(cheque.partyId))) {
      const t = buildTransaction({ type: "payment", customerId: cheque.partyId, amount: cheque.amount, description: desc });
      await putRecord("transactions", asRec(t));
      txnId = t.id;
    } else if (cheque.partyId && cheque.type === "issued" && cheque.partyType === "supplier" && (await db.suppliers.get(cheque.partyId))) {
      const t = buildTransaction({ type: "supplier_payment", supplierId: cheque.partyId, amount: cheque.amount, description: desc });
      await putRecord("transactions", asRec(t));
      txnId = t.id;
    }
    await putRecord(
      "cheques",
      asRec(stripUndefined({ ...cheque, status: "cleared", clearedTransactionId: txnId, clearedAt: nowIso(), updatedAt: nowIso() })),
    );
  });
}

export async function deleteCheque(id: string): Promise<void> {
  await writeTx(["cheques", "trash"], async () => {
    const c = await db.cheques.get(id);
    if (!c) return;
    await addTrash("cheque", `#${c.chequeNo} ${c.partyName}`, [{ table: "cheques", data: asRec(c) }]);
    await deleteRecord("cheques", id);
  });
}

