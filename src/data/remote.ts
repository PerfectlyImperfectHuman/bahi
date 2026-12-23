/**
 * remote.ts — applying records that come FROM the cloud.
 *
 * Kept free of Firebase imports so it can be unit-tested. syncService.ts turns
 * Firestore snapshots into RemoteDoc lists and calls applyRemoteDocs().
 *
 * Conflict rules
 * ──────────────
 *  • A record with a pending local change (row in syncQueue) is NEVER
 *    overwritten: the local change is newer intent and will be uploaded.
 *  • "incremental" mode (normal live sync): the server order is the truth, so
 *    remote changes are applied as they arrive.
 *  • "full" mode (first sync of a device/table): both sides may have changes
 *    the other has never seen. Records are compared by updatedAt/createdAt;
 *    the newer side wins, local-only or local-newer records are queued for
 *    upload, and records deleted in the cloud are moved to the Recycle Bin
 *    instead of vanishing.
 */
import { requirePerm } from "./actor";
import type { TrashEntry } from "@/types";
import { sanitizeRecord } from "./sanitize";
import { db, SYNC_TABLES, type SyncableTable, type AnyRecord } from "./schema";
import { enqueue, addTrash, nowIso } from "./core";

export interface RemoteDoc {
  id: string;
  deleted: boolean;
  /** Record fields with the _sync metadata already removed. */
  data: Record<string, unknown>;
}

export interface ApplyResult {
  applied: number;
  deleted: number;
  skippedPending: string[];
  queuedForUpload: number;
}

const TRASH_KIND: Record<SyncableTable, TrashEntry["kind"]> = {
  customers: "customer",
  suppliers: "supplier",
  products: "product",
  transactions: "transaction",
  expenses: "expense",
  cheques: "cheque",
  kists: "kist",
  kistInstallments: "kist",
  stockAdjustments: "product",
  dayCash: "expense",
  cashMoves: "cash",
  batches: "batch",
  serials: "serial",
  staff: "staff",
  branches: "branch",
  committees: "committee",
};

export function versionOf(r: Record<string, unknown> | undefined): string {
  if (!r) return "";
  return String(r.updatedAt ?? r.createdAt ?? "");
}

function labelOf(r: Record<string, unknown>): string {
  return String(r.name ?? r.description ?? r.partyName ?? r.id ?? "record");
}

/** Permanent upload failures for one record before it stops being retried automatically. */
export const STUCK_AFTER = 5;

export async function applyRemoteDocs(
  table: SyncableTable,
  docs: RemoteDoc[],
  mode: "incremental" | "full",
): Promise<ApplyResult> {
  const result: ApplyResult = { applied: 0, deleted: 0, skippedPending: [], queuedForUpload: 0 };
  await db.transaction("rw", [table, "syncQueue", "meta", "trash"], async () => {
    const tbl = db.table(table);
    const seen = new Set<string>();
    for (const d of docs) {
      if (!d.id) continue;
      seen.add(d.id);
      const pending = await db.syncQueue.get(`${table}__${d.id}`);
      if (pending) {
        // A local change waiting to upload wins — unless the cloud has refused
        // it again and again. Then it would block this record forever, so the
        // cloud copy wins (the refused change is in the error log).
        if ((pending.retries ?? 0) < STUCK_AFTER) {
          result.skippedPending.push(d.id);
          continue;
        }
        await db.syncQueue.delete(pending.id);
      }
      const local = (await tbl.get(d.id)) as Record<string, unknown> | undefined;
      if (d.deleted) {
        if (!local) continue;
        // Never erase silently: a record deleted on another device goes to
        // this device's Recycle Bin too, so it can be restored from here.
        await addTrash(TRASH_KIND[table], `${labelOf(local)} (deleted on another device)`, [
          { table, data: local },
        ]);
        await tbl.delete(d.id);
        result.deleted++;
        continue;
      }
      // Cloud data is checked like an imported file: a damaged record must
      // not break stock or crash screens on this device.
      const remote = sanitizeRecord(table, { ...d.data, id: d.id });
      if (!remote) {
        console.warn(`[sync] ignored invalid ${table} record ${d.id}`);
        continue;
      }
      if (mode === "full" && local && versionOf(local) > versionOf(remote)) {
        await enqueue(table, d.id, "put", local as AnyRecord);
        result.queuedForUpload++;
        continue;
      }
      if (local && JSON.stringify(local) === JSON.stringify(remote)) continue;
      await tbl.put(remote);
      result.applied++;
    }
    if (mode === "full") {
      // Records that exist only on this device → upload them.
      const localRows = (await tbl.toArray()) as AnyRecord[];
      for (const r of localRows) {
        if (seen.has(r.id)) continue;
        if (await db.syncQueue.get(`${table}__${r.id}`)) continue;
        await enqueue(table, r.id, "put", r);
        result.queuedForUpload++;
      }
    }
  });
  return result;
}

