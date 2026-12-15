/**
 * cloudBackup.ts — LEGACY cloud backups only.
 *
 * Older app versions saved whole-table JSON snapshots to
 * backups/{uid}/tables/{table}. That design could wipe data (restore replaced
 * everything; auto-backup on every tab switch could overwrite a good backup
 * with an empty device; tables >1 MB silently failed) and has been replaced by
 * live per-record sync (syncService.ts).
 *
 * This module only lets a user MERGE such an old backup into the device —
 * it never deletes or overwrites newer data.
 */
import { doc, getDoc } from "firebase/firestore";
import { auth, firestore } from "./firebase";
import { parseBackup, applyImport, SYNC_TABLES, type ImportResult } from "./db";

export async function getLegacyBackupInfo(): Promise<{ backedUpAt: string; shopName: string } | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    const snap = await getDoc(doc(firestore, "backups", user.uid, "tables", "_meta"));
    if (!snap.exists()) return null;
    const d = snap.data();
    return { backedUpAt: String(d.backedUpAt ?? ""), shopName: String(d.shopName ?? "") };
  } catch {
    return null;
  }
}

/** Merge (never replace) an old-style cloud backup into this device. */
export async function mergeLegacyCloudBackup(): Promise<ImportResult> {
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in");
  const restored: Record<string, unknown> = {};
  await Promise.all(
    [...SYNC_TABLES, "settings"].map(async (table) => {
      const snap = await getDoc(doc(firestore, "backups", user.uid, "tables", table));
      if (!snap.exists()) return;
      try {
        restored[table] = JSON.parse(snap.data().data ?? "[]");
      } catch {
        /* skip damaged table */
      }
    }),
  );
  return applyImport(parseBackup(JSON.stringify(restored)), "merge");
}
