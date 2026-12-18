/**
 * syncService.ts — Dexie ⇄ Firestore sync engine.
 *
 * DATA FLOW
 *   UI → db.ts write → (same IndexedDB transaction) record + outbox row
 *   outbox (syncQueue) → flushOutbox() → Firestore batch → outbox row removed
 *   Firestore → onSnapshot listener → applyRemoteDocs() → IndexedDB → UI
 *
 * GUARANTEES
 *   • Nothing in the outbox is ever dropped. A row is removed only after
 *     Firestore confirmed the write AND only if it was not changed meanwhile.
 *   • Saving never waits for the network (the old code awaited setDoc, which
 *     hung the Save button forever on a bad connection).
 *   • Listeners are incremental: each table remembers the newest server
 *     timestamp it has applied (cursor), so app start reads only changes,
 *     not the whole shop history (big cost/speed win on Firestore).
 *   • The first sync of a device runs a FULL reconcile (see data/remote.ts).
 *
 * Firestore layout: users/{uid}/{table}/{recordId}
 *   { ...record, _updatedAt: serverTimestamp, _updatedBy: deviceId, _deleted }
 */
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp,
  Timestamp,
  type DocumentSnapshot,
  type FirestoreError,
} from "firebase/firestore";
import type { User } from "firebase/auth";
import { needsUpdate, type AppConfig } from "./appVersion";
import { logError } from "./errorLog";
export { SYNC_PROTOCOL } from "./appVersion";
import { firestore } from "./firebase";
import {
  db,
  SYNC_TABLES,
  onLocalChange,
  applyRemoteDocs,
  STUCK_AFTER,
  getCursor,
  setCursor,
  linkDevice,
  getLinkedUid,
  markReconciled,
  isReconciled,
  type SyncableTable,
  type SyncQueueItem,
  type RemoteDoc,
} from "./db";

// ── Device id (diagnostics only — echoes are handled by hasPendingWrites) ────

const DEVICE_ID_KEY = "bahi_device_id";
function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return "unknown";
  }
}
export const DEVICE_ID = getDeviceId();

// ── Observable status for the UI ─────────────────────────────────────────────

export type SyncPhase =
  | "signed_out"
  | "starting"
  | "syncing"
  | "synced"
  | "offline"
  | "error"
  /** The cloud asks for a newer app: sync is paused, local data is untouched. */
  | "update_required";

// ── Minimum app version gate ─────────────────────────────────────────────────
//
const APP_CONFIG_DOC = "config/app";
const CONFIG_TIMEOUT_MS = 5_000;

/** Reads config/app; resolves undefined when offline or slow (never blocks). */
async function readAppConfig(): Promise<AppConfig | undefined> {
  try {
    const snap = await Promise.race([
      getDoc(doc(firestore, APP_CONFIG_DOC)),
      new Promise<null>((r) => setTimeout(() => r(null), CONFIG_TIMEOUT_MS)),
    ]);
    return snap?.exists() ? (snap.data() as AppConfig) : undefined;
  } catch {
    return undefined;
  }
}

export interface SyncStatus {
  phase: SyncPhase;
  uid: string | null;
  lastSyncedAt: number | null;
  error: string | null;
}

let status: SyncStatus = { phase: "signed_out", uid: null, lastSyncedAt: null, error: null };
const statusListeners = new Set<(s: SyncStatus) => void>();

function setStatus(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  statusListeners.forEach((l) => l(status));
}

export function getSyncStatus(): SyncStatus {
  return status;
}

export function subscribeSyncStatus(cb: (s: SyncStatus) => void): () => void {
  statusListeners.add(cb);
  return () => statusListeners.delete(cb);
}

// ── State ────────────────────────────────────────────────────────────────────

let currentUid: string | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 5_000;
let inflight: Promise<void> | null = null;
let flushRequested = false;
/** Records whose remote change was skipped because a local change was pending. */
const deferred = new Map<string, { table: SyncableTable; id: string }>();
/** Per-table promise chain so snapshots are applied strictly in order. */
const tableChains = new Map<string, Promise<void>>();

const BATCH_SIZE = 400; // Firestore limit is 500 writes per batch

