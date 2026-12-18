/**
 * syncStatus.ts — the sync state the screens show (synced, offline, error…).
 * Kept apart from syncService so the first screen can read it without
 * downloading Firebase; syncService writes to it once it has loaded.
 */

export type SyncPhase =
  | "signed_out"
  | "starting"
  | "syncing"
  | "synced"
  | "offline"
  | "error"
  /** The cloud asks for a newer app: sync is paused, local data is untouched. */
  | "update_required";

export interface SyncStatus {
  phase: SyncPhase;
  uid: string | null;
  lastSyncedAt: number | null;
  error: string | null;
}

let status: SyncStatus = { phase: "signed_out", uid: null, lastSyncedAt: null, error: null };
const listeners = new Set<(s: SyncStatus) => void>();

export function setSyncStatus(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  listeners.forEach((l) => l(status));
}

export function getSyncStatus(): SyncStatus {
  return status;
}

export function subscribeSyncStatus(cb: (s: SyncStatus) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
