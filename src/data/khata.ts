/**
 * khata.ts — a person's khata as a whole: how long they have owed, totals,
 * merging two people who are really one, reminders sent, and bringing in a
 * list of people with their old balances.
 */
import { toIntlPhone } from "@/lib/utils";
import { requirePerm } from "./actor";
import type { Customer, Supplier, Transaction } from "@/types";
import { addDaysLocal, roundMoney, toLocalDateInput } from "@/lib/utils";
import { db } from "./schema";
import { writeTx, putRecord, deleteRecord, asRec, nowIso, requireName, ValidationError, addTrash } from "./core";
import { customerDelta } from "./ledger";
import { buildTransaction } from "./transactions";

export type Kind = "c" | "s";

/** How an entry moves a balance: + adds to what is owed, − takes it off. */
export function deltaOf(kind: Kind, t: Transaction): number {
  if (kind === "c") return customerDelta(t);
  if (t.type === "purchase") return t.amount;
  if (t.type === "supplier_payment") return -t.amount;
  return 0;
}

export interface KhataStats {
  /** All udhar given / goods taken, ever. */
  plus: number;
  /** All payments received / made (and returns taken off), ever. */
  minus: number;
  /** The same for this calendar month. */
  monthPlus: number;
  monthMinus: number;
  /** Last money in (customer) / money out (supplier). */
  lastPayment: string | null;
  lastPaymentAmount: number;
  /**
   * Date of the oldest udhar that is still unpaid, counting payments against
   * the oldest udhar first. null when nothing is owed.
   */
  owedSince: string | null;
  balance: number;
  /** What is still unpaid, entry by entry (oldest first): payments count against the oldest udhar. */
  lots: { date: string; amount: number }[];
}

/**
 * Totals and the age of what is owed. `opening` is a supplier's opening
 * balance (customers carry theirs as an entry); `openingDate` is when it
 * started (the person's createdAt).
 */
export function khataStats(kind: Kind, txns: Transaction[], opening = 0, openingDate = "", today = toLocalDateInput()): KhataStats {
  const month = today.slice(0, 7);
  const list = txns.filter((t) => deltaOf(kind, t) !== 0).sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  // Work in paisa so a long khata never drifts.
  const queue: { date: string; left: number }[] = [];
  let pool = 0;
  let plus = 0;
  let minus = 0;
  let monthPlus = 0;
  let monthMinus = 0;
  let lastPayment: string | null = null;
  let lastPaymentAmount = 0;
  const o = Math.round((opening || 0) * 100);
  if (o > 0) queue.push({ date: openingDate, left: o });
  else if (o < 0) pool = -o;
  const settle = () => {
    while (pool > 0 && queue.length) {
      const take = Math.min(pool, queue[0].left);
      queue[0].left -= take;
      pool -= take;
      if (queue[0].left <= 0) queue.shift();
    }
  };
  for (const t of list) {
    const d = Math.round(deltaOf(kind, t) * 100);
    const inMonth = toLocalDateInput(t.date).slice(0, 7) === month;
    if (d > 0) {
      plus += d;
      if (inMonth) monthPlus += d;
      queue.push({ date: t.date, left: d });
    } else {
      minus += -d;
      if (inMonth) monthMinus += -d;
      pool += -d;
      if (t.type !== "return") {
        lastPayment = t.date;
        lastPaymentAmount = -d / 100;
      }
    }
    settle();
  }
  const owed = queue.reduce((s, q) => s + q.left, 0) - pool;
  return {
    plus: plus / 100,
    minus: minus / 100,
    monthPlus: monthPlus / 100,
    monthMinus: monthMinus / 100,
    lastPayment,
    lastPaymentAmount,
    owedSince: owed > 0 && queue.length ? queue[0].date || openingDate || null : null,
    lots: owed > 0 ? queue.filter((q) => q.left > 0).map((q) => ({ date: q.date || openingDate, amount: q.left / 100 })) : [],
    balance: roundMoney(o / 100 + plus / 100 - minus / 100),
  };
}

