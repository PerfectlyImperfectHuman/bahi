/**
 * galla.ts — the cash drawer, day by day.
 *
 * A day's galla starts with its opening cash, gains cash sales, cash received
 * on khata and cash put in, and loses cash expenses, cash paid to suppliers,
 * cash refunds and cash taken out. Wallet, bank and cheque money never enters
 * the galla.
 *
 * Tomorrow starts with what today ends with: the counted cash (corrected for
 * anything entered after the count), or the expected cash if nobody counted.
 * A day's opening cash set by hand always wins. Before the first day with an
 * opening or a count, the galla starts at 0.
 */
import { requirePerm } from "./actor";
import { branchStamp, dayKey, getBranch, inBranch, MAIN_BRANCH, splitDayKey } from "./branchState";
import type { CashMove, DayCash, Expense, PaymentMethod, Transaction } from "@/types";
import { addDaysLocal, isWithin, roundMoney, startOfLocalDay, endOfLocalDay, sumMoney, toLocalDateInput } from "@/lib/utils";
import { db } from "./schema";
import { addTrash, asRec, deleteRecord, nowIso, putRecord, requireAmount, validIso, ValidationError, writeTx } from "./core";
import { profitOf, summarizeDay } from "./ledger";

/** How many past days the Roznamcha shows. */
export const CARRY_DAYS = 62;
/** How far back the carried galla is followed to the last typed opening or count. */
const MAX_BOOK_DAYS = 1100;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const inDay = (iso: string, ymd: string) => isWithin(iso, startOfLocalDay(ymd), endOfLocalDay(ymd));
const nonCash = (m: string | undefined) => m !== undefined && m !== "cash";

// ── One day's money ─────────────────────────────────────────────────────────

export interface DayFlows {
  /** Cash sales (wallet/bank sales left out). */
  sales: number;
  /** Cash received on khata. */
  received: number;
  /** Cash put into the galla (change, from home). */
  added: number;
  /** Expenses paid from the galla. */
  expenses: number;
  /** Cash paid to suppliers. */
  suppliers: number;
  /** Cash refunds for returned goods. */
  returns: number;
  /** Cash taken out (home, bank deposit). */
  takenOut: number;
  cashIn: number;
  cashOut: number;
  /** All sales (cash, wallet, bank), all expenses and udhar given, for the day's totals. */
  totalSales: number;
  totalExpenses: number;
  udharGiven: number;
  /** Anything written that day at all. */
  entries: number;
}

export function dayFlows(ymd: string, txns: Transaction[], expenses: Expense[], moves: CashMove[]): DayFlows {
  const s = summarizeDay(ymd, txns, expenses);
  const nonCashPaymentsIn = sumMoney(txns.filter((t) => t.type === "payment" && !t.opening && nonCash(t.method) && inDay(t.date, ymd)).map((t) => t.amount));
  const dayMoves = moves.filter((m) => inDay(m.date, ymd));
  const sales = roundMoney(s.cashSales - s.nonCashSales);
  const received = roundMoney(s.paymentsReceived - nonCashPaymentsIn);
  const added = sumMoney(dayMoves.filter((m) => m.direction === "in").map((m) => m.amount));
  const exp = roundMoney(s.expenses - s.nonCashExpenses);
  const suppliers = roundMoney(s.supplierPayments - s.nonCashPaid);
  const returns = s.cashReturns;
  const takenOut = sumMoney(dayMoves.filter((m) => m.direction === "out").map((m) => m.amount));
  return {
    sales,
    received,
    added,
    expenses: exp,
    suppliers,
    returns,
    takenOut,
    cashIn: roundMoney(sales + received + added),
    cashOut: roundMoney(exp + suppliers + returns + takenOut),
    totalSales: s.cashSales,
    totalExpenses: s.expenses,
    udharGiven: s.creditGiven,
    entries: txns.filter((t) => inDay(t.date, ymd) && !t.opening).length + s.expenseCount + dayMoves.length,
  };
}

export type MethodKey = Exclude<PaymentMethod, "cash">;

