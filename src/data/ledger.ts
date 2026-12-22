/**
 * ledger.ts — balances, profit and day summaries. PURE functions over records:
 * every page computes money the same way by calling these.
 */
import type { DailySummary, Expense, Transaction, TransactionType, TxnItem } from "@/types";
import { roundMoney, sumMoney, startOfLocalDay, endOfLocalDay, isWithin, todayLocal, addDaysLocal } from "@/lib/utils";
import { db } from "./schema";
import { withComputedStock, isLowStock } from "./inventory";

// ── Balances (single source of truth — every page must use these) ───────────

/** How an entry moves a customer's balance (+ they owe more, − they owe less). */
export function customerDelta(t: Transaction): number {
  if (t.type === "credit") return t.amount;
  if (t.type === "payment") return -t.amount;
  if (t.type === "return" && t.toKhata) return -t.amount;
  return 0;
}

/** Customer balance: positive = customer owes the shop; negative = advance. */
export function customerBalanceOf(txns: Transaction[]): number {
  let cents = 0;
  for (const t of txns) cents += Math.round(customerDelta(t) * 100);
  return cents / 100;
}

/**
 * Balance per customer id from a list of all transactions. Pass the ids of
 * existing customers to leave out entries of removed customers.
 */
export function customerBalanceMap(txns: Transaction[], customerIds?: Set<string>): Map<string, number> {
  const cents = new Map<string, number>();
  for (const t of txns) {
    if (!t.customerId) continue;
    if (customerIds && !customerIds.has(t.customerId)) continue;
    const delta = customerDelta(t);
    if (!delta) continue;
    cents.set(t.customerId, (cents.get(t.customerId) ?? 0) + Math.round(delta * 100));
  }
  const out = new Map<string, number>();
  cents.forEach((v, k) => out.set(k, v / 100));
  return out;
}

/** Supplier balance: positive = shop owes the supplier. */
export function supplierBalanceOf(opening: number, txns: Transaction[]): number {
  let cents = Math.round((opening || 0) * 100);
  for (const t of txns) {
    if (t.type === "purchase") cents += Math.round(t.amount * 100);
    else if (t.type === "supplier_payment") cents -= Math.round(t.amount * 100);
  }
  return cents / 100;
}

/** Does this transaction belong in the customer's udhar ledger? */
export function affectsCustomerBalance(t: Transaction): boolean {
  return t.type === "credit" || t.type === "payment" || (t.type === "return" && !!t.toKhata);
}


// ── Aggregates ───────────────────────────────────────────────────────────────

export async function getDashboardStats() {
  const [customers, transactions, rawProducts, suppliers, adjustments] = await Promise.all([
    db.customers.toArray(),
    db.transactions.toArray(),
    db.products.toArray(),
    db.suppliers.toArray(),
    db.stockAdjustments.toArray(),
  ]);
  const products = withComputedStock(rawProducts, transactions, adjustments);

  const balances = customerBalanceMap(transactions, new Set(customers.map((c) => c.id)));
  let receivable = 0;
  let advances = 0;
  balances.forEach((b) => {
    if (b > 0) receivable += b;
    else advances += -b;
  });

  let supplierOutstanding = 0;
  const bySupplier = new Map<string, Transaction[]>();
  for (const t of transactions) {
    if (!t.supplierId) continue;
    const list = bySupplier.get(t.supplierId) ?? [];
    list.push(t);
    bySupplier.set(t.supplierId, list);
  }
  for (const s of suppliers) {
    const bal = supplierBalanceOf(s.openingBalance || 0, bySupplier.get(s.id) ?? []);
    if (bal > 0) supplierOutstanding += bal;
  }

  // Bounded on both sides: entries dated in the future are not "today".
  const todayYmd = todayLocal();
  const dayStart = startOfLocalDay(todayYmd);
  const dayEnd = endOfLocalDay(todayYmd);
  const weekStart = startOfLocalDay(addDaysLocal(todayYmd, -6)); // today + previous 6 days

  const sumOf = (list: Transaction[], type: TransactionType) =>
    sumMoney(list.filter((t) => t.type === type && !t.opening).map((t) => t.amount));
  const todayTxns = transactions.filter((t) => isWithin(t.date, dayStart, dayEnd));
  const weekTxns = transactions.filter((t) => isWithin(t.date, weekStart, dayEnd));

  return {
    totalCustomers: customers.length,
    activeCustomers: customers.filter((c) => c.isActive).length,
    totalSuppliers: suppliers.length,
    outstandingBalance: roundMoney(receivable),
    customerAdvances: roundMoney(advances),
    supplierOutstanding: roundMoney(supplierOutstanding),
    todayCredit: sumOf(todayTxns, "credit"),
    todayPayments: sumOf(todayTxns, "payment"),
    todayCashSales: sumOf(todayTxns, "sale"),
    weekCredit: sumOf(weekTxns, "credit"),
    weekPayments: sumOf(weekTxns, "payment"),
    weekSales: sumOf(weekTxns, "sale"),
    lowStockProducts: products.filter(isLowStock).length,
  };
}

