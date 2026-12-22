/**
 * daycash.ts — the galla's opening cash and counted cash for each day.
 * Stored as a synced table so a new phone, a backup or a cleared browser
 * keeps every day's figures (they used to live in device-only localStorage).
 */
import type { DayCash } from "@/types";
import { roundMoney } from "@/lib/utils";
import { db } from "./schema";
import { dayKey } from "./branchState";
import { writeTx, putRecord, nowIso, asRec, ValidationError } from "./core";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function checkDay(day: string): void {
  if (!DAY_RE.test(day)) throw new ValidationError("Bad day");
}

/** Set (or clear, with null) the opening or counted cash of a day. */
export async function setDayCash(day: string, field: "opening" | "counted", amount: number | null): Promise<void> {
  checkDay(day);
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) throw new ValidationError("Bad amount");
  const id = dayKey(day);
  await writeTx(["dayCash"], async () => {
    const now = nowIso();
    const prev = await db.dayCash.get(id);
    const next: DayCash = { ...(prev ?? { id, createdAt: now }), updatedAt: now };
    if (amount === null) delete next[field];
    else next[field] = roundMoney(amount);
    await putRecord("dayCash", asRec(next));
  });
}

/**
 * One-time move of the old localStorage figures ("openingCash:YYYY-MM-DD",
 * "countedCash:YYYY-MM-DD") into the table. A day already in the table wins.
 */
export async function migrateLegacyDayCash(storage: Storage = localStorage): Promise<number> {
  const found = new Map<string, { opening?: number; counted?: number }>();
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    const m = k?.match(/^(openingCash|countedCash):(\d{4}-\d{2}-\d{2})$/);
    if (!k || !m) continue;
    keys.push(k);
    const n = Number(storage.getItem(k));
    if (!Number.isFinite(n) || n < 0) continue;
    const row = found.get(m[2]) ?? {};
    row[m[1] === "openingCash" ? "opening" : "counted"] = roundMoney(n);
    found.set(m[2], row);
  }
  if (keys.length === 0) return 0;
  let moved = 0;
  await writeTx(["dayCash"], async () => {
    for (const [day, v] of found) {
      if (await db.dayCash.get(day)) continue;
      await putRecord("dayCash", asRec({ id: day, ...v, createdAt: nowIso(), updatedAt: nowIso() }));
      moved++;
    }
  });
  for (const k of keys) storage.removeItem(k);
  return moved;
}
