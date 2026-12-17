import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  BarChart3,
  Users,
  TrendingUp,
  TrendingDown,
  Percent,
  ChevronRight,
  DollarSign,
  Package,
  Receipt,
  ArrowUpRight,
} from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, customerBalanceMap, profitOf } from "@/lib/db";
import { formatCurrency, formatSignedCurrency, sumMoney, roundMoney, toLocalDateInput, addDaysLocal, todayLocal, parseLocalDate } from "@/lib/utils";
import { useNavigate } from "react-router-dom";
import { useLanguage } from "@/contexts/LanguageContext";
import type { Transaction } from "@/types";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
  Legend,
} from "recharts";

const COLORS = {
  credit: "#e24b4a",
  payment: "#1d9e75",
  outstanding: "#ba7517",
  profit: "#2563eb",
  expense: "#f59e0b",
};

type Tab = "khata" | "pl";
type Period = "month" | "lastmonth" | "year" | "all";

function getPeriodRange(p: Period): { start: Date; end: Date } | null {
  const now = new Date();
  // End of today (not "now"), so entries back-dated to today still count.
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  if (p === "month")
    return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: endOfToday };
  if (p === "lastmonth")
    return {
      start: new Date(now.getFullYear(), now.getMonth() - 1, 1),
      end: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999),
    };
  if (p === "year")
    return { start: new Date(now.getFullYear(), 0, 1), end: endOfToday };
  return null;
}

/** Local "YYYY-MM" key of an ISO date. */
const monthKey = (iso: string) => toLocalDateInput(iso).slice(0, 7);

/** The last `n` calendar months (oldest first) as keys + chart labels. */
function lastMonths(n: number): { key: string; label: string }[] {
  const now = new Date();
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (n - 1 - i), 1);
    return {
      key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      label: d.toLocaleDateString("en-PK", { month: "short", year: "2-digit" }),
    };
  });
}