/** Whole days from a date (ISO or YYYY-MM-DD) to today. */
export function daysSince(date: string | null | undefined, today = toLocalDateInput()): number {
  if (!date) return 0;
  const from = toLocalDateInput(date);
  if (from >= today) return 0;
  let n = 0;
  // Calendar days, not 24-hour blocks (no daylight-saving surprises).
  const [y1, m1, d1] = from.split("-").map(Number);
  const [y2, m2, d2] = today.split("-").map(Number);
  n = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 864e5);
  return Math.max(0, n);
}

export type AgeBucket = 0 | 1 | 2 | 3;
/** 0: up to 30 days, 1: 31–60, 2: 61–90, 3: over 90. */
export function ageBucket(days: number): AgeBucket {
  return days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3;
}

// ── reminders ────────────────────────────────────────────────────────────────

/** Remember when a customer was last reminded (shown in the collection list). */
export async function markReminded(customerId: string, at = nowIso()): Promise<void> {
  await writeTx(["customers"], async () => {
    const c = await db.customers.get(customerId);
    if (!c) return;
    await putRecord("customers", asRec({ ...c, remindedAt: at, updatedAt: nowIso() }));
  });
}

/** Was this reminded today (so "send to the next one" skips them)? */
export const remindedToday = (c: Pick<Customer, "remindedAt">, today = toLocalDateInput()) => !!c.remindedAt && toLocalDateInput(c.remindedAt) === today;

// ── merge ────────────────────────────────────────────────────────────────────

/**
 * Two khatas that are really one person: every entry, kist and cheque of
 * `fromId` moves to `intoId`, then `fromId` is removed. One Recycle-bin entry
 * holds everything as it was, so restoring it undoes the merge.
 */
export async function mergeParties(kind: Kind, fromId: string, intoId: string): Promise<number> {
  requirePerm("delete");
  if (fromId === intoId) throw new ValidationError("Same person", "err_merge_same");
  const table = kind === "c" ? "customers" : "suppliers";
  const field = kind === "c" ? "customerId" : "supplierId";
  let moved = 0;
  await writeTx(["customers", "suppliers", "transactions", "kists", "kistInstallments", "cheques", "trash"], async () => {
    const from = (await db.table(table).get(fromId)) as Customer | Supplier | undefined;
    const into = (await db.table(table).get(intoId)) as Customer | Supplier | undefined;
    if (!from || !into) throw new ValidationError("Not found", "err_not_found");
    const now = nowIso();
    const txns = await db.transactions.where(field).equals(fromId).toArray();
    const kists = kind === "c" ? await db.kists.where("customerId").equals(fromId).toArray() : [];
    const insts = kind === "c" ? await db.kistInstallments.where("customerId").equals(fromId).toArray() : [];
    const pType = kind === "c" ? "customer" : "supplier";
    const cheques = await db.cheques.filter((q) => q.partyId === fromId && (q.partyType ?? pType) === pType).toArray();
    const snapshot = [
      { table, data: asRec(from) },
      { table, data: asRec(into) },
      ...txns.map((t) => ({ table: "transactions", data: asRec(t) })),
      ...kists.map((k) => ({ table: "kists", data: asRec(k) })),
      ...insts.map((i) => ({ table: "kistInstallments", data: asRec(i) })),
      ...cheques.map((q) => ({ table: "cheques", data: asRec(q) })),
    ];
    for (const t of txns) await putRecord("transactions", asRec({ ...t, [field]: intoId, updatedAt: now }));
    for (const k of kists) await putRecord("kists", asRec({ ...k, customerId: intoId, updatedAt: now }));
    for (const i of insts) await putRecord("kistInstallments", asRec({ ...i, customerId: intoId, updatedAt: now }));
    for (const q of cheques) await putRecord("cheques", asRec({ ...q, partyId: intoId, partyName: into.name, updatedAt: now }));
    const merged: Record<string, unknown> = { ...into, updatedAt: now };
    // Keep what the kept khata is missing.
    for (const k of ["phone", "address", "cnic", "email"] as const) if (!(into as unknown as Record<string, unknown>)[k] && (from as unknown as Record<string, unknown>)[k]) merged[k] = (from as unknown as Record<string, unknown>)[k];
    if (from.notes && from.notes !== into.notes) merged.notes = [into.notes, from.notes].filter(Boolean).join("\n").slice(0, 1000);
    if (kind === "s") merged.openingBalance = roundMoney((Number((into as Supplier).openingBalance) || 0) + (Number((from as Supplier).openingBalance) || 0));
    await putRecord(table, merged as never);
    await deleteRecord(table, fromId);
    // Last, so its time is not before the moved entries' (restore checks that).
    await addTrash(kind === "c" ? "customer" : "supplier", `${from.name} → ${into.name}`, snapshot);
    moved = txns.length;
  });
  return moved;
}