// ── Sync cursors (stored in IndexedDB so they are wiped together with data) ──

export async function getCursor(uid: string, table: SyncableTable): Promise<number | null> {
  const v = (await db.meta.get(`cursor:${uid}:${table}`))?.value;
  return typeof v === "number" ? v : null;
}

export async function setCursor(uid: string, table: SyncableTable, millis: number): Promise<void> {
  const current = await getCursor(uid, table);
  if (current === null || millis > current) {
    await db.meta.put({ key: `cursor:${uid}:${table}`, value: millis });
  }
}

export async function clearCursors(uid?: string): Promise<void> {
  const keys = (await db.meta.toCollection().primaryKeys()) as string[];
  const prefixes = uid ? [`cursor:${uid}:`, `reconciled:${uid}:`] : ["cursor:", "reconciled:"];
  await db.meta.bulkDelete(keys.filter((k) => prefixes.some((p) => k.startsWith(p))));
}

/** A table is reconciled once its first full download/upload pass was applied. */
export async function markReconciled(uid: string, table: SyncableTable): Promise<void> {
  await db.meta.put({ key: `reconciled:${uid}:${table}`, value: true });
}

export async function isReconciled(uid: string, table: SyncableTable): Promise<boolean> {
  return (await db.meta.get(`reconciled:${uid}:${table}`))?.value === true;
}

// ── Account linking ──────────────────────────────────────────────────────────

export class AccountMismatchError extends Error {
  constructor() {
    super(
      "This phone already holds another account's shop data. Export a backup, then use " +
        "'Remove all data from this device' before signing in to a different account.",
    );
    this.name = "AccountMismatchError";
  }
}

/**
 * Link this device's data to a cloud account. Refuses to mix data of two
 * different accounts. The first sync after linking runs in "full" mode.
 */
export async function linkDevice(uid: string): Promise<"already" | "linked"> {
  return db.transaction("rw", ["meta", ...SYNC_TABLES, "syncQueue", "trash"], async () => {
    const current = (await db.meta.get("linkedUid"))?.value;
    if (current === uid) return "already" as const;
    if (typeof current === "string" && current !== uid) {
      let hasData = (await db.syncQueue.count()) > 0; // unsent changes for the old account
      for (const t of SYNC_TABLES) if ((await db.table(t).count()) > 0) hasData = true;
      if (hasData) throw new AccountMismatchError();
      // Empty device switching accounts: drop anything still meant for the old one.
      await db.syncQueue.clear();
      await db.trash.clear();
    }
    await db.meta.put({ key: "linkedUid", value: uid });
    await db.meta.put({ key: "linkedAt", value: nowIso() });
    return "linked" as const;
  }).then(async (r) => {
    if (r === "linked") await clearCursors(uid);
    return r;
  });
}

/**
 * Forget the link and remove every shop record from THIS device only
 * (the cloud copy is untouched). Used for "sign out and remove data".
 */
/**
 * Forget the cloud account this phone was linked to (the account was
 * deleted). The khata stays on the phone; unsent changes for that account
 * are dropped. Signing in to another account later uploads it there.
 */
export async function unlinkDevice(): Promise<void> {
  await db.transaction("rw", ["meta", "syncQueue"], async () => {
    await db.meta.delete("linkedUid");
    await db.meta.delete("linkedAt");
    await db.syncQueue.clear();
  });
}

export async function clearDeviceData(): Promise<void> {
  requirePerm("settings");
  await db.transaction("rw", [...db.tables.map((t) => t.name)], async () => {
    for (const t of db.tables) {
      if (t.name === "settings") continue;
      await t.clear();
    }
  });
}