/** Totals for one local day. Drawer cash = opening + cash-in − cash-out, where
 * cheque/bank/wallet entries are reported but never counted as drawer cash. */
export function summarizeDay(
  ymd: string,
  allTxns: Transaction[],
  allExpenses: Expense[],
): DailySummary {
  const start = startOfLocalDay(ymd);
  const end = endOfLocalDay(ymd);
  const day = allTxns.filter((t) => isWithin(t.date, start, end));
  const dayExp = allExpenses.filter((e) => isWithin(e.date, start, end));
  // Old dues typed in when a customer was added are not that day's udhar.
  const of = (type: TransactionType) => day.filter((t) => t.type === type && !t.opening);
  const sum = (list: { amount: number }[]) => sumMoney(list.map((x) => x.amount));
  const nonCash = (t: Transaction) => t.method !== undefined && t.method !== "cash";
  return {
    date: ymd,
    cashSales: sum(of("sale")),
    creditGiven: sum(of("credit")),
    paymentsReceived: sum(of("payment")),
    purchases: sum(of("purchase")),
    supplierPayments: sum(of("supplier_payment")),
    nonCashReceived: sum(day.filter((t) => (t.type === "sale" || t.type === "payment") && nonCash(t))),
    nonCashSales: sum(of("sale").filter(nonCash)),
    // Refunds paid out of the drawer (khata refunds move no cash).
    cashReturns: sum(of("return").filter((t) => !t.toKhata && !nonCash(t))),
    returnsTotal: sum(of("return")),
    returnCount: of("return").length,
    nonCashPaid: sum(of("supplier_payment").filter(nonCash)),
    expenses: sum(dayExp),
    nonCashExpenses: sum(dayExp.filter((e) => e.method !== undefined && e.method !== "cash")),
    salesCount: of("sale").length,
    creditCount: of("credit").length,
    paymentCount: of("payment").length,
    purchaseCount: of("purchase").length,
    supplierPaymentCount: of("supplier_payment").length,
    expenseCount: dayExp.length,
  };
}

export async function getDailySummary(ymd: string): Promise<DailySummary> {
  const [allTxns, allExpenses] = await Promise.all([db.transactions.toArray(), db.expenses.toArray()]);
  return summarizeDay(ymd, allTxns, allExpenses);
}


/**
 * Revenue and cost of goods for a sale/udhar entry. `known` is false when the
 * entry has no product lines (or some lines lack a cost price), meaning its
 * profit cannot be computed exactly.
 */
/**
 * Revenue and cost of goods of one entry. A line sold before its item had a
 * purchase price can borrow today's price through `fill` (an estimate): its
 * part of the cost is returned as `estimated` so screens can say so.
 */
export function profitOf(
  t: Transaction,
  fill?: (i: TxnItem) => number,
): { revenue: number; cost: number; known: boolean; estimated: number } {
  const costOf = (i: TxnItem) => (i.costPrice > 0 ? i.costPrice : fill?.(i) ?? 0);
  const est = (items: TxnItem[]) => sumMoney(items.filter((i) => !(i.costPrice > 0)).map((i) => costOf(i) * i.qty));
  // Goods brought back: the sale and its cost are undone (negative).
  if (t.type === "return") {
    const cost = t.items?.length ? sumMoney(t.items.map((i) => costOf(i) * i.qty)) : 0;
    // The tax in the refund goes back off the tax collected, not off the shop's income.
    return {
      revenue: -roundMoney(t.amount - (t.tax ?? 0)),
      cost: -cost,
      known: !!t.items?.length && t.items.every((i) => costOf(i) > 0),
      estimated: t.items?.length ? 0 - est(t.items) || 0 : 0,
    };
  }
  // Old dues typed in when a customer was added were sold before Bahi.
  if ((t.type !== "sale" && t.type !== "credit") || t.opening) return { revenue: 0, cost: 0, known: true, estimated: 0 };
  // Sales tax collected is owed to the government, not shop income.
  const revenue = roundMoney(t.amount - (t.tax ?? 0));
  if (!t.items || t.items.length === 0) return { revenue, cost: 0, known: false, estimated: 0 };
  const cost = sumMoney(t.items.map((i) => costOf(i) * i.qty));
  return { revenue, cost, known: t.items.every((i) => costOf(i) > 0), estimated: est(t.items) };
}
