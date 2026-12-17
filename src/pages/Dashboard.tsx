import { motion } from "framer-motion";
import { useLiveQuery } from "dexie-react-hooks";
import { Users, TrendingUp, TrendingDown, ArrowUpRight, ArrowDownRight, Package, AlertTriangle, Wallet, CalendarDays, Truck } from "lucide-react";
import { db, getDashboardStats, sortNewestFirst } from "@/lib/db";
import { formatCurrency, formatDate, getGreetingKey } from "@/lib/utils";
import { useNavigate } from "react-router-dom";
import { useT } from "@/contexts/LanguageContext";
import { useMode } from "@/contexts/ModeContext";
import { modeIncludes } from "@/lib/modeConfig";
import type { Transaction } from "@/types";
import { useToday } from "@/hooks/useToday";
import { DataSafetyNudge } from "@/components/DataSafetyNudge";

interface EnrichedTransaction extends Transaction { customerName?: string; }

/** +: amount owed grows (udhar given / bought on credit); −: money came back / was paid; none: cash sale. */
function signOf(type: Transaction["type"]): "+" | "-" | "" {
  if (type === "credit" || type === "purchase") return "+";
  if (type === "payment" || type === "supplier_payment") return "-";
  return "";
}

export default function Dashboard() {
  const t = useT();
  const { mode } = useMode();
  // Suppliers / POS widgets start at the Advanced (middle) tier.
  const isPro = modeIncludes(mode, "advanced");
  const today = useToday();
  // Re-run at midnight so "today" figures roll over without a reload.
  const stats = useLiveQuery(() => getDashboardStats(), [today]);
  const settingsRow = useLiveQuery(() => db.settings.get("default"), []);
  const recent = useLiveQuery(async () => {
    const [txns, custs, sups] = await Promise.all([
      db.transactions.orderBy("date").reverse().limit(50).toArray(),
      db.customers.toArray(),
      db.suppliers.toArray(),
    ]);
    const names = new Map<string, string>();
    custs.forEach(c => names.set(c.id, c.name));
    sups.forEach(s => names.set(s.id, s.name));
    return sortNewestFirst(txns).slice(0, 10).map(tt => ({
      ...tt,
      customerName:
        (tt.supplierId && names.get(tt.supplierId)) ||
        (tt.customerId && names.get(tt.customerId)) ||
        (tt.type === "sale" ? t("cash_sale") : "—"),
    })) as EnrichedTransaction[];
  }, []);
  const shopName = settingsRow?.shopName || "My Shop";
  const loading = stats === undefined || recent === undefined || settingsRow === undefined;
  const navigate = useNavigate();

  if (loading) {
    return <div className="flex items-center justify-center h-64"><div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" /></div>;
  }

  const topCards = [
    { label: t("todays_credit"), value: formatCurrency(stats.todayCredit), icon: TrendingUp, color: "text-destructive", bg: "bg-destructive/10" },
    { label: t("todays_payments"), value: formatCurrency(stats.todayPayments), icon: TrendingDown, color: "text-success", bg: "bg-success/10" },
    { label: t("i_will_receive"), value: formatCurrency(stats.outstandingBalance), icon: Wallet, color: stats.outstandingBalance > 0 ? "text-warning" : "text-success", bg: stats.outstandingBalance > 0 ? "bg-warning/10" : "bg-success/10" },
    { label: t("i_will_pay"), value: formatCurrency(stats.supplierOutstanding), icon: Truck, color: stats.supplierOutstanding > 0 ? "text-warning" : "text-success", bg: stats.supplierOutstanding > 0 ? "bg-warning/10" : "bg-success/10" },
  ];

  const quickActions = [
    { label: t("give_credit"), sublabel: "Udhar", icon: ArrowUpRight, action: () => navigate("/new-transaction?type=credit"), color: "bg-destructive text-destructive-foreground" },
    { label: t("take_payment"), sublabel: "Wapsi", icon: ArrowDownRight, action: () => navigate("/new-transaction?type=payment"), color: "bg-success text-success-foreground" },
    { label: t("add_customer"), sublabel: "New", icon: Users, action: () => navigate("/customers"), color: "bg-primary text-primary-foreground" },
    // Suppliers is an Advanced+ feature; Simple mode gets the (always available) products shortcut.
    ...(isPro
      ? [{ label: t("suppliers"), sublabel: "Mujhe dena", icon: Truck, action: () => navigate("/suppliers"), color: "bg-info text-info-foreground" }]
      : [{ label: t("add_product"), sublabel: "Inventory", icon: Package, action: () => navigate("/products"), color: "bg-info text-info-foreground" }]
    ),
  ];

  return (
    <div className="space-y-5 animate-fade-in">
      <DataSafetyNudge />
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl lg:text-2xl font-display font-bold text-foreground">{t(getGreetingKey())}! 👋</h1>
          <p className="text-sm text-muted-foreground mt-0.5">{shopName} — {t("shop_overview")}</p>
        </div>
        {stats.lowStockProducts > 0 && (
          <motion.button initial={{ scale: 0.9 }} animate={{ scale: 1 }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-warning/10 text-warning text-xs font-semibold border border-warning/20"
            onClick={() => navigate("/products")}>
            <AlertTriangle className="w-3.5 h-3.5" />
            {stats.lowStockProducts} {t("low_stock")}
          </motion.button>
        )}
      </div>

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {topCards.map((card, i) => (
          <motion.div key={card.label} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }}
            className="bg-card rounded-xl border border-border p-4 shadow-sm">
            <div className="flex items-start justify-between">
              <div className="flex-1 min-w-0">
                <p className="text-xs text-muted-foreground font-medium leading-tight">{card.label}</p>
                <p className="text-lg lg:text-xl font-display font-bold mt-1 text-card-foreground truncate">{card.value}</p>
              </div>
              <div className={`p-2 rounded-xl ${card.bg} shrink-0`}>
                <card.icon className={`w-4 h-4 ${card.color}`} />
              </div>
            </div>
          </motion.div>
        ))}
      </div>

      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.28 }}
        className="bg-card rounded-xl border border-border p-4 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <CalendarDays className="w-4 h-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold text-card-foreground">{t("this_week")}</h3>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <p className="text-xs text-muted-foreground">{t("credit_given")}</p>
            <p className="text-xl font-display font-bold text-destructive">{formatCurrency(stats.weekCredit)}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t("payments_received")}</p>
            <p className="text-xl font-display font-bold text-success">{formatCurrency(stats.weekPayments)}</p>
          </div>
        </div>
      </motion.div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {quickActions.map((action, i) => (
          <motion.button key={action.label} initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.33 + i * 0.04 }}
            onClick={action.action}
            className={`flex flex-col items-center justify-center gap-0.5 py-3.5 rounded-xl text-sm font-semibold transition hover:opacity-90 active:scale-95 ${action.color}`}>
            <action.icon className="w-5 h-5 mb-0.5" />
            <span>{action.label}</span>
            <span className="text-[10px] opacity-70 font-normal">{action.sublabel}</span>
          </motion.button>
        ))}
      </div>

      <div className="bg-card rounded-xl border border-border shadow-sm">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h3 className="font-display font-semibold text-card-foreground text-sm">{t("recent_transactions")}</h3>
          {isPro && (
            <button onClick={() => navigate("/transactions")} className="text-xs text-primary font-medium hover:underline">{t("view_all")} →</button>
          )}
        </div>
        {(recent ?? []).length === 0 ? (
          <div className="px-6 py-14 text-center">
            <Wallet className="w-10 h-10 mx-auto mb-3 text-muted-foreground/30" />
            <p className="font-medium text-muted-foreground">{t("no_transactions_yet")}</p>
            <p className="text-xs text-muted-foreground mt-1">{t("add_first_entry_help")}</p>
            <button onClick={() => navigate("/new-transaction")} className="mt-4 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:opacity-90 transition">
              {t("record_first_entry")}
            </button>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {(recent ?? []).map(txn => (
              <div key={txn.id} className="flex items-center justify-between px-5 py-3 hover:bg-muted/30 transition-colors cursor-pointer"
                onClick={() => {
                  if (txn.customerId) navigate(`/customers/${txn.customerId}`);
                  else if (txn.supplierId && isPro) navigate(`/suppliers/${txn.supplierId}`);
                }}>
                <div className="flex items-center gap-3">
                  <div className={`p-1.5 rounded-full ${txn.type === "credit" || txn.type === "purchase" ? "bg-destructive/10 text-destructive" : "bg-success/10 text-success"}`}>
                    {txn.type === "credit" || txn.type === "purchase" ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownRight className="w-4 h-4" />}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-card-foreground">{txn.customerName}</p>
                    <p className="text-xs text-muted-foreground">{txn.description || (txn.type === "credit" ? t("udhar_credit") : txn.type === "payment" ? t("payment_wapsi") : txn.type === "sale" ? t("cash_sale") : txn.type === "purchase" ? t("purchase") : t("supplier_payment"))}</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className={`text-sm font-semibold font-mono ${txn.type === "credit" || txn.type === "purchase" ? "text-destructive" : "text-success"}`}>
                    {signOf(txn.type)}{formatCurrency(txn.amount)}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{formatDate(txn.date)}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