/** Money that moved outside the galla: JazzCash/Easypaisa, bank, cheque. */
export function methodTotals(ymd: string, txns: Transaction[], expenses: Expense[]): Record<MethodKey, { in: number; out: number }> {
  const out: Record<MethodKey, { in: number; out: number }> = { wallet: { in: 0, out: 0 }, bank: { in: 0, out: 0 }, cheque: { in: 0, out: 0 } };
  const add = (m: string | undefined, dir: "in" | "out", amount: number) => {
    if (m !== "wallet" && m !== "bank" && m !== "cheque") return;
    out[m][dir] = roundMoney(out[m][dir] + amount);
  };
  for (const t of txns) {
    if (t.opening || !inDay(t.date, ymd)) continue;
    if (t.type === "sale" || t.type === "payment") add(t.method, "in", t.amount);
    else if (t.type === "supplier_payment" || (t.type === "return" && !t.toKhata)) add(t.method, "out", t.amount);
  }
  for (const e of expenses) if (inDay(e.date, ymd)) add(e.method, "out", e.amount);
  return out;
}

/** Profit on goods sold in the day. Entries without cost prices can't be counted; `unknown` says how many. */
export function dayProfit(ymd: string, txns: Transaction[]): { profit: number; revenue: number; unknown: number } {
  let profit = 0;
  let revenue = 0;
  let unknown = 0;
  for (const t of txns) {
    if (!inDay(t.date, ymd)) continue;
    if (t.type !== "sale" && t.type !== "credit" && t.type !== "return") continue;
    if (t.opening) continue;
    const p = profitOf(t);
    if (!p.known) {
      unknown++;
      continue;
    }
    profit += Math.round((p.revenue - p.cost) * 100);
    revenue += Math.round(p.revenue * 100);
  }
  return { profit: profit / 100, revenue: revenue / 100, unknown };
}

// ── The galla carried from day to day ───────────────────────────────────────

export interface GallaDay {
  date: string;
  opening: number;
  /** set: typed in for this day. carried: the day before's close. none: no earlier figure (0). */
  openingFrom: "set" | "carried" | "none";
  flows: DayFlows;
  /** What should be in the galla now. */
  expected: number;
  counted: number | null;
  /** counted − expected at the time of the count; + over, − short. */
  diff: number | null;
  /** What tomorrow starts with. */
  close: number;
}

/**
 * Every day from `from` to `to` (inclusive), each opening with the day
 * before's close. Pass all entries in that range (and the day-cash rows).
 */
export function gallaBook(
  from: string,
  to: string,
  txns: Transaction[],
  expenses: Expense[],
  moves: CashMove[],
  cash: (DayCash | undefined)[],
): GallaDay[] {
  const byDay = new Map<string, DayCash>();
  for (const c of cash) if (c) byDay.set(splitDayKey(c.id).day, c);
  // Group once so a long range stays fast.
  const group = <T extends { date: string }>(list: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of list) {
      const d = toLocalDateInput(x.date);
      const arr = m.get(d);
      if (arr) arr.push(x);
      else m.set(d, [x]);
    }
    return m;
  };
  const tBy = group(txns);
  const eBy = group(expenses);
  const mBy = group(moves);

  const out: GallaDay[] = [];
  let prev: GallaDay | null = null;
  for (let d = from; d <= to; d = addDaysLocal(d, 1)) {
    const c = byDay.get(d);
    const flows = dayFlows(d, tBy.get(d) ?? [], eBy.get(d) ?? [], mBy.get(d) ?? []);
    let opening = 0;
    let openingFrom: GallaDay["openingFrom"] = "none";
    if (c?.opening !== undefined) {
      opening = c.opening;
      openingFrom = "set";
    } else if (prev && prev.openingFrom !== "none") {
      opening = prev.close;
      openingFrom = "carried";
    } else if (prev && prev.counted !== null) {
      opening = prev.close;
      openingFrom = "carried";
    }
    const expected = roundMoney(opening + flows.cashIn - flows.cashOut);
    const counted = c?.counted ?? null;
    let diff: number | null = null;
    if (counted !== null) {
      if (c?.countedAt) {
        // Compare the count with what was written up to the moment of counting. An entry
        // added later but dated before the count (a forgotten expense, a staff sale that
        // synced late, a corrected amount) changes the difference, not the cash after it.
        const at = c.countedAt;
        const before = <T extends { date: string }>(l: T[] | undefined) => (l ?? []).filter((x) => x.date <= at);
        const f = dayFlows(d, before(tBy.get(d)), before(eBy.get(d)), before(mBy.get(d)));
        diff = roundMoney(counted - roundMoney(opening + f.cashIn - f.cashOut));
      } else diff = roundMoney(counted - (c?.countedExpected ?? expected));
    }
    const close = Math.max(0, roundMoney(expected + (diff ?? 0)));
    const day: GallaDay = { date: d, opening, openingFrom, flows, expected, counted, diff, close };
    out.push(day);
    prev = day;
    if (out.length > MAX_BOOK_DAYS) break;
  }
  return out;
}

