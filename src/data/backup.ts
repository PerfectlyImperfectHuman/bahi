/**
 * backup.ts — export / import, local safety snapshots, delete-all.
 */
import type { Settings } from "@/types";
import { roundMoney } from "@/lib/utils";
import { db, SYNC_TABLES, type SyncableTable, type AnyRecord, type Snapshot } from "./schema";
import {
  writeTx,
  putRecord,
  deleteRecord,
  enqueue,
  stripUndefined,
  nowIso,
  getMeta,
  setMeta,
  ValidationError,
} from "./core";
import { DEFAULT_SETTINGS, migrateModeScheme, updateSettings } from "./settings";

// ── Backup: export / import ──────────────────────────────────────────────────

export const BACKUP_FORMAT = "bahi-backup";
export const BACKUP_VERSION = 7;

export interface BackupData {
  format?: string;
  version?: number;
  exportedAt?: string;
  settings?: Partial<Settings>[];
  [table: string]: unknown;
}

/** Full backup of every table, as JSON. PIN is never exported. */
export async function exportData(): Promise<string> {
  const out: Record<string, unknown> = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: nowIso(),
  };
  await db.transaction("r", [...SYNC_TABLES, "settings"], async () => {
    for (const t of SYNC_TABLES) out[t] = await db.table(t).toArray();
    const settings = await db.settings.toArray();
    out.settings = settings.map((s) => ({ ...s, pinCode: "", pinEnabled: false }));
  });
  return JSON.stringify(out, null, 2);
}

export async function markExported(): Promise<void> {
  await updateSettings({ lastExportAt: nowIso() });
}

export interface ImportPreview {
  data: BackupData;
  counts: Record<string, number>;
  skipped: number;
  exportedAt?: string;
  total: number;
}

/**
 * Parse and validate a backup file WITHOUT touching the database.
 * Throws ValidationError with a readable message if the file is not a backup.
 */
export function parseBackup(json: string): ImportPreview {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new ValidationError("This file is not a valid backup (not JSON).");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new ValidationError("This file is not a Bahi backup.");
  const obj = raw as Record<string, unknown>;
  const known = [...SYNC_TABLES, "settings"];
  if (!known.some((k) => Array.isArray(obj[k])))
    throw new ValidationError("This file does not contain any Bahi data.");

  const data: BackupData = { exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : undefined };
  const counts: Record<string, number> = {};
  let skipped = 0;
  let total = 0;
  for (const table of SYNC_TABLES) {
    const list = obj[table];
    if (list === undefined) continue;
    if (!Array.isArray(list)) throw new ValidationError(`Backup section "${table}" is damaged.`);
    const valid = list.filter((r) => isValidRecord(table, r));
    skipped += list.length - valid.length;
    data[table] = valid;
    counts[table] = valid.length;
    total += valid.length;
  }
  if (Array.isArray(obj.settings)) {
    data.settings = (obj.settings as unknown[]).filter(
      (s): s is Partial<Settings> => !!s && typeof s === "object",
    );
  }
  return { data, counts, skipped, exportedAt: data.exportedAt, total };
}

function isValidRecord(table: SyncableTable, r: unknown): boolean {
  if (!r || typeof r !== "object" || Array.isArray(r)) return false;
  const rec = r as Record<string, unknown>;
  if (typeof rec.id !== "string" || !rec.id) return false;
  switch (table) {
    case "transactions":
      return (
        typeof rec.type === "string" &&
        Number.isFinite(Number(rec.amount)) &&
        typeof rec.date === "string" &&
        !Number.isNaN(new Date(rec.date).getTime())
      );
    case "customers":
    case "suppliers":
    case "products":
      return typeof rec.name === "string";
    case "expenses":
      return Number.isFinite(Number(rec.amount));
    default:
      return true;
  }
}

function recordVersion(r: Record<string, unknown>): string {
  return String(r.updatedAt ?? r.createdAt ?? "");
}

function normaliseImported(table: SyncableTable, r: Record<string, unknown>): AnyRecord {
  const rec = { ...r } as AnyRecord;
  if (table === "transactions") {
    rec.amount = roundMoney(Number(rec.amount));
    rec.customerId = typeof rec.customerId === "string" ? rec.customerId : "";
    if (!rec.partyType) rec.partyType = rec.type === "purchase" || rec.type === "supplier_payment" ? "supplier" : "customer";
    if (!rec.createdAt) rec.createdAt = rec.date;
  }
  if (table === "products") {
    rec.stock = Number(rec.stock) || 0;
    rec.price = Number(rec.price) || 0;
    rec.costPrice = Number(rec.costPrice) || 0;
    rec.minStock = Number(rec.minStock) || 0;
    if (rec.isActive === undefined) rec.isActive = true;
  }
  if ((table === "customers" || table === "suppliers") && rec.isActive === undefined) rec.isActive = true;
  return stripUndefined(rec);
}

export interface ImportResult {
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
}

/**
 * Apply a parsed backup.
 *  - "merge"   (safe): adds records that are missing and updates ones that are
 *               newer in the backup. Never deletes anything.
 *  - "replace": makes the shop data exactly equal to the backup. A safety
 *               snapshot of the current data is stored first.
 * Stock values come from the backup as-is (no stock movement is replayed).
 */