// ── Outbox flushing ──────────────────────────────────────────────────────────

function isTransient(e: unknown): boolean {
  const code = (e as FirestoreError)?.code;
  return (
    !code ||
    code === "unavailable" ||
    code === "deadline-exceeded" ||
    code === "resource-exhausted" ||
    code === "aborted" ||
    code === "internal" ||
    code === "cancelled" ||
    code === "unauthenticated"
  );
}

function toFirestoreDoc(item: SyncQueueItem): Record<string, unknown> {
  const meta = { _updatedAt: serverTimestamp(), _updatedBy: DEVICE_ID };
  if (item.op === "delete") return { id: item.recordId, _deleted: true, ...meta };
  return { ...item.data, id: item.recordId, _deleted: false, ...meta };
}

/** Remove outbox rows that were sent — unless they changed while in flight. */
async function ackItems(items: SyncQueueItem[]): Promise<void> {
  await db.transaction("rw", db.syncQueue, async () => {
    for (const item of items) {
      const cur = await db.syncQueue.get(item.id);
      if (cur && cur.timestamp === item.timestamp) await db.syncQueue.delete(item.id);
    }
  });
}

async function markFailed(item: SyncQueueItem, e: unknown): Promise<void> {
  await db.transaction("rw", db.syncQueue, async () => {
    const row = await db.syncQueue.get(item.id);
    if (!row || row.timestamp !== item.timestamp) return; // replaced by a newer change
    await db.syncQueue.put({
      ...row,
      retries: (row.retries ?? 0) + 1,
      lastError: String((e as Error)?.message ?? e).slice(0, 300),
    });
  });
}

async function sendBatch(uid: string, items: SyncQueueItem[]): Promise<void> {
  const batch = writeBatch(firestore);
  for (const item of items) {
    const ref = doc(firestore, "users", uid, item.table, item.recordId);
    // A delete only flips the flag (merge): the record's data stays in the
    // cloud, so a mistaken or malicious delete can always be undone. The
    // security rules refuse a "delete" that also changes the data.
    if (item.op === "delete") batch.set(ref, toFirestoreDoc(item), { merge: true });
    else batch.set(ref, toFirestoreDoc(item));
  }
  await batch.commit();
}

async function flushOnce(uid: string): Promise<void> {
  for (;;) {
    if (currentUid !== uid) return;
    const items = (await db.syncQueue.orderBy("timestamp").toArray())
      .filter((i) => (i.retries ?? 0) < STUCK_AFTER)
      .slice(0, BATCH_SIZE);
    if (items.length === 0) break;
    try {
      await sendBatch(uid, items);
      await ackItems(items);
    } catch (e) {
      if (isTransient(e)) throw e;
      // A permanent error: find the bad record(s) by sending one at a time.
      for (const item of items) {
        try {
          await sendBatch(uid, [item]);
          await ackItems([item]);
        } catch (err) {
          if (isTransient(err)) throw err;
          logError(`sync-upload ${item.table}`, err);
          await markFailed(item, err);
        }
      }
    }
  }
  await refetchDeferred(uid);
}

/**
 * Push the outbox to Firestore. Safe to call any time; concurrent calls
 * coalesce into one run. Never throws.
 */
export function flushOutbox(): Promise<void> {
  const uid = currentUid;
  if (!uid) return Promise.resolve();
  if (inflight) {
    flushRequested = true;
    return inflight;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    setStatus({ phase: "offline" });
    return Promise.resolve();
  }
  setStatus({ phase: "syncing" });
  inflight = flushOnce(uid)
    .then(() => {
      retryDelay = 5_000;
      setStatus({ phase: "synced", lastSyncedAt: Date.now(), error: null });
    })
    .catch((e) => {
      const offline = typeof navigator !== "undefined" && !navigator.onLine;
      setStatus({
        phase: offline ? "offline" : "error",
        error: offline ? null : String((e as Error)?.message ?? e),
      });
      scheduleRetry();
    })
    .finally(() => {
      inflight = null;
      if (flushRequested) {
        flushRequested = false;
        void flushOutbox();
      }
    });
  return inflight;
}