export default function Reports() {
  const { t } = useLanguage();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<Tab>("khata");
  const [period, setPeriod] = useState<Period>("month");

  // ── Data ─────────────────────────────────────────────────────────────────
  const customersRaw = useLiveQuery(() => db.customers.toArray(), []);
  const transactionsRaw = useLiveQuery(() => db.transactions.toArray(), []);
  const productsRaw = useLiveQuery(() => db.products.toArray(), []);
  const expensesRaw = useLiveQuery(() => db.expenses.toArray(), []);

  const customers = customersRaw ?? [];
  const transactions = transactionsRaw ?? [];
  const products = productsRaw ?? [];
  const expenses = expensesRaw ?? [];

  const loading =
    customersRaw === undefined ||
    transactionsRaw === undefined ||
    productsRaw === undefined ||
    expensesRaw === undefined;

  // ── Khata tab calculations ────────────────────────────────────────────────
  const topDebtors = useMemo(() => {
    const balances = customerBalanceMap(transactions, new Set(customers.map((c) => c.id)));
    return customers
      .map((c) => ({ id: c.id, name: c.name, balance: balances.get(c.id) ?? 0 }))
      .filter((d) => d.balance > 0)
      .sort((a, b) => b.balance - a.balance)
      .slice(0, 10);
  }, [customers, transactions]);

  const sumType = (type: Transaction["type"]) =>
    sumMoney(transactions.filter((t) => t.type === type).map((t) => t.amount));
  const totalCredit = sumType("credit");
  const totalPayments = sumType("payment");
  // Same definition as the Dashboard: what customers owe, ignoring advances
  // (one customer's advance does not reduce what another owes).
  const outstanding = useMemo(() => {
    const balances = customerBalanceMap(transactions, new Set(customers.map((c) => c.id)));
    return sumMoney(Array.from(balances.values()).filter((b) => b > 0));
  }, [customers, transactions]);
  const recoveryRate =
    totalCredit > 0 ? Math.min(100, (totalPayments / totalCredit) * 100).toFixed(1) : "0";

  const pieData = [
    { name: t("collected"), value: totalPayments },
    { name: t("outstanding"), value: outstanding },
  ];

  // Last 6 calendar months, in order, including empty months.
  const months6 = lastMonths(6);
  const monthlyData = new Map(months6.map((m) => [m.key, { credit: 0, payment: 0 }]));
  transactions.forEach((txn) => {
    if (txn.type !== "credit" && txn.type !== "payment") return;
    const bucket = monthlyData.get(monthKey(txn.date));
    if (bucket) bucket[txn.type] = roundMoney(bucket[txn.type] + txn.amount);
  });
  const barData = months6.map((m) => ({ month: m.label, ...monthlyData.get(m.key)! }));

  // Last 14 days (local calendar days).
  const today = todayLocal();
  const days14 = Array.from({ length: 14 }, (_, i) => addDaysLocal(today, i - 13));
  const dailyData = new Map(days14.map((d) => [d, { credit: 0, payment: 0 }]));
  transactions.forEach((txn) => {
    if (txn.type !== "credit" && txn.type !== "payment") return;
    const bucket = dailyData.get(toLocalDateInput(txn.date));
    if (bucket) bucket[txn.type] = roundMoney(bucket[txn.type] + txn.amount);
  });
  const lineData = days14.map((d) => ({
    day: parseLocalDate(d).toLocaleDateString("en-PK", { day: "2-digit", month: "short" }),
    ...dailyData.get(d)!,
  }));

  // ── P&L tab calculations ──────────────────────────────────────────────────
  const plRange = getPeriodRange(period);
  const inRange = (iso: string) => {
    if (!plRange) return true;
    const d = new Date(iso);
    return d >= plRange.start && d <= plRange.end;
  };
  const plTxns = transactions.filter((txn) => inRange(txn.date));
  const plExps = expenses.filter((e) => inRange(e.date));

  // Revenue = cash sales + sales on udhar (tax excluded).
  // COGS comes from the cost price saved on each product line at sale time.
  // Profit is only computed where the cost is known; entries without a cost
  // price (plain udhar amounts, products without cost) are shown separately
  // instead of being counted as 100% profit.
  const plSales = plTxns.filter((t) => t.type === "sale" || t.type === "credit").map(profitOf);
  const revenue = sumMoney(plSales.map((p) => p.revenue));
  const costedSales = plSales.filter((p) => p.known);
  const costedRevenue = sumMoney(costedSales.map((p) => p.revenue));
  const uncostedRevenue = roundMoney(revenue - costedRevenue);
  const cogs = sumMoney(costedSales.map((p) => p.cost));
  const hasCogsData = costedSales.length > 0;
  const grossProfit = roundMoney(costedRevenue - cogs);
  const totalExpenses = sumMoney(plExps.map((e) => e.amount));
  const netProfit = roundMoney(grossProfit - totalExpenses);
  const profitMargin =
    costedRevenue > 0 ? ((netProfit / costedRevenue) * 100).toFixed(1) : "0";
  const isProfit = netProfit >= 0;

  // Expense breakdown by category
  const expByCategory: Record<string, number> = {};
  plExps.forEach((e) => {
    expByCategory[e.category] = roundMoney((expByCategory[e.category] ?? 0) + e.amount);
  });
  const expBreakdown = Object.entries(expByCategory).sort(
    (a, b) => b[1] - a[1],
  );

  // Monthly P&L (last 6 calendar months): revenue − cost of goods − expenses.
  const monthlyPL = new Map(months6.map((m) => [m.key, { revenue: 0, expenses: 0, profit: 0 }]));
  transactions.forEach((txn) => {
    if (txn.type !== "sale" && txn.type !== "credit") return;
    const bucket = monthlyPL.get(monthKey(txn.date));
    if (!bucket) return;
    const p = profitOf(txn);
    bucket.revenue = roundMoney(bucket.revenue + p.revenue);
    if (p.known) bucket.profit = roundMoney(bucket.profit + p.revenue - p.cost);
  });
  expenses.forEach((e) => {
    const bucket = monthlyPL.get(monthKey(e.date));
    if (!bucket) return;
    bucket.expenses = roundMoney(bucket.expenses + e.amount);
    bucket.profit = roundMoney(bucket.profit - e.amount);
  });
  const plBarData = months6.map((m) => ({ month: m.label, ...monthlyPL.get(m.key)! }));

  const periodLabels: Record<Period, string> = {
    month: "This Month",
    lastmonth: "Last Month",
    year: "This Year",
    all: "All Time",
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-fade-in">
      {/* ── Tab Switcher ───────────────────────────────────────────────── */}
      <div className="flex rounded-xl border border-border overflow-hidden bg-muted/30 p-1 gap-1">
        {(
          [
            ["khata", "📒 Khata Report"],
            ["pl", "💰 Profit & Loss"],
          ] as [Tab, string][]
        ).map(([tab, label]) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-all ${
              activeTab === tab
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ════════════════════════════════════════════════════════════════ */}
      {/*  KHATA TAB                                                      */}
      {/* ════════════════════════════════════════════════════════════════ */}
      {activeTab === "khata" && (
        <>
          {/* Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              {
                label: t("total_credit_full"),
                val: formatCurrency(totalCredit),
                icon: TrendingUp,
                cls: "text-destructive",
                bg: "bg-destructive/10",
              },
              {
                label: t("total_payments_full"),
                val: formatCurrency(totalPayments),
                icon: TrendingDown,
                cls: "text-success",
                bg: "bg-success/10",
              },
              {
                label: t("outstanding"),
                val: formatCurrency(outstanding),
                icon: BarChart3,
                cls: "text-warning",
                bg: "bg-warning/10",
              },
              {
                label: t("recovery_rate"),
                val: `${recoveryRate}%`,
                icon: Percent,
                cls: "text-primary",
                bg: "bg-primary/10",
              },
            ].map((c, i) => (
              <motion.div
                key={c.label}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.06 }}
                className="bg-card rounded-xl border border-border p-4 shadow-sm"
              >
                <div className="flex items-center gap-2 mb-1">
                  <div className={`p-1.5 rounded-lg ${c.bg}`}>
                    <c.icon className={`w-3.5 h-3.5 ${c.cls}`} />
                  </div>
                  <p className="text-xs text-muted-foreground font-medium">
                    {c.label}
                  </p>
                </div>
                <p className={`text-xl font-display font-bold ${c.cls}`}>
                  {c.val}
                </p>
              </motion.div>
            ))}
          </div>

          {transactions.length === 0 ? (
            <div className="text-center py-16 bg-card rounded-xl border border-border">
              <BarChart3 className="w-12 h-12 mx-auto mb-3 text-muted-foreground/30" />
              <p className="font-medium text-muted-foreground">
                {t("no_data_yet")}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                {t("start_adding_help")}
              </p>
              <button
                onClick={() => navigate("/new-transaction")}
                className="mt-4 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:opacity-90 transition"
              >
                {t("record_first_entry")}
              </button>
            </div>
          ) : (
            <>
              {/* 14-Day Trend */}
              <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
                <h3 className="font-display font-semibold text-sm text-card-foreground mb-4">
                  {t("fourteen_day_trend")}
                </h3>
                <ResponsiveContainer width="100%" height={200}>
                  <LineChart data={lineData}>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="hsl(220, 13%, 89%)"
                    />
                    <XAxis dataKey="day" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip
                      formatter={(v: unknown) => formatCurrency(Number(v))}
                    />
                    <Legend wrapperStyle={{ fontSize: "12px" }} />
                    <Line
                      type="monotone"
                      dataKey="credit"
                      stroke={COLORS.credit}
                      strokeWidth={2}
                      name="Credit"
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="payment"
                      stroke={COLORS.payment}
                      strokeWidth={2}
                      name="Payment"
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {barData.length > 0 && (
                  <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
                    <h3 className="font-display font-semibold text-sm text-card-foreground mb-4">
                      {t("monthly_overview")}
                    </h3>
                    <ResponsiveContainer width="100%" height={200}>
                      <BarChart data={barData} barGap={4}>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="hsl(220, 13%, 89%)"
                        />
                        <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip
                          formatter={(v: unknown) => formatCurrency(Number(v))}
                        />
                        <Legend wrapperStyle={{ fontSize: "12px" }} />
                        <Bar
                          dataKey="credit"
                          fill={COLORS.credit}
                          name="Credit"
                          radius={[3, 3, 0, 0]}
                        />
                        <Bar
                          dataKey="payment"
                          fill={COLORS.payment}
                          name="Payment"
                          radius={[3, 3, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
                {totalCredit > 0 && (
                  <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
                    <h3 className="font-display font-semibold text-sm text-card-foreground mb-4">
                      {t("collection_status")}
                    </h3>
                    <ResponsiveContainer width="100%" height={200}>
                      <PieChart>
                        <Pie
                          data={pieData}
                          cx="50%"
                          cy="50%"
                          innerRadius={50}
                          outerRadius={80}
                          dataKey="value"
                          label={({ name, percent }) =>
                            `${name} ${((percent || 0) * 100).toFixed(0)}%`
                          }
                          labelLine={false}
                        >
                          <Cell fill={COLORS.payment} />
                          <Cell fill={COLORS.credit} />
                        </Pie>
                        <Tooltip
                          formatter={(v: unknown) => formatCurrency(Number(v))}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="flex items-center justify-center gap-4 mt-2">
                      <div className="flex items-center gap-1.5">
                        <div className="w-2.5 h-2.5 rounded-full bg-[#1d9e75]" />
                        <span className="text-xs text-muted-foreground">
                          {t("collected")}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="w-2.5 h-2.5 rounded-full bg-[#e24b4a]" />
                        <span className="text-xs text-muted-foreground">
                          {t("outstanding")}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {topDebtors.length > 0 && (
                <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
                  <div className="px-5 py-3 border-b border-border flex items-center gap-2">
                    <Users className="w-4 h-4 text-muted-foreground" />
                    <h3 className="font-display font-semibold text-sm text-card-foreground">
                      {t("top_outstanding")}
                    </h3>
                  </div>
                  <div className="divide-y divide-border">
                    {topDebtors.map((d, i) => {
                      const pct =
                        outstanding > 0 ? (d.balance / outstanding) * 100 : 0;
                      return (
                        <div
                          key={d.id}
                          className="flex items-center gap-3 px-5 py-3 hover:bg-muted/20 transition-colors cursor-pointer"
                          onClick={() => navigate(`/customers/${d.id}`)}
                        >
                          <span className="w-6 h-6 rounded-full bg-muted flex items-center justify-center text-[10px] font-bold text-muted-foreground shrink-0">
                            {i + 1}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-card-foreground truncate">
                              {d.name}
                            </p>
                            <div className="h-1.5 bg-muted rounded-full mt-1 overflow-hidden">
                              <div
                                className="h-full bg-destructive/60 rounded-full transition-all"
                                style={{ width: `${Math.min(pct, 100)}%` }}
                              />
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <p className="text-sm font-mono font-semibold text-destructive">
                              {formatCurrency(d.balance)}
                            </p>
                            <ChevronRight className="w-4 h-4 text-muted-foreground/30" />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* ════════════════════════════════════════════════════════════════ */}
      {/*  P&L TAB                                                        */}
      {/* ════════════════════════════════════════════════════════════════ */}
      {activeTab === "pl" && (
        <>
          {/* Period selector */}
          <div className="flex gap-1.5 flex-wrap">
            {(["month", "lastmonth", "year", "all"] as Period[]).map((p) => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  period === p
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:text-foreground"
                }`}
              >
                {periodLabels[p]}
              </button>
            ))}
          </div>

          {/* ── "Kitna Kamaya" hero card ── */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className={`rounded-xl border p-5 shadow-sm ${isProfit ? "bg-success/10 border-success/30" : "bg-destructive/10 border-destructive/30"}`}
          >
            <p className="text-xs font-semibold text-muted-foreground mb-1">
              NET PROFIT — {periodLabels[period].toUpperCase()}
            </p>
            <p
              className={`text-3xl font-display font-bold ${isProfit ? "text-success" : "text-destructive"}`}
            >
              {isProfit ? "+" : ""}
              {formatSignedCurrency(netProfit)}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {costedRevenue > 0
                ? `Profit margin: ${profitMargin}%`
                : "Koi sale nahi is period mein"}
            </p>
          </motion.div>

          {/* ── P&L breakdown cards ── */}
          <div className="grid grid-cols-2 gap-3">
            {[
              {
                label: "Revenue",
                val: revenue,
                icon: ArrowUpRight,
                cls: "text-primary",
                bg: "bg-primary/10",
                hint: "Sales + credit given",
              },
              {
                label: "Expenses",
                val: totalExpenses,
                icon: Receipt,
                cls: "text-warning",
                bg: "bg-warning/10",
                hint: `${plExps.length} expense entries`,
              },
              {
                label: "Gross Profit",
                val: grossProfit,
                icon: TrendingUp,
                cls: grossProfit >= 0 ? "text-success" : "text-destructive",
                bg: grossProfit >= 0 ? "bg-success/10" : "bg-destructive/10",
                hint: hasCogsData ? "Sales with known cost − their cost" : "Cost prices not recorded",
              },
              {
                label: "Net Profit",
                val: netProfit,
                icon: DollarSign,
                cls: isProfit ? "text-success" : "text-destructive",
                bg: isProfit ? "bg-success/10" : "bg-destructive/10",
                hint: "Gross Profit − Expenses",
              },
            ].map((c, i) => (
              <motion.div
                key={c.label}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.06 }}
                className="bg-card rounded-xl border border-border p-4 shadow-sm"
              >
                <div className="flex items-center gap-2 mb-2">
                  <div className={`p-1.5 rounded-lg ${c.bg}`}>
                    <c.icon className={`w-3.5 h-3.5 ${c.cls}`} />
                  </div>
                  <p className="text-xs text-muted-foreground font-medium">
                    {c.label}
                  </p>
                </div>
                <p className={`text-xl font-display font-bold ${c.cls}`}>
                  {formatSignedCurrency(c.val)}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  {c.hint}
                </p>
              </motion.div>
            ))}
          </div>

          {uncostedRevenue > 0 && (
            <div className="flex items-start gap-2 p-3 bg-warning/10 border border-warning/25 rounded-lg">
              <Package className="w-4 h-4 text-warning shrink-0 mt-0.5" />
              <p className="text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">
                  {formatCurrency(uncostedRevenue)} ki sale ka cost maloom nahi
                </span>{" "}
                (seedhi udhar raqam, ya products jin ki cost price nahi). Is ka munafa upar
                shamil nahi — products mein cost price daalein taake poora munafa nazar aaye.
              </p>
            </div>
          )}

          {/* COGS note if no product cost data */}
          {!hasCogsData && products.length > 0 && (
            <div className="flex items-start gap-2 p-3 bg-muted/50 rounded-lg">
              <Package className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
              <p className="text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">
                  Cost tracking not active.
                </span>{" "}
                Add cost prices to your products to see accurate gross profit.
                Without it, profit cannot be calculated.
              </p>
            </div>
          )}

          {/* ── Monthly P&L Chart ── */}
          {plBarData.some((d) => d.revenue > 0 || d.expenses > 0) && (
            <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
              <h3 className="font-display font-semibold text-sm text-card-foreground mb-4">
                Monthly Revenue vs Expenses
              </h3>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={plBarData} barGap={4}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="hsl(220, 13%, 89%)"
                  />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip
                    formatter={(v: unknown) => formatCurrency(Number(v))}
                  />
                  <Legend wrapperStyle={{ fontSize: "12px" }} />
                  <Bar
                    dataKey="revenue"
                    fill={COLORS.profit}
                    name="Revenue"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    dataKey="expenses"
                    fill={COLORS.expense}
                    name="Expenses"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* ── Expense Breakdown ── */}
          {expBreakdown.length > 0 && (
            <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
              <div className="px-5 py-3 border-b border-border flex items-center gap-2">
                <Receipt className="w-4 h-4 text-muted-foreground" />
                <h3 className="font-display font-semibold text-sm text-card-foreground">
                  Expense Breakdown
                </h3>
                <span className="ml-auto text-xs text-muted-foreground font-normal">
                  {formatCurrency(totalExpenses)} total
                </span>
              </div>
              <div className="divide-y divide-border">
                {expBreakdown.map(([cat, amt]) => {
                  const pct =
                    totalExpenses > 0 ? (amt / totalExpenses) * 100 : 0;
                  // Strip "cat_" prefix and capitalize
                  const label = cat
                    .replace("cat_", "")
                    .replace(/^\w/, (c) => c.toUpperCase());
                  return (
                    <div
                      key={cat}
                      className="flex items-center gap-3 px-5 py-2.5"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between mb-1">
                          <p className="text-sm font-medium text-card-foreground">
                            {label}
                          </p>
                          <p className="text-sm font-mono font-semibold text-warning">
                            {formatCurrency(amt)}
                          </p>
                        </div>
                        <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                          <div
                            className="h-full bg-warning/60 rounded-full"
                            style={{ width: `${Math.min(pct, 100)}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Empty state */}
          {revenue === 0 && totalExpenses === 0 && (
            <div className="text-center py-16 bg-card rounded-xl border border-border">
              <DollarSign className="w-12 h-12 mx-auto mb-3 text-muted-foreground/30" />
              <p className="font-medium text-muted-foreground">
                No data for {periodLabels[period]}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Try selecting a different time period
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
