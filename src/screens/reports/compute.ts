/**
 * compute.ts — the numbers behind the Reports screen, as pure functions so
 * they can be tested without a database. Every range is a pair of local
 * calendar days (YYYY-MM-DD, both inclusive).
 */
import type { Expense, Transaction } from "@/types";
import { profitOf } from "@/data/ledger";
import {
  addDaysLocal,
  addMonthsClamped,
  endOfLocalDay,
  isWithin,
  parseLocalDate,
  roundMoney,
  startOfLocalDay,
  sumMoney,
  toLocalDateInput,
} from "@/lib/utils";

export type Period = "month" | "lastmonth" | "year" | "all";
export interface Range {
  start: string;
  end: string;
}

const firstOfMonth = (ymd: string) => `${ymd.slice(0, 7)}-01`;
const lastOfMonth = (ymd: string) => {
  const d = parseLocalDate(firstOfMonth(ymd));
  return toLocalDateInput(new Date(d.getFullYear(), d.getMonth() + 1, 0));
};
const shiftMonths = (ymd: string, n: number) => toLocalDateInput(addMonthsClamped(parseLocalDate(ymd), n));

/** Whole days from a to b (b later → positive). */
export function daysBetween(a: string, b: string): number {
  return Math.round((parseLocalDate(b).getTime() - parseLocalDate(a).getTime()) / 86_400_000);
}

/**
 * The chosen period and the one it is fairly compared with: this month so far
 * against last month up to the same date, a full month against the month
 * before, this year so far against last year to the same date.
 */
export function periodRanges(p: Period, today: string, earliest?: string): { cur: Range; prev: Range | null } {
  switch (p) {
    case "month": {
      const start = firstOfMonth(today);
      const prevStart = shiftMonths(start, -1);
      const prevEnd = shiftMonths(today, -1);
      // shiftMonths clamps 31 Mar → 28 Feb, which stays inside last month.
      return { cur: { start, end: today }, prev: { start: prevStart, end: prevEnd < prevStart ? prevStart : prevEnd } };
    }
    case "lastmonth": {
      const start = shiftMonths(firstOfMonth(today), -1);
      const before = shiftMonths(start, -1);
      return { cur: { start, end: lastOfMonth(start) }, prev: { start: before, end: lastOfMonth(before) } };
    }
    case "year": {
      const y = Number(today.slice(0, 4));
      return {
        cur: { start: `${y}-01-01`, end: today },
        prev: { start: `${y - 1}-01-01`, end: shiftMonths(today, -12) },
      };
    }
    default:
      return { cur: { start: earliest && earliest < today ? earliest : today, end: today }, prev: null };
  }
}

const inRange = (iso: string, r: Range) => isWithin(iso, startOfLocalDay(r.start), endOfLocalDay(r.end));

export interface Totals {
  /** Everything sold: cash bills + udhar (tax left out; old dues left out). */
  revenue: number;
  cashSales: number;
  udharSales: number;
  /** Sales whose cost is known, the cost of those goods, and what is left. */
  costedRevenue: number;
  cogs: number;
  /** Sales without a cost price: their profit cannot be known. */
  uncosted: number;
  expenses: number;
  /** costedRevenue − cogs − expenses. Only meaningful when costedRevenue > 0. */
  profit: number;
  udharGiven: number;
  recovered: number;
  purchases: number;
  supplierPaid: number;
  saleCount: number;
  /** Goods brought back (already taken off revenue and profit). */
  returns: number;
}

export function totals(txns: Transaction[], expenses: Expense[], r: Range): Totals {
  const t = txns.filter((x) => inRange(x.date, r));
  // Returns count as negative sales, so revenue and profit are what was really sold.
  const sales = t.filter((x) => (x.type === "sale" || x.type === "credit" || x.type === "return") && !x.opening);
  const p = sales.map((x) => ({ x, ...profitOf(x) }));
  const revenue = sumMoney(p.map((s) => s.revenue));
  const costed = p.filter((s) => s.known);
  const costedRevenue = sumMoney(costed.map((s) => s.revenue));
  const cogs = sumMoney(costed.map((s) => s.cost));
  const exp = sumMoney(expenses.filter((e) => inRange(e.date, r)).map((e) => e.amount));
  const sumType = (type: Transaction["type"]) => sumMoney(t.filter((x) => x.type === type && !x.opening).map((x) => x.amount));
  return {
    revenue,
    cashSales: sumMoney(p.filter((s) => s.x.type === "sale").map((s) => s.revenue)),
    udharSales: sumMoney(p.filter((s) => s.x.type === "credit").map((s) => s.revenue)),
    costedRevenue,
    cogs,
    uncosted: roundMoney(revenue - costedRevenue),
    expenses: exp,
    profit: roundMoney(costedRevenue - cogs - exp),
    udharGiven: sumType("credit"),
    recovered: sumType("payment"),
    purchases: sumType("purchase"),
    supplierPaid: sumType("supplier_payment"),
    saleCount: sales.filter((x) => x.type !== "return").length,
    returns: sumType("return"),
  };
}