function scheduleFlush(delay = 400) {
  if (!currentUid) return;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushOutbox();
  }, delay);
}

function scheduleRetry() {
  if (retryTimer || !currentUid) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flushOutbox();
  }, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 5 * 60_000);
}

/** Let stuck records (permanent errors) be tried again, e.g. after an app update. */
export async function retryStuckItems(): Promise<void> {
  await db.syncQueue.toCollection().modify((r) => {
    r.retries = 0;
  });
  await flushOutbox();
}

// ── Remote → local ───────────────────────────────────────────────────────────

function toRemoteDoc(snap: DocumentSnapshot): RemoteDoc {
  const data = snap.data() ?? {};
  const { _updatedAt: _a, _updatedBy: _b, _deleted, ...rest } = data as Record<string, unknown>;
  return { id: snap.id, deleted: _deleted === true, data: rest };
}

function updatedMillis(snap: DocumentSnapshot): number {
  const ts = snap.get("_updatedAt");
  return ts instanceof Timestamp ? ts.toMillis() : 0;
}

async function processSnapshot(
  uid: string,
  table: SyncableTable,
  snaps: DocumentSnapshot[],
  mode: "full" | "incremental",
): Promise<void> {
  if (currentUid !== uid) return;
  const docs = snaps.map(toRemoteDoc);
  const res = await applyRemoteDocs(table, docs, mode);
  for (const id of res.skippedPending) deferred.set(`${table}__${id}`, { table, id });
  const maxTs = snaps.reduce((m, s) => Math.max(m, updatedMillis(s)), 0);
  if (maxTs > 0) await setCursor(uid, table, maxTs);
  if (mode === "full") await markReconciled(uid, table);
  if (res.queuedForUpload > 0) scheduleFlush(50);
}

// Each table's listener has a generation. When applying a batch fails (e.g.
// storage full), the generation is bumped so batches already queued behind
// it are dropped — they must not move the cursor past the failed one — and
// the listener restarts from the last good cursor after a pause.
const tableGen = new Map<string, number>();
const tableUnsub = new Map<string, () => void>();
const restartTimers = new Map<string, ReturnType<typeof setTimeout>>();
const failedTables = new Set<string>();
const RESTART_DELAY_MS = 15_000;

function enqueueTableWork(uid: string, table: SyncableTable, gen: number, work: () => Promise<void>) {
  const prev = tableChains.get(table) ?? Promise.resolve();
  const next = prev.then(async () => {
    if (tableGen.get(table) !== gen || currentUid !== uid) return; // superseded
    try {
      await work();
    } catch (e) {
      console.warn(`[sync] ${table}: applying remote changes failed`, e);
      logError(`sync-apply ${table}`, e);
      failTable(uid, table, e);
    }
  });
  tableChains.set(table, next);
}

function failTable(uid: string, table: SyncableTable, e: unknown) {
  tableGen.set(table, (tableGen.get(table) ?? 0) + 1);
  tableUnsub.get(table)?.();
  tableUnsub.delete(table);
  failedTables.add(table);
  setStatus({ phase: "error", error: (e as Error)?.message ?? String(e) });
  clearTimeout(restartTimers.get(table));
  restartTimers.set(
    table,
    setTimeout(() => {
      restartTimers.delete(table);
      if (currentUid === uid) void listenTable(uid, table);
    }, RESTART_DELAY_MS),
  );
}

/**
 * Remote changes skipped because a local change was pending: once the outbox
 * is empty for them, read the server copy again so nothing is missed.
 */
async function refetchDeferred(uid: string): Promise<void> {
  for (const [key, { table, id }] of Array.from(deferred.entries())) {
    if (await db.syncQueue.get(key)) continue; // still pending
    deferred.delete(key);
    try {
      const snap = await getDoc(doc(firestore, "users", uid, table, id));
      if (snap.exists() && !snap.metadata.hasPendingWrites) {
        const gen = tableGen.get(table) ?? 0;
        enqueueTableWork(uid, table, gen, () => processSnapshot(uid, table, [snap], "incremental"));
      }
    } catch {
      /* will be corrected by the live listener */
    }
  }
}