// ── bringing in a list ───────────────────────────────────────────────────────

export interface PartyRow {
  name: string;
  phone: string;
  address: string;
  notes: string;
  /** Customer: + they owe (old udhar), − advance. Supplier: + you owe. */
  balance: number;
  creditLimit?: number;
}

/** Last 10 digits: 0300…, +92300… and 92300… are the same number. */
/** The same phone written two ways ("0300-1234567", "+92 300 1234567") gives the same key. */
export const phoneKey = (p: string) => (toIntlPhone(p) ?? p.replace(/\D/g, "")).slice(-10);

/** Rows that are new, and rows that match someone already in the khata (same phone, or same name with no phone). */
export function planPartyImport(rows: PartyRow[], existing: { name: string; phone: string }[]): { add: PartyRow[]; same: PartyRow[] } {
  const phones = new Set(existing.map((e) => phoneKey(e.phone)).filter((k) => k.length >= 7));
  const names = new Set(existing.map((e) => e.name.trim().toLowerCase()));
  const add: PartyRow[] = [];
  const same: PartyRow[] = [];
  for (const r of rows) {
    const k = phoneKey(r.phone);
    const dupe = k.length >= 7 ? phones.has(k) : names.has(r.name.trim().toLowerCase());
    if (dupe) same.push(r);
    else {
      add.push(r);
      if (k.length >= 7) phones.add(k);
      names.add(r.name.trim().toLowerCase());
    }
  }
  return { add, same };
}

/** Add many people at once, each with their old balance. All or nothing. */
export async function importParties(kind: Kind, rows: PartyRow[], openingNote: string): Promise<number> {
  requirePerm("backup");
  const now = nowIso();
  const at = new Date(Date.now() - 1000).toISOString();
  await writeTx(["customers", "suppliers", "transactions"], async () => {
    for (const r of rows) {
      const base = {
        id: crypto.randomUUID(),
        name: requireName(r.name),
        phone: (r.phone ?? "").trim().slice(0, 40),
        address: (r.address ?? "").trim().slice(0, 300),
        notes: (r.notes ?? "").trim().slice(0, 1000),
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      const bal = roundMoney(Number(r.balance) || 0);
      if (kind === "s") {
        await putRecord("suppliers", asRec({ ...base, openingBalance: bal } as Supplier));
        continue;
      }
      const c: Customer = { ...base, cnic: "", email: "", creditLimit: Math.max(0, roundMoney(Number(r.creditLimit) || 0)) };
      await putRecord("customers", asRec(c));
      if (bal !== 0)
        await putRecord(
          "transactions",
          asRec(buildTransaction({ type: bal > 0 ? "credit" : "payment", customerId: c.id, amount: Math.abs(bal), description: openingNote, opening: true, date: at })),
        );
    }
  });
  return rows.length;
}

/** People whose promised day is today or has passed (customers who still owe). */
export function duePromises<T extends { balance: number; promiseDate?: string }>(list: T[], today = toLocalDateInput()): T[] {
  return list.filter((c) => c.balance > 0 && !!c.promiseDate && c.promiseDate <= today);
}

/** The day a promise counts as "soon" (next 3 days), for the collection list. */
export const soonDay = (today = toLocalDateInput()) => addDaysLocal(today, 3);