export interface Bucket {
  /** YYYY-MM-DD for days, YYYY-MM for months. */
  key: string;
  value: number;
}

/** Sales per day (ranges up to two months) or per month (longer; last 12). */
export function salesBuckets(txns: Transaction[], r: Range): { unit: "day" | "month"; buckets: Bucket[] } {
  const span = daysBetween(r.start, r.end) + 1;
  const unit = span <= 62 ? "day" : "month";
  const map = new Map<string, number>();
  if (unit === "day") {
    for (let d = r.start; d <= r.end; d = addDaysLocal(d, 1)) map.set(d, 0);
  } else {
    let m = firstOfMonth(r.start);
    const stop = firstOfMonth(r.end);
    while (m <= stop) {
      map.set(m.slice(0, 7), 0);
      m = shiftMonths(m, 1);
    }
  }
  for (const t of txns) {
    if ((t.type !== "sale" && t.type !== "credit" && t.type !== "return") || t.opening || !inRange(t.date, r)) continue;
    const ymd = toLocalDateInput(t.date);
    const key = unit === "day" ? ymd : ymd.slice(0, 7);
    if (map.has(key)) map.set(key, roundMoney(map.get(key)! + profitOf(t).revenue));
  }
  const buckets = [...map.entries()].map(([key, value]) => ({ key, value }));
  return { unit, buckets: unit === "month" ? buckets.slice(-12) : buckets };
}

export interface ItemRow {
  key: string;
  name: string;
  unit: string;
  qty: number;
  revenue: number;
  /** null when no cost price was known for any of its sales. */
  profit: number | null;
}

/**
 * Best-selling items by money taken (line totals before any bill discount).
 * One-time items are grouped by name.
 */
export function topItems(txns: Transaction[], r: Range, limit = 8): ItemRow[] {
  const map = new Map<string, ItemRow>();
  for (const t of txns) {
    if ((t.type !== "sale" && t.type !== "credit" && t.type !== "return") || !t.items?.length || !inRange(t.date, r)) continue;
    const sign = t.type === "return" ? -1 : 1;
    for (const i of t.items) {
      const key = i.productId.startsWith("custom:") ? `n:${i.name.trim().toLowerCase()}` : i.productId;
      const row = map.get(key) ?? { key, name: i.name, unit: i.unit || "pcs", qty: 0, revenue: 0, profit: null };
      const line = sign * roundMoney(i.qty * i.unitPrice);
      row.qty = Math.round((row.qty + sign * i.qty) * 1000) / 1000;
      row.revenue = roundMoney(row.revenue + line);
      if (i.costPrice > 0) row.profit = roundMoney((row.profit ?? 0) + line - sign * i.qty * i.costPrice);
      map.set(key, row);
    }
  }
  return [...map.values()].filter((x) => x.qty > 0).sort((a, b) => b.revenue - a.revenue).slice(0, limit);
}

/** Expenses by category, largest first. */
export function expenseBreakdown(expenses: Expense[], r: Range): { category: string; amount: number }[] {
  const map = new Map<string, number>();
  for (const e of expenses) {
    if (!inRange(e.date, r)) continue;
    const c = e.category || "Other";
    map.set(c, roundMoney((map.get(c) ?? 0) + e.amount));
  }
  return [...map.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
}

export interface SlowPayer {
  id: string;
  name: string;
  balance: number;
  /** Days since they last paid (or since their oldest udhar, if never). */
  days: number;
  neverPaid: boolean;
}

/** Customers who owe money and have not paid anything for `minDays` days. */
export function slowPayers(
  customers: { id: string; name: string; balance: number }[],
  txns: Transaction[],
  today: string,
  minDays = 30,
): SlowPayer[] {
  const lastPaid = new Map<string, string>();
  const firstUdhar = new Map<string, string>();
  for (const t of txns) {
    if (!t.customerId) continue;
    const ymd = toLocalDateInput(t.date);
    if (t.type === "payment") {
      const p = lastPaid.get(t.customerId);
      if (!p || ymd > p) lastPaid.set(t.customerId, ymd);
    } else if (t.type === "credit") {
      const f = firstUdhar.get(t.customerId);
      if (!f || ymd < f) firstUdhar.set(t.customerId, ymd);
    }
  }
  const out: SlowPayer[] = [];
  for (const c of customers) {
    if (c.balance <= 0) continue;
    const ref = lastPaid.get(c.id) ?? firstUdhar.get(c.id);
    if (!ref) continue;
    const days = daysBetween(ref, today);
    if (days >= minDays) out.push({ id: c.id, name: c.name, balance: c.balance, days, neverPaid: !lastPaid.has(c.id) });
  }
  return out.sort((a, b) => b.balance - a.balance);
}

/** Earliest entry date (YYYY-MM-DD) across transactions and expenses. */
export function earliestDay(txns: Transaction[], expenses: Expense[]): string | undefined {
  let min: string | undefined;
  for (const x of [...txns, ...expenses]) {
    const d = toLocalDateInput(x.date);
    if (!min || d < min) min = d;
  }
  return min;
}