async function listenTable(uid: string, table: SyncableTable): Promise<void> {
  tableUnsub.get(table)?.();
  const gen = (tableGen.get(table) ?? 0) + 1;
  tableGen.set(table, gen);
  // Until a full pass has been applied, ignore any cursor and read everything.
  const wasReconciled = await isReconciled(uid, table);
  const cursor = wasReconciled ? await getCursor(uid, table) : null;
  if (currentUid !== uid || tableGen.get(table) !== gen) return;
  const coll = collection(firestore, "users", uid, table);
  // ">=" (not ">") so a write sharing the cursor's timestamp is never missed;
  // re-applying an identical record is a no-op.
  const q = cursor === null ? query(coll) : query(coll, where("_updatedAt", ">=", Timestamp.fromMillis(cursor)));
  // A table is "reconciled" once a full pass has been APPLIED (not just
  // received): if that pass fails, the restart runs it again.
  let reconciled = wasReconciled && cursor !== null;
  // docChanges() is relative to the previous snapshot, including cache-only
  // ones we ignore. After skipping one, take every doc of the next server
  // snapshot (the query only covers changes since the cursor) so nothing that
  // arrived in the skipped snapshot is lost.
  let skippedCache = false;

  const unsub = onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      // Never trust cache-only snapshots: an offline empty cache would look
      // like "the cloud has nothing".
      if (snapshot.metadata.fromCache) {
        skippedCache = true;
        return;
      }
      if (failedTables.delete(table) && failedTables.size === 0 && status.phase === "error") {
        setStatus({ phase: "synced", error: null, lastSyncedAt: Date.now() });
      }
      if (status.phase === "starting") setStatus({ phase: "synced", lastSyncedAt: Date.now() });
      if (!reconciled) {
        reconciled = true;
        const all = snapshot.docs.filter((d) => !d.metadata.hasPendingWrites);
        enqueueTableWork(uid, table, gen, () => processSnapshot(uid, table, all, "full"));
        return;
      }
      const changed = skippedCache
        ? snapshot.docs.filter((d) => !d.metadata.hasPendingWrites)
        : snapshot
            .docChanges()
            .filter((c) => c.type !== "removed" && !c.doc.metadata.hasPendingWrites)
            .map((c) => c.doc);
      skippedCache = false;
      if (changed.length) enqueueTableWork(uid, table, gen, () => processSnapshot(uid, table, changed, "incremental"));
    },
    (error) => {
      // A listener that errored is dead: restart it after a pause.
      console.warn(`[sync] listener error on ${table}:`, error.message);
      logError(`sync-listen ${table}`, error);
      failTable(uid, table, error);
    },
  );
  tableUnsub.set(table, unsub);
}

async function startListeners(uid: string): Promise<void> {
  stopListeners();
  for (const table of SYNC_TABLES) await listenTable(uid, table);
}

function stopListeners() {
  tableUnsub.forEach((u) => u());
  tableUnsub.clear();
  restartTimers.forEach((t) => clearTimeout(t));
  restartTimers.clear();
  failedTables.clear();
  // Invalidate queued work of the old listeners.
  for (const t of SYNC_TABLES) tableGen.set(t, (tableGen.get(t) ?? 0) + 1);
}

/**
 * True when every table of the signed-in account has completed its first
 * full download+upload pass, no table is failing, and nothing is waiting to
 * upload — i.e. the cloud has everything this device has.
 */
export async function isFullySynced(): Promise<boolean> {
  const uid = currentUid;
  if (!uid || failedTables.size > 0) return false;
  for (const t of SYNC_TABLES) if (!(await isReconciled(uid, t))) return false;
  return (await db.syncQueue.count()) === 0;
}

// ── Lifecycle ────────────────────────────────────────────────────────────────

let globalSetupDone = false;
function setupGlobalTriggers() {
  if (globalSetupDone) return;
  globalSetupDone = true;
  onLocalChange(() => scheduleFlush());
  window.addEventListener("online", () => {
    retryDelay = 5_000;
    void flushOutbox();
  });
  window.addEventListener("offline", () => {
    if (currentUid) setStatus({ phase: "offline" });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushOutbox();
    // An app updated in place (web) re-checks the gate when it comes back.
    else if (status.phase === "update_required" && gatedUser) void startSync(gatedUser).catch(() => {});
  });
  // Safety net: retry periodically while there are pending changes.
  setInterval(() => {
    if (!currentUid || inflight) return;
    void db.syncQueue.count().then((n) => {
      if (n > 0) void flushOutbox();
    });
  }, 60_000);
}

