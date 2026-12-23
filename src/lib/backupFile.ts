/**
 * backupFile.ts — the daily backup file on the phone (Android app only).
 *
 * Once a day Bahi writes the whole khata to Documents/Munshi/Munshi backup.json,
 * a normal folder on the phone. It survives "Clear data", uninstalling Munshi
 * and anything that breaks the app, and any file manager can copy it to a
 * computer or WhatsApp. It is NOT off the phone: a lost phone loses it too,
 * which is why signing in is still asked for (SafetyAsk).
 *
 * Two files are kept:
 *  - "Munshi backup.json"            today's copy
 *  - "Munshi backup - last week.json" the previous daily copy, moved over once a
 *    week, so a mistake noticed days later can still be undone.
 * If the shop suddenly has far fewer records than the last file (everything
 * deleted, a reset), the good file is not overwritten: today's copy goes to
 * "Munshi backup - new.json" next to it. If that lasts a week it was meant: the
 * big file is kept as "Munshi backup - before <date>.json" and the main file
 * follows the shop again.
 *
 * No PIN or FBR token is in the file (exportData removes them).
 */
import { Capacitor } from "@capacitor/core";
import { db } from "@/data/schema";
import { exportData } from "@/data/backup";
import { getMeta, setMeta } from "@/data/core";

export const BACKUP_FOLDER = "Munshi";
const DAILY = `${BACKUP_FOLDER}/Munshi backup.json`;
const WEEKLY = `${BACKUP_FOLDER}/Munshi backup - last week.json`;
/** Today's copy while the shop has far fewer records than the main file. */
const SMALLER = `${BACKUP_FOLDER}/Munshi backup - new.json`;
/** When the main file belongs to an earlier install of Munshi. */
const SECOND = `${BACKUP_FOLDER}/Munshi backup 2.json`;
const WEEK_MS = 7 * 86_400_000;

export interface FileBackupState {
  /** ISO time of the last file written. */
  at?: string;
  /** Path inside Documents of the last file written. */
  path?: string;
  /** Records in it (customers + entries + items…). */
  count?: number;
  /** Last time the weekly copy was made. */
  weekAt?: string;
  /** Since when the shop has had far fewer records than the main file. */
  smallerSince?: string;
  /** Why the last try did not write ("permission", "failed"). */
  problem?: "permission" | "failed";
}

const META = "fileBackup";

export const fileBackupSupported = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";

export async function fileBackupState(): Promise<FileBackupState> {
  return (await getMeta<FileBackupState>(META)) ?? {};
}

async function countRecords(): Promise<number> {
  const [c, s, t, p] = await Promise.all([db.customers.count(), db.suppliers.count(), db.transactions.count(), db.products.count()]);
  return c + s + t + p;
}

/**
 * Overwriting a file with one this much smaller looks like data loss, not
 * normal use (deleting a few records is fine).
 */
export function looksLikeLoss(prev: number | undefined, now: number): boolean {
  return !!prev && prev >= 20 && now < prev * 0.5;
}

/** Is the weekly copy due? */
export function weeklyDue(weekAt: string | undefined, now = Date.now()): boolean {
  return !weekAt || now - Date.parse(weekAt) >= WEEK_MS;
}

const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Android 10 and older need the storage permission for Documents. */
export async function fileBackupAllowed(): Promise<boolean> {
  if (!fileBackupSupported()) return false;
  const { Filesystem } = await import("@capacitor/filesystem");
  try {
    return (await Filesystem.checkPermissions()).publicStorage === "granted";
  } catch {
    return false;
  }
}

export async function allowFileBackup(): Promise<boolean> {
  const { Filesystem } = await import("@capacitor/filesystem");
  try {
    return (await Filesystem.requestPermissions()).publicStorage === "granted";
  } catch {
    return false;
  }
}

let running: Promise<FileBackupState> | null = null;

/**
 * Write today's file if it is due (or `force`). Never throws; never asks for
 * a permission by itself (a prompt at start-up would confuse people).
 */
export function writeBackupFile({ force = false } = {}): Promise<FileBackupState> {
  if (running) return running;
  running = (async () => {
    const state = await fileBackupState();
    if (!fileBackupSupported()) return state;
    const s = await db.settings.get("default");
    if (s?.fileBackup === false && !force) return state;
    if (!force && state.at && dayKey(new Date(state.at)) === dayKey()) return state;
    const count = await countRecords();
    if (!count) return state;
    if (!(await fileBackupAllowed())) {
      const next = { ...state, problem: "permission" as const };
      await setMeta(META, next);
      return next;
    }
    const { Filesystem, Directory, Encoding } = await import("@capacitor/filesystem");
    const json = await exportData();
    const write = (path: string) => Filesystem.writeFile({ path, data: json, directory: Directory.Documents, encoding: Encoding.UTF8, recursive: true });
    const next: FileBackupState = { ...state, problem: undefined };
    try {
      const now = new Date().toISOString();
      let path = DAILY;
      let baseline = count;
      if (looksLikeLoss(state.count, count)) {
        const since = state.smallerSince ?? now;
        if (Date.now() - Date.parse(since) < WEEK_MS) {
          path = SMALLER;
          baseline = state.count!;
          next.smallerSince = since;
        } else {
          // A week of a smaller khata: it was meant. Keep the big file aside.
          await Filesystem.copy({ from: DAILY, to: `${BACKUP_FOLDER}/Munshi backup - before ${dayKey()}.json`, directory: Directory.Documents, toDirectory: Directory.Documents }).catch(
            () => undefined,
          );
          next.smallerSince = undefined;
        }
      } else {
        next.smallerSince = undefined;
        if (state.at && weeklyDue(state.weekAt)) {
          // Keep the last good daily file as last week's before replacing it.
          await Filesystem.copy({ from: DAILY, to: WEEKLY, directory: Directory.Documents, toDirectory: Directory.Documents })
            .then(() => (next.weekAt = now))
            .catch(() => undefined);
        }
      }
      // A file made by an earlier install of Munshi can't be replaced (Android
      // 11+): keep it, and write beside it.
      const tries = path === DAILY ? [DAILY, SECOND, `${BACKUP_FOLDER}/Munshi backup ${dayKey()}.json`] : [path];
      let written = "";
      for (const p of tries) {
        try {
          await write(p);
          written = p;
          break;
        } catch (err) {
          if (p === tries[tries.length - 1]) throw err;
        }
      }
      Object.assign(next, { at: now, path: written, count: baseline });
      if (!next.weekAt) next.weekAt = now;
    } catch (err) {
      console.warn("[backup file] not written", err);
      next.problem = "failed";
    }
    await setMeta(META, next);
    return next;
  })().finally(() => {
    running = null;
  });
  return running;
}
