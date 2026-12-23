/**
 * backup.ts — export / import, local safety snapshots, delete-all.
 */
import { requirePerm } from "./actor";
import type { Settings } from "@/types";
import { db, SYNC_TABLES, type AnyRecord, type Snapshot } from "./schema";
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
import { sanitizeRecord, sanitizeImportedSettings } from "./sanitize";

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
    // Secrets never go into a backup file: no PIN, no FBR token.
    out.settings = settings.map((s) => ({ ...s, pinCode: "", pinEnabled: false, staffMode: false, fbr: s.fbr ? { ...s.fbr, token: "" } : undefined }));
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
    throw new ValidationError("This file is not a Munshi backup.");
  const obj = raw as Record<string, unknown>;
  const known = [...SYNC_TABLES, "settings"];
  if (!known.some((k) => Array.isArray(obj[k])))
    throw new ValidationError("This file does not contain any Munshi data.");

  const data: BackupData = { exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : undefined };
  const counts: Record<string, number> = {};
  let skipped = 0;
  let total = 0;
  for (const table of SYNC_TABLES) {
    const list = obj[table];
    if (list === undefined) continue;
    if (!Array.isArray(list)) throw new ValidationError(`Backup section "${table}" is damaged.`);
    const valid = list.map((r) => sanitizeRecord(table, r)).filter((r): r is AnyRecord => r !== null);
    skipped += list.length - valid.length;
    data[table] = valid;
    counts[table] = valid.length;
    total += valid.length;
  }
  if (Array.isArray(obj.settings) && obj.settings.length > 0) {
    data.settings = [sanitizeImportedSettings(obj.settings[0])];
  }
  return { data, counts, skipped, exportedAt: data.exportedAt, total };
}

function recordVersion(r: Record<string, unknown>): string {
  return String(r.updatedAt ?? r.createdAt ?? "");
}

export interface ImportResult {
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  /** Merge only: records the shop deleted on this phone that the file still has. Left deleted. */
  skippedDeleted: number;
}

/**
 * Ids of records deleted on this phone that may still be in an older backup:
 * everything in the Recycle bin and every delete still waiting to sync.
 * A merge must not bring these back — the shopkeeper deleted them on purpose.
 */
async function deletedIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const e of await db.trash.toArray()) for (const r of e.records) ids.add(`${r.table}:${String(r.data.id)}`);
  for (const o of await db.syncQueue.toArray()) if (o.op === "delete") ids.add(`${o.table}:${o.recordId}`);
  return ids;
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
  const result: ImportResult = { added: 0, updated: 0, unchanged: 0, removed: 0, skippedDeleted: 0 };
  await writeTx([...SYNC_TABLES, "settings", "trash"], async () => {
    const gone = mode === "merge" ? await deletedIds() : new Set<string>();
    for (const table of SYNC_TABLES) {
      const incoming = preview.data[table] as AnyRecord[] | undefined;
      // A table missing from the file (older backup format) is left alone,
      // even in replace mode — never wipe what the file says nothing about.
      if (!incoming) continue;
      const list = incoming;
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
      for (const rec of list) {
        const existing = (await db.table(table).get(rec.id)) as Record<string, unknown> | undefined;
        if (!existing) {
          if (gone.has(`${table}:${String(rec.id)}`)) {
            result.skippedDeleted++;
            continue;
          }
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
    const incomingSettings = rawSettings ? usableSettings(migrateModeScheme(rawSettings)) : undefined;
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

/**
 * Only the settings fields the file really has. A missing or unknown shop level
 * must not wipe this phone's level (that would send the shop back to first run).
 */
function usableSettings(s: Partial<Settings>): Partial<Settings> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) if (v !== undefined && v !== null) out[k] = v;
  if (!["simple", "advanced", "pro"].includes(String(out.shopType))) delete out.shopType;
  // This phone's own setup stays as it is (FBR login, staff sign-in).
  delete out.fbr;
  delete out.staffMode;
  delete out.branchId;
  return out as Partial<Settings>;
}

/** Backwards-compatible wrapper: safe MERGE import of a JSON string. */
export async function importData(json: string): Promise<ImportResult> {
  requirePerm("backup");
  return applyImport(parseBackup(json), "merge");
}


// ── Local safety snapshots ───────────────────────────────────────────────────

/** Daily copies kept, and copies taken right before a risky action, kept separately. */
const MAX_DAILY = 4;
const MAX_SAFETY = 3;
export const DAILY_REASON = "Daily automatic";

export async function createSnapshot(reason: string): Promise<void> {
  const json = await exportData();
  await db.snapshots.put({ id: crypto.randomUUID(), createdAt: nowIso(), reason, json });
  // Prune each kind on its own, so a week of daily copies can never push out
  // the copy taken before a "replace" import or "delete everything".
  const all = await db.snapshots.orderBy("createdAt").toArray();
  const daily = all.filter((s) => s.reason === DAILY_REASON);
  const safety = all.filter((s) => s.reason !== DAILY_REASON);
  const drop = [...daily.slice(0, Math.max(0, daily.length - MAX_DAILY)), ...safety.slice(0, Math.max(0, safety.length - MAX_SAFETY))];
  if (drop.length) await db.snapshots.bulkDelete(drop.map((s) => s.id));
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
  if (hasData) await createSnapshot(DAILY_REASON);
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