/**
 * Called whenever Firebase auth state changes. Starts or stops sync.
 * Throws AccountMismatchError if this device holds another account's data
 * (the caller must sign the user out).
 */
let starting: { uid: string; promise: Promise<void> } | null = null;

export function startSync(user: User | null): Promise<void> {
  setupGlobalTriggers();
  if (!user) {
    starting = null;
    stopSync();
    return Promise.resolve();
  }
  if (currentUid === user.uid) return Promise.resolve();
  // The auth listener and the sign-in dialog may both call this: share one run.
  if (starting?.uid === user.uid) return starting.promise;
  const promise = doStartSync(user).finally(() => {
    if (starting?.promise === promise) starting = null;
  });
  starting = { uid: user.uid, promise };
  return promise;
}

let configUnsub: (() => void) | null = null;
/** Read through a function so TypeScript doesn't narrow across awaits. */
const gateClosed = () => status.phase === "update_required";
let gatedUser: User | null = null;

function blockForUpdate(user: User, cfg: AppConfig | undefined) {
  gatedUser = user;
  currentUid = null;
  stopListeners();
  setStatus({
    phase: "update_required",
    uid: user.uid,
    // Empty means "show the app's own translated message".
    error: cfg?.updateMessage || "",
  });
}

/** Watches config/app while signed in, so a raised minimum stops sync at once. */
function watchAppConfig(user: User) {
  configUnsub?.();
  configUnsub = onSnapshot(
    doc(firestore, APP_CONFIG_DOC),
    (snap) => {
      const cfg = snap.exists() ? (snap.data() as AppConfig) : undefined;
      if (needsUpdate(cfg)) {
        if (status.phase !== "update_required") blockForUpdate(user, cfg);
      } else if (status.phase === "update_required" && gatedUser?.uid === user.uid) {
        // Minimum lowered again (e.g. a mistaken bump): resume.
        gatedUser = null;
        void startSync(user).catch(() => {});
      }
    },
    () => {
      /* offline / no access — keep the last decision */
    },
  );
}

async function doStartSync(user: User): Promise<void> {
  setStatus({ phase: "starting", uid: user.uid, error: null });
  const cfg = await readAppConfig();
  watchAppConfig(user);
  if (needsUpdate(cfg)) {
    blockForUpdate(user, cfg);
    return;
  }
  gatedUser = null;
  try {
    // Covers users who were signed in by an older app version (no link stored yet).
    await linkDevice(user.uid);
    if (gateClosed()) return; // gate closed meanwhile
    currentUid = user.uid;
    await startListeners(user.uid);
    if (gateClosed()) {
      currentUid = null;
      stopListeners();
      return;
    }
  } catch (err) {
    currentUid = null;
    stopListeners();
    setStatus({ phase: "error", uid: null, error: err instanceof Error ? err.message : String(err) });
    throw err;
  }
  void flushOutbox();
}

export function stopSync(): void {
  configUnsub?.();
  configUnsub = null;
  gatedUser = null;
  currentUid = null;
  stopListeners();
  deferred.clear();
  if (flushTimer) clearTimeout(flushTimer);
  if (retryTimer) clearTimeout(retryTimer);
  flushTimer = retryTimer = null;
  setStatus({ phase: "signed_out", uid: null, error: null });
}

/** Wait until the outbox is empty (or `timeoutMs` passes). Returns true if empty. */
export async function waitForOutboxEmpty(timeoutMs = 20_000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if ((await db.syncQueue.count()) === 0) return true;
    // A commit can hang without internet: never wait past the deadline.
    await Promise.race([flushOutbox(), new Promise((r) => setTimeout(r, Math.max(0, end - Date.now())))]);
    if ((await db.syncQueue.count()) === 0) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return (await db.syncQueue.count()) === 0;
}

export { getLinkedUid };
