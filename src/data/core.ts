/**
 * core.ts — write primitives shared by every domain module.
 *
 * RULES
 * 1. Multi-record operations run in ONE writeTx → all-or-nothing.
 * 2. Inside writeTx only await Dexie promises (no fetch/Firebase/import()/timers),
 *    otherwise IndexedDB auto-commits the transaction early.
 * 3. putRecord/deleteRecord also write to the outbox (syncQueue) when the
 *    device is linked to a cloud account, in the same transaction.
 */
import type { TrashEntry } from "@/types";
import type { TrKey, TrVars } from "@/lib/tr";
import { roundMoney, MAX_AMOUNT } from "@/lib/utils";
import { db, type SyncableTable, type AnyRecord } from "./schema";

// ── Change notification (lets syncService flush without a circular import) ──

type ChangeListener = () => void;
const changeListeners = new Set<ChangeListener>();

export function onLocalChange(cb: ChangeListener): () => void {
  changeListeners.add(cb);
  return () => changeListeners.delete(cb);
}

function notifyChange() {
  changeListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      /* listeners must never break a write */
    }
  });
}


// ── Low-level write helpers (must run inside writeTx) ────────────────────────

const BASE_TX_TABLES = ["syncQueue", "meta"];

/** Run `fn` atomically over `tables` (+ the outbox tables). */
export async function writeTx<T>(tables: string[], fn: () => Promise<T>): Promise<T> {
  const scope = Array.from(new Set([...tables, ...BASE_TX_TABLES]));
  const result = await db.transaction("rw", scope, fn);
  notifyChange();
  return result;
}

let lastQueueTs = 0;
function nextQueueTs(): number {
  lastQueueTs = Math.max(Date.now(), lastQueueTs + 1);
  return lastQueueTs;
}

/** Firestore rejects `undefined`; IndexedDB keeps it as a key. Strip it. */
export function stripUndefined<T extends object>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      out[k] = v.map((x) =>
        x && typeof x === "object" && !Array.isArray(x)
          ? stripUndefined(x as Record<string, unknown>)
          : x,
      );
    } else if (v && typeof v === "object" && !(v instanceof Date)) {
      out[k] = stripUndefined(v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out as T;
}

export async function getLinkedUid(): Promise<string | null> {
  const row = await db.meta.get("linkedUid");
  return typeof row?.value === "string" ? row.value : null;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

export async function getMeta<T = unknown>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}

/** Add a record to the outbox. Must run inside a writeTx / transaction including syncQueue + meta. */
export async function enqueue(table: string, id: string, op: "put" | "delete", data: AnyRecord) {
  if (!(await getLinkedUid())) return; // not linked → nothing to sync
  await db.syncQueue.put({
    id: `${table}__${id}`,
    table,
    recordId: id,
    data: op === "put" ? data : { id },
    op,
    timestamp: nextQueueTs(),
    retries: 0,
  });
}

export async function putRecord(table: SyncableTable, record: AnyRecord): Promise<void> {
  const clean = stripUndefined(record);
  await db.table(table).put(clean);
  await enqueue(table, clean.id, "put", clean);
}

export async function deleteRecord(table: SyncableTable, id: string): Promise<void> {
  await db.table(table).delete(id);
  await enqueue(table, id, "delete", { id });
}

export const nowIso = () => new Date().toISOString();
export const asRec = <T>(x: T) => x as unknown as AnyRecord;


// ── Validation helpers ───────────────────────────────────────────────────────

/**
 * A mistake the person can fix. `key` names the bilingual message shown to
 * them; `message` stays English for logs and tests.
 */
export class ValidationError extends Error {
  constructor(
    message: string,
    public key?: TrKey,
    public vars?: TrVars,
  ) {
    super(message);
    this.name = "ValidationError";
  }
}

export function requireAmount(n: unknown, label = "Amount"): number {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) throw new ValidationError(`${label} must be greater than 0`, "err_amount_zero");
  if (v > MAX_AMOUNT) throw new ValidationError(`${label} is too large`, "err_amount_big");
  return roundMoney(v);
}

export function nonNegative(n: unknown): number {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? roundMoney(v) : 0;
}

export function roundQty(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function validIso(d: unknown): string {
  if (typeof d === "string" && !Number.isNaN(new Date(d).getTime())) return d;
  return nowIso();
}

export function requireName(name: unknown): string {
  const s = String(name ?? "").trim();
  if (!s) throw new ValidationError("Name is required", "err_name_required");
  return s.slice(0, 120);
}


// ── Recycle Bin entries ──────────────────────────────────────────────────────

/** Store deleted records so they can be restored. Call inside writeTx incl. "trash". */
export async function addTrash(
  kind: TrashEntry["kind"],
  label: string,
  records: TrashEntry["records"],
): Promise<void> {
  await db.trash.put({
    id: crypto.randomUUID(),
    kind,
    label: label.slice(0, 120),
    deletedAt: nowIso(),
    records,
  });
}
