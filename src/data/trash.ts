/**
 * trash.ts — Recycle Bin. Every user delete stores the removed records here so
 * they can be restored. Because stock and balances are computed from entries,
 * restoring the records is all that is needed to undo a delete completely.
 */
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
  await writeTx([...SYNC_TABLES, "trash"], async () => {
    const entry = await db.trash.get(trashId);
    if (!entry) return;
    for (const r of entry.records) {
      if (!(SYNC_TABLES as readonly string[]).includes(r.table)) continue;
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

/** Permanently remove one Recycle Bin entry. */
export async function purgeTrashEntry(trashId: string): Promise<void> {
  await db.trash.delete(trashId);
}

/** Auto-cleanup: entries older than 60 days are removed. */
export async function purgeOldTrash(): Promise<number> {
  const cutoff = new Date(Date.now() - TRASH_KEEP_DAYS * 86_400_000).toISOString();
  return db.trash.where("deletedAt").below(cutoff).delete();
}