/**
 * Everything the Roznamcha needs for `ymd` and the days before it, read
 * through the date indexes. With Pro branches, only this phone's branch:
 * each branch has its own galla.
 */
export async function loadGalla(ymd: string, days = CARRY_DAYS, branch: string | null = getBranch()) {
  if (!DAY_RE.test(ymd)) throw new ValidationError("Bad day");
  const shownFrom = addDaysLocal(ymd, -days);
  // The cash carried in starts at the last typed opening or count, even if that was long ago
  // (many shops type the opening once and never count): follow the book back to it.
  const mainId = (branch ?? MAIN_BRANCH) === MAIN_BRANCH;
  const anchor = await db.dayCash
    .where("id")
    .below(shownFrom)
    .reverse()
    .filter((c) => (mainId ? !c.id.includes("__") : c.id.endsWith(`__${branch}`)) && (c.opening !== undefined || c.counted !== undefined))
    .first();
  const oldest = addDaysLocal(ymd, -MAX_BOOK_DAYS);
  const anchorDay = anchor ? splitDayKey(anchor.id).day : null;
  const from = anchorDay && anchorDay < shownFrom ? (anchorDay > oldest ? anchorDay : oldest) : shownFrom;
  // Padded a day each side so entries saved with an offset are still caught.
  const lo = startOfLocalDay(addDaysLocal(from, -1)).toISOString();
  const hi = endOfLocalDay(addDaysLocal(ymd, 1)).toISOString();
  const ids: string[] = [];
  for (let d = from; d <= ymd; d = addDaysLocal(d, 1)) ids.push(dayKey(d, branch));
  let [txns, expenses, moves, cash] = await Promise.all([
    db.transactions.where("date").between(lo, hi, true, true).toArray(),
    db.expenses.where("date").between(lo, hi, true, true).toArray(),
    db.cashMoves.where("date").between(lo, hi, true, true).toArray(),
    db.dayCash.bulkGet(ids),
  ]);
  if (branch) {
    const mine = inBranch(branch);
    txns = txns.filter(mine);
    expenses = expenses.filter(mine);
    moves = moves.filter(mine);
  }
  const book = gallaBook(from, ymd, txns, expenses, moves, cash);
  if (from === shownFrom) return { from, txns, expenses, moves, cash, book };
  // Only the shown days go back to the screen; the older ones were needed for the carry.
  const lo2 = startOfLocalDay(addDaysLocal(shownFrom, -1)).toISOString();
  const recent = <T extends { date: string }>(l: T[]) => l.filter((x) => x.date >= lo2);
  return {
    from: shownFrom,
    txns: recent(txns),
    expenses: recent(expenses),
    moves: recent(moves),
    cash: cash.slice(-(days + 1)),
    book: book.slice(-(days + 1)),
  };
}

// ── Writes ──────────────────────────────────────────────────────────────────

/** Save a count of the galla (null clears it). `expected` is what the galla should hold right now. */
export async function setDayCount(day: string, counted: number | null, expected: number, notes = ""): Promise<void> {
  if (!DAY_RE.test(day)) throw new ValidationError("Bad day");
  if (counted !== null && (!Number.isFinite(counted) || counted < 0)) throw new ValidationError("Bad amount");
  const id = dayKey(day);
  await writeTx(["dayCash"], async () => {
    const now = nowIso();
    const prev = await db.dayCash.get(id);
    const next: DayCash = { ...(prev ?? { id, createdAt: now }), updatedAt: now };
    if (counted === null) {
      delete next.counted;
      delete next.countedExpected;
      delete next.countedAt;
      delete next.countNotes;
    } else {
      next.counted = roundMoney(counted);
      next.countedExpected = roundMoney(expected);
      next.countedAt = now;
      if (notes) next.countNotes = notes.slice(0, 200);
      else delete next.countNotes;
    }
    await putRecord("dayCash", asRec(next));
  });
}