export async function applyImport(preview: ImportPreview, mode: "merge" | "replace"): Promise<ImportResult> {
  if (mode === "replace") await createSnapshot("Before replace-import");
  const result: ImportResult = { added: 0, updated: 0, unchanged: 0, removed: 0 };
  await writeTx([...SYNC_TABLES, "settings"], async () => {
    for (const table of SYNC_TABLES) {
      const incoming = preview.data[table] as Record<string, unknown>[] | undefined;
      if (!incoming && mode === "merge") continue;
      const list = incoming ?? [];
      const incomingIds = new Set(list.map((r) => String(r.id)));
      if (mode === "replace") {
        const localIds = (await db.table(table).toCollection().primaryKeys()) as string[];
        for (const id of localIds) {
          if (!incomingIds.has(id)) {
            await deleteRecord(table, id);
            result.removed++;
          }
        }
      }
      for (const raw of list) {
        const rec = normaliseImported(table, raw);
        const existing = (await db.table(table).get(rec.id)) as Record<string, unknown> | undefined;
        if (!existing) {
          await putRecord(table, rec);
          result.added++;
        } else if (mode === "replace" || recordVersion(rec) > recordVersion(existing)) {
          if (JSON.stringify(existing) === JSON.stringify(rec)) result.unchanged++;
          else {
            await putRecord(table, rec);
            result.updated++;
          }
        } else result.unchanged++;
      }
    }
    // Settings: replace restores shop details; merge only fills defaults. PIN always kept.
    // Old backup files store shopType in the old tier order — translate it.
    const rawSettings = preview.data.settings?.[0];
    const incomingSettings = rawSettings ? migrateModeScheme(rawSettings) : undefined;
    if (incomingSettings) {
      const current = (await db.settings.get("default")) ?? DEFAULT_SETTINGS;
      const shouldApply = mode === "replace" || current.shopName === DEFAULT_SETTINGS.shopName;
      if (shouldApply) {
        await db.settings.put({
          ...current,
          ...incomingSettings,
          id: "default",
          pinCode: current.pinCode,
          pinEnabled: current.pinEnabled,
          darkMode: current.darkMode,
        } as Settings);
      }
    }
  });
  return result;
}

/** Backwards-compatible wrapper: safe MERGE import of a JSON string. */
export async function importData(json: string): Promise<ImportResult> {
  return applyImport(parseBackup(json), "merge");
}


// ── Local safety snapshots ───────────────────────────────────────────────────

const MAX_SNAPSHOTS = 5;

export async function createSnapshot(reason: string): Promise<void> {
  const json = await exportData();
  await db.snapshots.put({ id: crypto.randomUUID(), createdAt: nowIso(), reason, json });
  const all = await db.snapshots.orderBy("createdAt").toArray();
  const excess = all.length - MAX_SNAPSHOTS;
  if (excess > 0) await db.snapshots.bulkDelete(all.slice(0, excess).map((s) => s.id));
}

export async function listSnapshots(): Promise<Omit<Snapshot, "json">[]> {
  const all = await db.snapshots.orderBy("createdAt").reverse().toArray();
  return all.map(({ json: _json, ...rest }) => rest);
}

export async function getSnapshotJson(id: string): Promise<string | undefined> {
  return (await db.snapshots.get(id))?.json;
}

/** Take at most one automatic snapshot per day (called at app start). */
export async function dailySnapshotIfDue(): Promise<void> {
  const today = new Date().toDateString();
  if ((await getMeta<string>("lastAutoSnapshotDay")) === today) return;
  const hasData = (await db.customers.count()) + (await db.transactions.count()) > 0;
  if (hasData) await createSnapshot("Daily automatic");
  await setMeta("lastAutoSnapshotDay", today);
}


// ── Delete everything ────────────────────────────────────────────────────────

/**
 * Delete all shop data (keeps shop settings). If the device is linked to a
 * cloud account the deletions are synced too, so data does not come back.
 * A safety snapshot is stored first.
 */
export async function wipeAllData(): Promise<void> {
  await createSnapshot("Before delete-all");
  await writeTx([...SYNC_TABLES, "trash"], async () => {
    for (const table of SYNC_TABLES) {
      const ids = (await db.table(table).toCollection().primaryKeys()) as string[];
      for (const id of ids) await deleteRecord(table, id);
    }
    await db.trash.clear();
  });
}

/** True if the device holds any shop records. */
export async function hasAnyData(): Promise<boolean> {
  for (const t of SYNC_TABLES) if ((await db.table(t).count()) > 0) return true;
  return false;
}


// ── Used by the sync layer (records coming FROM the cloud) ───────────────────

/** Queue every local record for upload (first link / repair). */
export async function enqueueAllForUpload(only?: Map<string, Set<string>>): Promise<number> {
  let n = 0;
  await writeTx([...SYNC_TABLES], async () => {
    for (const table of SYNC_TABLES) {
      const rows = (await db.table(table).toArray()) as AnyRecord[];
      for (const r of rows) {
        if (only && !only.get(table)?.has(r.id)) continue;
        await enqueue(table, r.id, "put", stripUndefined(r));
        n++;
      }
    }
  });
  return n;
}

