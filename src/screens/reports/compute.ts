/**
 * compute.ts — the numbers behind the Reports screen, as pure functions so
 * they can be tested without a database. Every range is a pair of local
 * calendar days (YYYY-MM-DD, both inclusive).
 */
import type { DayCash, Expense, Product, Transaction, TxnItem } from "@/types";
import { baseQty } from "@/data/inventory";
import { profitOf } from "@/data/ledger";
import { ageBucket, khataStats } from "@/data/khata";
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

export type Period = "today" | "week" | "month" | "lastmonth" | "year" | "all" | "custom";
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

/** Monday of the week `ymd` is in (Pakistan's working week starts Monday). */
export function weekStart(ymd: string): string {
  const dow = parseLocalDate(ymd).getDay(); // 0 = Sunday
  return addDaysLocal(ymd, -((dow + 6) % 7));
}

/**
 * The chosen period and the one it is fairly compared with: this month so far
 * against last month up to the same date, a full month against the month
 * before, this year so far against last year to the same date, this week so
 * far against last week to the same weekday, picked dates against the same
 * number of days just before. Today is not compared: half a day against a
 * whole one only discourages.
 */
export function periodRanges(p: Period, today: string, earliest?: string, custom?: Range): { cur: Range; prev: Range | null } {
  switch (p) {
    case "today":
      return { cur: { start: today, end: today }, prev: null };
    case "week": {
      const start = weekStart(today);
      return { cur: { start, end: today }, prev: { start: addDaysLocal(start, -7), end: addDaysLocal(today, -7) } };
    }
    case "custom": {
      if (!custom) return { cur: { start: today, end: today }, prev: null };
      const [start, end] = custom.start <= custom.end ? [custom.start, custom.end] : [custom.end, custom.start];
      const len = daysBetween(start, end) + 1;
      return { cur: { start, end }, prev: { start: addDaysLocal(start, -len), end: addDaysLocal(start, -1) } };
    }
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
  /** Part of `cogs` taken from today's purchase prices (old lines had none). */
  estimatedCost: number;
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
  returnCount: number;
  /** Sales by how they were paid (before returns; tax left out). */
  byMethod: Record<SaleWay, number>;
  /** Discount given on bills, and sales tax collected (not shop income). */
  discounts: number;
  tax: number;
  /** The single biggest sale. */
  biggestBill: number;
}

export type SaleWay = "cash" | "wallet" | "bank" | "cheque" | "udhar";
export const SALE_WAYS: SaleWay[] = ["cash", "wallet", "bank", "cheque", "udhar"];

/** How a sale was paid: udhar entries go on the khata, the rest by method (missing = cash). */
export function saleWay(t: Transaction): SaleWay {
  if (t.type === "credit") return "udhar";
  return t.method === "wallet" || t.method === "bank" || t.method === "cheque" ? t.method : "cash";
}

/**
 * For a bill line saved without a purchase price: the item's purchase price
 * today (per pack for a pack line), or 0. Profit then counts it as an estimate.
 */
export type CostFill = (i: TxnItem) => number;
export function costFillFrom(products: { id: string; costPrice: number }[]): CostFill {
  const cost = new Map(products.map((p) => [p.id, p.costPrice]));
  return (i) => {
    const c = cost.get(i.productId) ?? 0;
    return c > 0 ? roundMoney(c * (i.pack && i.perPack ? i.perPack : 1)) : 0;
  };
}

export function totals(txns: Transaction[], expenses: Expense[], r: Range, fill?: CostFill): Totals {
  const t = txns.filter((x) => inRange(x.date, r));
  // Returns count as negative sales, so revenue and profit are what was really sold.
  const sales = t.filter((x) => (x.type === "sale" || x.type === "credit" || x.type === "return") && !x.opening);
  const p = sales.map((x) => ({ x, ...profitOf(x, fill) }));
  const revenue = sumMoney(p.map((s) => s.revenue));
  const costed = p.filter((s) => s.known);
  const estimatedCost = sumMoney(costed.map((s) => s.estimated));
  const costedRevenue = sumMoney(costed.map((s) => s.revenue));
  const cogs = sumMoney(costed.map((s) => s.cost));
  const exp = sumMoney(expenses.filter((e) => inRange(e.date, r)).map((e) => e.amount));
  const sumType = (type: Transaction["type"]) => sumMoney(t.filter((x) => x.type === type && !x.opening).map((x) => x.amount));
  const byMethod = { cash: 0, wallet: 0, bank: 0, cheque: 0, udhar: 0 } as Record<SaleWay, number>;
  const sold = p.filter((s) => s.x.type !== "return");
  for (const s of sold) byMethod[saleWay(s.x)] = roundMoney(byMethod[saleWay(s.x)] + s.revenue);
  return {
    revenue,
    cashSales: sumMoney(p.filter((s) => s.x.type === "sale").map((s) => s.revenue)),
    udharSales: sumMoney(p.filter((s) => s.x.type === "credit").map((s) => s.revenue)),
    costedRevenue,
    cogs,
    uncosted: roundMoney(revenue - costedRevenue),
    estimatedCost,
    expenses: exp,
    profit: roundMoney(costedRevenue - cogs - exp),
    udharGiven: sumType("credit"),
    recovered: sumType("payment"),
    purchases: sumType("purchase"),
    supplierPaid: sumType("supplier_payment"),
    saleCount: sold.length,
    returns: sumType("return"),
    returnCount: t.filter((x) => x.type === "return").length,
    byMethod,
    discounts: sumMoney(sold.map((s) => s.x.discount ?? 0)),
    // Tax refunded on goods brought back is no longer owed.
    tax: roundMoney(sumMoney(sold.map((s) => s.x.tax ?? 0)) - sumMoney(t.filter((x) => x.type === "return").map((x) => x.tax ?? 0))),
    biggestBill: sold.reduce((m, s) => Math.max(m, s.revenue), 0),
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
  return itemStats(txns, r).slice(0, limit);
}

export interface ItemStat extends ItemRow {
  /** Product id when it is a product in the list (not a one-time item). */
  productId: string | null;
  /** Money taken on lines whose cost is known, and what those goods cost. */
  costedRevenue: number;
  cost: number;
  /** Sold below the cost price: how much below, in all. 0 when never. */
  belowCost: number;
}

/**
 * Every item sold in the range, largest money first. One-time items are
 * grouped by name. Returns are taken off. Profit is only for lines with a
 * cost price.
 */
export function itemStats(txns: Transaction[], r: Range, fill?: CostFill): ItemStat[] {
  const map = new Map<string, ItemStat>();
  for (const t of txns) {
    if ((t.type !== "sale" && t.type !== "credit" && t.type !== "return") || !t.items?.length || !inRange(t.date, r)) continue;
    const sign = t.type === "return" ? -1 : 1;
    for (const i of t.items) {
      const key = i.productId.startsWith("custom:") ? `n:${i.name.trim().toLowerCase()}` : i.productId;
      const row: ItemStat = map.get(key) ?? {
        key,
        productId: i.productId.startsWith("custom:") ? null : i.productId,
        name: i.name,
        unit: i.unit || "pcs",
        qty: 0,
        revenue: 0,
        profit: null,
        costedRevenue: 0,
        cost: 0,
        belowCost: 0,
      };
      const line = sign * roundMoney(i.qty * i.unitPrice);
      row.qty = Math.round((row.qty + sign * baseQty(i)) * 1000) / 1000;
      row.revenue = roundMoney(row.revenue + line);
      const unitCost = i.costPrice > 0 ? i.costPrice : fill?.(i) ?? 0;
      if (unitCost > 0) {
        const cost = sign * roundMoney(i.qty * unitCost);
        row.profit = roundMoney((row.profit ?? 0) + line - cost);
        row.costedRevenue = roundMoney(row.costedRevenue + line);
        row.cost = roundMoney(row.cost + cost);
        // "Sold below cost" only from the price saved on the bill, never an estimate.
        if (sign > 0 && i.costPrice > 0 && i.unitPrice < i.costPrice) row.belowCost = roundMoney(row.belowCost + i.qty * (i.costPrice - i.unitPrice));
      }
      map.set(key, row);
    }
  }
  return [...map.values()].filter((x) => x.qty > 0).sort((a, b) => b.revenue - a.revenue);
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


// ── Sales: when they happen, how they are paid ──────────────────────────────

const isSale = (t: Transaction) => (t.type === "sale" || t.type === "credit") && !t.opening;

/**
 * The hour a sale was made, or null when it was written on a later day (a
 * back-dated entry has no real time of day).
 */
export function saleHour(t: Transaction): number | null {
  if (!t.createdAt || toLocalDateInput(t.createdAt) !== toLocalDateInput(t.date)) return null;
  return new Date(t.date).getHours();
}

/** Sales money and count per hour of the day (0–23), only for entries with a real time. */
export function salesByHour(txns: Transaction[], r: Range): { hour: number; value: number; count: number }[] {
  const out = Array.from({ length: 24 }, (_, hour) => ({ hour, value: 0, count: 0 }));
  for (const t of txns) {
    if (!isSale(t) || !inRange(t.date, r)) continue;
    const h = saleHour(t);
    if (h === null) continue;
    out[h].value = roundMoney(out[h].value + profitOf(t).revenue);
    out[h].count += 1;
  }
  return out;
}

/**
 * Average sales on each weekday (Monday first): the total for that weekday
 * divided by how many of that weekday the range has (from the first day with
 * any sale, so a new shop is not dragged down by days before it started).
 */
export function salesByWeekday(txns: Transaction[], r: Range): { dow: number; avg: number; total: number; days: number }[] {
  const total = new Array(7).fill(0);
  let first: string | null = null;
  for (const t of txns) {
    if ((!isSale(t) && t.type !== "return") || !inRange(t.date, r)) continue;
    const ymd = toLocalDateInput(t.date);
    if (!first || ymd < first) first = ymd;
    const dow = parseLocalDate(ymd).getDay();
    total[dow] = roundMoney(total[dow] + profitOf(t).revenue);
  }
  const days = new Array(7).fill(0);
  if (first) for (let d = first; d <= r.end; d = addDaysLocal(d, 1)) days[parseLocalDate(d).getDay()] += 1;
  return [1, 2, 3, 4, 5, 6, 0].map((dow) => ({ dow, total: total[dow], days: days[dow], avg: days[dow] ? roundMoney(total[dow] / days[dow]) : 0 }));
}

/**
 * Where money came from and went in the range, whatever the method. Not
 * profit: a supplier paid today may be for goods sold last month.
 */
export function moneyFlow(txns: Transaction[], expenses: Expense[], r: Range) {
  let sales = 0;
  let received = 0;
  let supplierPaid = 0;
  let returnsPaid = 0;
  for (const t of txns) {
    if (t.opening || !inRange(t.date, r)) continue;
    if (t.type === "sale") sales += Math.round(t.amount * 100);
    else if (t.type === "payment") received += Math.round(t.amount * 100);
    else if (t.type === "supplier_payment") supplierPaid += Math.round(t.amount * 100);
    else if (t.type === "return" && !t.toKhata) returnsPaid += Math.round(t.amount * 100);
  }
  const exp = sumMoney(expenses.filter((e) => inRange(e.date, r)).map((e) => e.amount));
  const moneyIn = (sales + received) / 100;
  const moneyOut = roundMoney(exp + (supplierPaid + returnsPaid) / 100);
  return {
    sales: sales / 100,
    received: received / 100,
    expenses: exp,
    supplierPaid: supplierPaid / 100,
    returnsPaid: returnsPaid / 100,
    moneyIn,
    moneyOut,
    net: roundMoney(moneyIn - moneyOut),
  };
}

/**
 * This month so far, spread over the whole month at the same pace. null on
 * the first two days (too little to go on) and when the month is over.
 */
export function monthPace(revenue: number, today: string): { daysGone: number; daysInMonth: number; projected: number } | null {
  const daysGone = Number(today.slice(8, 10));
  const daysInMonth = Number(lastOfMonth(today).slice(8, 10));
  if (daysGone < 3 || daysGone >= daysInMonth || revenue <= 0) return null;
  return { daysGone, daysInMonth, projected: Math.round((revenue / daysGone) * daysInMonth) };
}

/** Galla counts in the range: how many days were counted and what was short / over. */
export function gallaCounts(rows: DayCash[], r: Range, live?: Map<string, number>): { days: number; short: number; over: number; net: number } {
  let days = 0;
  let short = 0;
  let over = 0;
  for (const c of rows) {
    const day = c.id.slice(0, 10); // another branch's row is "YYYY-MM-DD__branch"
    if (day < r.start || day > r.end || typeof c.counted !== "number" || typeof c.countedExpected !== "number") continue;
    days += 1;
    // The difference as the Roznamcha shows it now (entries added later for before the count included).
    const d = Math.round((live?.get(c.id) ?? c.counted - c.countedExpected) * 100);
    if (d < 0) short -= d;
    else over += d;
  }
  return { days, short: short / 100, over: over / 100, net: (over - short) / 100 };
}

// ── Items and stock ─────────────────────────────────────────────────────────

/** Sales per product category (items not in the list go under ""). */
export function categorySales(rows: ItemStat[], products: Product[]): { category: string; revenue: number; profit: number | null }[] {
  const cat = new Map(products.map((p) => [p.id, (p.category || "").trim()]));
  const map = new Map<string, { category: string; revenue: number; profit: number | null }>();
  for (const r of rows) {
    const c = (r.productId && cat.get(r.productId)) || "";
    const row = map.get(c) ?? { category: c, revenue: 0, profit: null };
    row.revenue = roundMoney(row.revenue + r.revenue);
    if (r.profit !== null) row.profit = roundMoney((row.profit ?? 0) + r.profit);
    map.set(c, row);
  }
  return [...map.values()].filter((x) => x.revenue > 0).sort((a, b) => b.revenue - a.revenue);
}

export interface StockWorth {
  /** Active items, and those with something on the shelf. */
  items: number;
  inStock: number;
  /** What the goods on the shelf cost, and what they would sell for. */
  atCost: number;
  atPrice: number;
  /** Items on the shelf with no cost price (left out of atCost). */
  noCost: number;
  low: number;
  out: number;
}

/**
 * The shop counts this item's stock (same rule as the Maal screen). Shops that
 * never count stock have items at 0 or below: they are not "out of stock".
 */
const tracked = (p: Product) => p.stock > 0 || p.minStock > 0 || (p.openingStock ?? 0) > 0;

/** What is on the shelf now. `products` must carry computed stock. */
export function stockWorth(products: Product[]): StockWorth {
  const live = products.filter((p) => p.isActive !== false);
  let atCost = 0;
  let atPrice = 0;
  let noCost = 0;
  let inStock = 0;
  let low = 0;
  let out = 0;
  for (const p of live) {
    if (p.stock <= 0) {
      if (tracked(p)) out += 1;
      continue;
    }
    inStock += 1;
    if (p.minStock > 0 && p.stock <= p.minStock) low += 1;
    atPrice += Math.round(p.stock * p.price * 100);
    if (p.costPrice > 0) atCost += Math.round(p.stock * p.costPrice * 100);
    else noCost += 1;
  }
  return { items: live.length, inStock, atCost: atCost / 100, atPrice: atPrice / 100, noCost, low, out };
}

/** Last day (YYYY-MM-DD) each product was sold, from all entries. */
export function lastSoldMap(txns: Transaction[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const t of txns) {
    if ((t.type !== "sale" && t.type !== "credit") || !t.items) continue;
    const ymd = toLocalDateInput(t.date);
    for (const i of t.items) {
      const prev = m.get(i.productId);
      if (!prev || ymd > prev) m.set(i.productId, ymd);
    }
  }
  return m;
}

export interface StuckItem {
  id: string;
  name: string;
  unit: string;
  stock: number;
  /** Money sitting on the shelf: stock × cost price (sale price when no cost). */
  value: number;
  lastSold: string | null;
  days: number;
}

/**
 * Items on the shelf that have not sold for `minDays` days (or ever, if they
 * have been in the list that long). Most money stuck first.
 */
export function deadStock(products: Product[], txns: Transaction[], today: string, minDays = 60): StuckItem[] {
  const last = lastSoldMap(txns);
  const out: StuckItem[] = [];
  for (const p of products) {
    if (p.isActive === false || p.stock <= 0) continue;
    const sold = last.get(p.id) ?? null;
    const since = sold ?? toLocalDateInput(p.createdAt);
    const days = daysBetween(since, today);
    if (days < minDays) continue;
    out.push({ id: p.id, name: p.name, unit: p.unit, stock: p.stock, value: roundMoney(p.stock * (p.costPrice > 0 ? p.costPrice : p.price)), lastSold: sold, days });
  }
  return out.sort((a, b) => b.value - a.value);
}

export interface RunningOut {
  id: string;
  name: string;
  unit: string;
  stock: number;
  /** Sold per day, on average, over the last `lookback` days. */
  perDay: number;
  /** How many were sold, over how many days (fewer for an item added lately). */
  sold: number;
  days: number;
  /** Days of stock left at that pace (0 = already finished). */
  daysLeft: number;
}

/**
 * Items that sell and will run out within `within` days at their recent pace,
 * or have already run out. Soonest first.
 */
export function runningOut(products: Product[], txns: Transaction[], today: string, lookback = 30, within = 7): RunningOut[] {
  const from = addDaysLocal(today, -(lookback - 1));
  const sold = new Map<string, number>();
  for (const t of txns) {
    const sign = t.type === "sale" || t.type === "credit" ? 1 : t.type === "return" ? -1 : 0;
    if (!sign || !t.items) continue;
    const ymd = toLocalDateInput(t.date);
    if (ymd < from || ymd > today) continue;
    for (const i of t.items) sold.set(i.productId, (sold.get(i.productId) ?? 0) + sign * baseQty(i));
  }
  const out: RunningOut[] = [];
  for (const p of products) {
    if (p.isActive === false || !tracked(p)) continue;
    const qty = sold.get(p.id) ?? 0;
    if (qty <= 0) continue;
    // A product added recently has sold over fewer days.
    const added = toLocalDateInput(p.createdAt);
    const days = Math.max(1, Math.min(lookback, daysBetween(added > from ? added : from, today) + 1));
    const perDay = qty / days;
    const daysLeft = p.stock <= 0 ? 0 : Math.floor(p.stock / perDay);
    if (daysLeft <= within) out.push({ id: p.id, name: p.name, unit: p.unit, stock: p.stock, perDay: Math.round(perDay * 100) / 100, sold: Math.round(qty * 1000) / 1000, days, daysLeft });
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft || b.perDay - a.perDay);
}

// ── Khata ───────────────────────────────────────────────────────────────────

/** Customers by what they bought in the range (bills and udhar). */
export function topCustomers(
  txns: Transaction[],
  r: Range,
  names: Map<string, string>,
  limit = 10,
): { id: string; name: string; bought: number; bills: number; paid: number }[] {
  const map = new Map<string, { id: string; name: string; bought: number; bills: number; paid: number }>();
  for (const t of txns) {
    if (!t.customerId || t.opening || !inRange(t.date, r)) continue;
    const row = map.get(t.customerId) ?? { id: t.customerId, name: names.get(t.customerId) ?? "", bought: 0, bills: 0, paid: 0 };
    if (isSale(t)) {
      row.bought = roundMoney(row.bought + profitOf(t).revenue);
      row.bills += 1;
    } else if (t.type === "return") row.bought = roundMoney(row.bought + profitOf(t).revenue);
    else if (t.type === "payment") row.paid = roundMoney(row.paid + t.amount);
    map.set(t.customerId, row);
  }
  return [...map.values()].filter((x) => x.bought > 0 && x.name).sort((a, b) => b.bought - a.bought).slice(0, limit);
}

/** Goods bought from each supplier in the range, and what was paid them. */
export function supplierTotals(txns: Transaction[], r: Range, names: Map<string, string>): { id: string; name: string; bought: number; paid: number }[] {
  const map = new Map<string, { id: string; name: string; bought: number; paid: number }>();
  for (const t of txns) {
    if (!t.supplierId || t.opening || !inRange(t.date, r)) continue;
    if (t.type !== "purchase" && t.type !== "supplier_payment") continue;
    const row = map.get(t.supplierId) ?? { id: t.supplierId, name: names.get(t.supplierId) ?? "", bought: 0, paid: 0 };
    if (t.type === "purchase") row.bought = roundMoney(row.bought + t.amount);
    else row.paid = roundMoney(row.paid + t.amount);
    map.set(t.supplierId, row);
  }
  return [...map.values()].filter((x) => x.name).sort((a, b) => b.bought - a.bought || b.paid - a.paid);
}

/**
 * What customers owe now, split by how old the money is (oldest udhar is
 * paid off first): up to 30 days, 31–60, 61–90, over 90.
 */
export function udharAges(customers: { id: string; balance: number }[], txns: Transaction[], today: string): { amount: number; people: number }[] {
  const out = [0, 1, 2, 3].map(() => ({ amount: 0, people: 0 }));
  const owing = new Set(customers.filter((c) => c.balance > 0).map((c) => c.id));
  const by = new Map<string, Transaction[]>();
  for (const t of txns) {
    if (!t.customerId || !owing.has(t.customerId)) continue;
    const list = by.get(t.customerId) ?? [];
    list.push(t);
    by.set(t.customerId, list);
  }
  for (const c of customers) {
    if (c.balance <= 0) continue;
    const st = khataStats("c", by.get(c.id) ?? [], 0, "", today);
    // Each unpaid udhar counts in its own age group (old Rs 500 and last week's Rs 20,000 are not both "over 90 days").
    const lots = st.lots.length ? st.lots : [{ date: st.owedSince ?? today, amount: c.balance }];
    const hit = new Set<number>();
    for (const l of lots) {
      const k = ageBucket(daysBetween(l.date ? toLocalDateInput(l.date) : today, today));
      out[k].amount = roundMoney(out[k].amount + l.amount);
      hit.add(k);
    }
    for (const k of hit) out[k].people += 1;
  }
  return out;
}

// ── Expenses ────────────────────────────────────────────────────────────────

/** Expenses by how they were paid. */
export function expenseByMethod(expenses: Expense[], r: Range): { cash: number; wallet: number; bank: number } {
  const out = { cash: 0, wallet: 0, bank: 0 };
  for (const e of expenses) {
    if (!inRange(e.date, r)) continue;
    const k = e.method === "wallet" || e.method === "bank" ? e.method : "cash";
    out[k] = roundMoney(out[k] + e.amount);
  }
  return out;
}

/** The biggest single expenses in the range. */
export function biggestExpenses(expenses: Expense[], r: Range, limit = 5): Expense[] {
  return expenses.filter((e) => inRange(e.date, r)).sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date)).slice(0, limit);
}