export async function addCashMove(m: { direction: "in" | "out"; amount: number; note: string; date: string }): Promise<CashMove> {
  requirePerm("cashOut");
  if (m.direction !== "in" && m.direction !== "out") throw new ValidationError("Bad direction");
  const now = nowIso();
  const n: CashMove = {
    id: crypto.randomUUID(),
    date: validIso(m.date),
    direction: m.direction,
    amount: requireAmount(m.amount),
    note: (m.note ?? "").trim().slice(0, 300),
    ...branchStamp(),
    createdAt: now,
    updatedAt: now,
  };
  await writeTx(["cashMoves"], () => putRecord("cashMoves", asRec(n)));
  return n;
}

export async function updateCashMove(id: string, u: { amount?: number; note?: string; direction?: "in" | "out" }): Promise<void> {
  requirePerm("cashOut");
  await writeTx(["cashMoves"], async () => {
    const m = await db.cashMoves.get(id);
    if (!m) throw new ValidationError("Entry not found", "err_not_found");
    const next: CashMove = {
      ...m,
      amount: u.amount !== undefined ? requireAmount(u.amount) : m.amount,
      note: u.note !== undefined ? u.note.trim().slice(0, 300) : m.note,
      direction: u.direction ?? m.direction,
      updatedAt: nowIso(),
    };
    await putRecord("cashMoves", asRec(next));
  });
}

export async function deleteCashMove(id: string): Promise<void> {
  requirePerm("delete");
  await writeTx(["cashMoves", "trash"], async () => {
    const m = await db.cashMoves.get(id);
    if (!m) return;
    await addTrash("cash", `${m.direction === "out" ? "−" : "+"}${m.amount} ${m.note}`.trim(), [{ table: "cashMoves", data: asRec(m) }]);
    await deleteRecord("cashMoves", id);
  });
}

// ── Counting notes ──────────────────────────────────────────────────────────

/** Pakistani notes, largest first. Coins are typed as one amount. */
export const NOTES = [5000, 1000, 500, 100, 50, 20, 10] as const;

export function notesTotal(counts: Partial<Record<number, number>>, coins = 0): number {
  let t = Math.round((Number(coins) || 0) * 100);
  for (const n of NOTES) t += n * 100 * Math.max(0, Math.floor(Number(counts[n]) || 0));
  return t / 100;
}

/** "5000x2,1000x3,coins=120" — short enough to keep with the day. */
export function notesText(counts: Partial<Record<number, number>>, coins = 0): string {
  const parts = NOTES.filter((n) => (counts[n] ?? 0) > 0).map((n) => `${n}x${Math.floor(counts[n] ?? 0)}`);
  if (coins > 0) parts.push(`coins=${roundMoney(coins)}`);
  return parts.join(",");
}

export function parseNotes(s: string | undefined): { counts: Partial<Record<number, number>>; coins: number } {
  const counts: Partial<Record<number, number>> = {};
  let coins = 0;
  for (const p of (s ?? "").split(",")) {
    const m = /^(\d+)x(\d+)$/.exec(p.trim());
    if (m && (NOTES as readonly number[]).includes(Number(m[1]))) counts[Number(m[1])] = Number(m[2]);
    const c = /^coins=([\d.]+)$/.exec(p.trim());
    if (c) coins = Number(c[1]) || 0;
  }
  return { counts, coins };
}

/** Most used expenses lately, to fill in with one tap ("Chai · Rs. 200"). */
export async function frequentExpenses(limit = 6): Promise<{ note: string; category: string; amount: number; method?: Expense["method"] }[]> {
  const since = new Date(Date.now() - 45 * 86_400_000).toISOString();
  const recent = await db.expenses.where("date").above(since).toArray();
  const by = new Map<string, { note: string; category: string; amount: number; method?: Expense["method"]; n: number; last: string }>();
  for (const e of recent) {
    const key = `${e.category}|${e.note.trim().toLowerCase()}|${e.amount}`;
    const hit = by.get(key);
    if (hit) {
      hit.n++;
      if (e.date > hit.last) hit.last = e.date;
    } else by.set(key, { note: e.note.trim(), category: e.category, amount: e.amount, method: e.method, n: 1, last: e.date });
  }
  return [...by.values()]
    .filter((x) => x.n >= 2)
    .sort((a, b) => b.n - a.n || b.last.localeCompare(a.last))
    .slice(0, limit)
    .map(({ note, category, amount, method }) => ({ note, category, amount, method }));
}
