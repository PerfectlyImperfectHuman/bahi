/**
 * trash.ts — Recycle Bin. Every user delete stores the removed records here so
 * they can be restored. Because stock and balances are computed from entries,
 * restoring the records is all that is needed to undo a delete completely.
 */
import { requirePerm } from "./actor";
import type { TrashEntry } from "@/types";
import { db, SYNC_TABLES, type SyncableTable, type AnyRecord } from "./schema";
import { writeTx, putRecord, nowIso } from "./core";
import { recomputeKistProgress } from "./kists";

const TRASH_KEEP_DAYS = 60;

export async function listTrash(): Promise<TrashEntry[]> {
  const all = await db.trash.toArray();
  return all.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

/** Put every record of a trash entry back. */
export async function restoreFromTrash(trashId: string): Promise<void> {
  requirePerm("delete");
  await writeTx([...SYNC_TABLES, "trash"], async () => {
    const entry = await db.trash.get(trashId);
    if (!entry) return;
    const skipTxn = await supersededPayments(entry.records);
    for (const r of entry.records) {
      if (!(SYNC_TABLES as readonly string[]).includes(r.table)) continue;
      if (r.table === "transactions" && skipTxn.has(String(r.data.id))) continue;
      // An installment whose plan is gone would be an orphan nobody can see or pay.
      if (r.table === "kistInstallments" && !entry.records.some((x) => x.table === "kists" && x.data.id === r.data.kistPlanId)) {
        if (!(await db.kists.get(String(r.data.kistPlanId)))) continue;
      }
      const live = (await db.table(r.table).get(String(r.data.id))) as Record<string, unknown> | undefined;
      if (live) {
        // Records changed by this delete (a reopened installment, a cheque set
        // back to deposited) are put back only if nothing newer happened to
        // them since: never overwrite a later payment or edit.
        if (r.table === "kistInstallments" && live.isPaid === true) continue;
        if (r.table === "cheques" && live.status !== "deposited") continue;
        if (r.table !== "kistInstallments" && r.table !== "cheques") {
          const liveVersion = String(live.updatedAt ?? live.createdAt ?? "");
          if (liveVersion > entry.deletedAt) continue;
        }
      }
      const data = { ...r.data, updatedAt: nowIso() } as unknown as AnyRecord;
      await putRecord(r.table as SyncableTable, data);
    }
    const planIds = new Set(
      entry.records
        .filter((r) => r.table === "kistInstallments" || r.table === "kists")
        .map((r) => String(r.table === "kists" ? r.data.id : r.data.kistPlanId)),
    );
    for (const planId of planIds) await recomputeKistProgress(planId);
    await db.trash.delete(trashId);
  });
}

/**
 * A deleted kist or cheque payment must not come back if the same installment
 * was paid again, or the cheque cleared again, after the delete: the customer
 * would be credited twice. Returns the payment ids to leave in the bin.
 */
async function supersededPayments(records: { table: string; data: Record<string, unknown> }[]): Promise<Set<string>> {
  const skip = new Set<string>();
  for (const r of records) {
    if (r.table === "kistInstallments" && r.data.transactionId) {
      const live = await db.kistInstallments.get(String(r.data.id));
      if (live?.isPaid && live.transactionId && live.transactionId !== r.data.transactionId) skip.add(String(r.data.transactionId));
    }
    if (r.table === "cheques" && r.data.clearedTransactionId) {
      const live = await db.cheques.get(String(r.data.id));
      if (live?.clearedTransactionId && live.clearedTransactionId !== r.data.clearedTransactionId) skip.add(String(r.data.clearedTransactionId));
    }
  }
  return skip;
}

/**
 * Undo a delete just made: restore the newest bin entry whose main record is
 * `recordId`. Returns false if there is none (already restored or purged).
 */
export async function restoreDeleted(recordId: string): Promise<boolean> {
  requirePerm("delete");
  const entries = await db.trash.orderBy("deletedAt").reverse().limit(50).toArray();
  const hit = entries.find((e) => String(e.records[0]?.data.id) === recordId);
  if (!hit) return false;
  await restoreFromTrash(hit.id);
  return true;
}

/** Permanently remove one Recycle Bin entry. */
export async function purgeTrashEntry(trashId: string): Promise<void> {
  requirePerm("settings");
  await db.trash.delete(trashId);
}

/** Auto-cleanup: entries older than 60 days are removed. */
export async function purgeOldTrash(): Promise<number> {
  const cutoff = new Date(Date.now() - TRASH_KEEP_DAYS * 86_400_000).toISOString();
  return db.trash.where("deletedAt").below(cutoff).delete();
}
