import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { motion } from "framer-motion";
import {
  Printer,
  ChevronLeft,
  ChevronRight,
  TrendingUp,
  TrendingDown,
  Wallet,
  ClipboardCheck,
  MessageCircle,
  Plus,
  X,
  Receipt,
} from "lucide-react";
import { db, addExpense, deleteExpense, summarizeDay, ValidationError } from "@/lib/db";
import {
  formatCurrency,
  formatSignedCurrency,
  shareOnWhatsApp,
  parseLocalDate,
  addDaysLocal,
  dateInputToISO,
  isWithin,
  startOfLocalDay,
  endOfLocalDay,
  parseAmount,
  parseNonNegative,
  roundMoney,
  byDateDesc,
} from "@/lib/utils";
import { toast } from "sonner";
import { useT, useLanguage } from "@/contexts/LanguageContext";
import { SelectField } from "@/components/ui/select-field";
import type { Transaction } from "@/types";
import { useToday, useDateField } from "@/hooks/useToday";

interface EnrichedTxn extends Transaction {
  customerName?: string;
}

export default function DailyClose() {
  const t = useT();
  const { printerWidth } = useLanguage();
  const today = useToday();

  const [date, setDate] = useDateField(today);
  const [openingCash, setOpeningCash] = useState("");
  const openingCashKey = `openingCash:${date}`;

  // Expense form
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [expCategory, setExpCategory] = useState("cat_bijli");
  const [expAmount, setExpAmount] = useState("");
  const [expNote, setExpNote] = useState("");

  useEffect(() => {
    setOpeningCash(localStorage.getItem(openingCashKey) || "");
  }, [openingCashKey]);
  function changeOpeningCash(value: string) {
    setOpeningCash(value);
    try {
      if (value) localStorage.setItem(openingCashKey, value);
      else localStorage.removeItem(openingCashKey);
    } catch {
      /* storage full / private mode — value still used for this session */
    }
  }

  const [savingExpense, setSavingExpense] = useState(false);

  // ── Reactive settings ───────────────────────────────────────────────────────
  const settingsRow = useLiveQuery(() => db.settings.get("default"), []);
  const shopName = settingsRow?.shopName || "My Shop";
  const shopPhone = settingsRow?.phone || "";
  const receiptFooter = settingsRow?.receiptFooter || "Thank you!";

  // ── Reactive daily data — auto-refreshes whenever db changes ───────────────
  const dailyData = useLiveQuery(async () => {
    // Local-day boundaries (Pakistan time), not UTC.
    const dayStart = startOfLocalDay(date);
    const dayEnd = endOfLocalDay(date);

    const [allTxns, allExpenses, allCustomers, allSuppliers] = await Promise.all([
      db.transactions.toArray(),
      db.expenses.toArray(),
      db.customers.toArray(),
      db.suppliers.toArray(),
    ]);

    const dayTxns = allTxns.filter((txn) => isWithin(txn.date, dayStart, dayEnd)).sort(byDateDesc);
    const dayExps = allExpenses.filter((e) => isWithin(e.date, dayStart, dayEnd));

    const names = new Map<string, string>();
    allCustomers.forEach((c) => names.set(c.id, c.name));
    allSuppliers.forEach((sp) => names.set(sp.id, sp.name));
    const enriched: EnrichedTxn[] = dayTxns.map((txn) => ({
      ...txn,
      customerName: names.get(txn.supplierId || txn.customerId || ""),
    }));

    const summary = summarizeDay(date, allTxns, allExpenses);

    return { summary, transactions: enriched, expenses: dayExps };
  }, [date]);

  const loading = dailyData === undefined || settingsRow === undefined;
  const summary = dailyData?.summary;
  const transactions = dailyData?.transactions ?? [];
  const expenses = dailyData?.expenses ?? [];

  // ── Derived numbers ─────────────────────────────────────────────────────────
  const opening = parseNonNegative(openingCash) ?? 0;
  const cashSales = summary?.cashSales || 0;
  const payments = summary?.paymentsReceived || 0;
  const credit = summary?.creditGiven || 0;
  const expensesTotal = summary?.expenses || 0;
  const supplierPayments = summary?.supplierPayments || 0;
  const nonCashIn = summary?.nonCashReceived || 0;
  const nonCashOut = summary?.nonCashPaid || 0;
  // Cheque/bank/wallet money never passes through the drawer.
  const closingCash = roundMoney(
    opening + cashSales + payments - nonCashIn - expensesTotal - (supplierPayments - nonCashOut),
  );
  const isToday = date === today;

  const shortDate = parseLocalDate(date).toLocaleDateString("en-PK", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const printDate = parseLocalDate(date).toLocaleDateString("en-PK", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const printTime = new Date().toLocaleTimeString("en-PK", {
    hour: "2-digit",
    minute: "2-digit",
  });

  function shiftDate(days: number) {
    const n = addDaysLocal(date, days);
    if (n <= today) setDate(n);
  }

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    if (savingExpense) return;
    const amt = parseAmount(expAmount);
    if (amt === null) {
      toast.error(t("amount_required"));
      return;
    }
    setSavingExpense(true);
    try {
      await addExpense({
        date: dateInputToISO(date),
        category: expCategory,
        amount: amt,
        note: expNote.trim(),
      });
    } catch (err) {
      toast.error(err instanceof ValidationError ? err.message : "Error");
      return;
    } finally {
      setSavingExpense(false);
    }
    toast.success(t("expense_added"));
    setExpAmount("");
    setExpNote("");
    setShowExpenseForm(false);
  }

  async function handleDeleteExpense(id: string) {
    try {
      await deleteExpense(id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error");
      return;
    }
    toast.success(`${t("expense_deleted")} — ${t("deleted_to_bin")}`);
  }

  function sendWhatsApp() {
    const lines = [
      `📊 ${shopName} — Daily Close`,
      `📅 ${printDate}`,
      ``,
      `💵 Cash Sales: ${formatCurrency(cashSales)}`,
      `💰 Payments (Wapsi): ${formatCurrency(payments)}`,
      `📒 Udhar Diya: ${formatCurrency(credit)}`,
      `🧾 Expenses: ${formatCurrency(expensesTotal)}`,
      ...(supplierPayments > 0
        ? [`🚚 Supplier Paid: ${formatCurrency(supplierPayments)}`]
        : []),
      ...(nonCashIn > 0 ? [`🏦 Received by cheque/bank: −${formatCurrency(nonCashIn)}`] : []),
      ...(nonCashOut > 0 ? [`🏦 Paid by cheque/bank: +${formatCurrency(nonCashOut)}`] : []),
      ``,
      `🪙 Opening Cash: ${formatCurrency(opening)}`,
      `${closingCash < 0 ? "⚠️" : "✅"} Closing Cash: ${formatSignedCurrency(closingCash)}`,
      ``,
      `Bahi — Digital Khata`,
    ];
    shareOnWhatsApp(lines.join("\n"));
  }

  const expenseCategories = [
    { value: "cat_bijli", label: t("cat_bijli") },
    { value: "cat_pani", label: t("cat_pani") },
    { value: "cat_safai", label: t("cat_safai") },
    { value: "cat_kiraya", label: t("cat_kiraya") },
    { value: "cat_transport", label: t("cat_transport") },
    { value: "cat_salary", label: t("cat_salary") },
    { value: "cat_other", label: t("cat_other") },
  ];

  const receiptCls = printerWidth === "80mm" ? "receipt-80" : "receipt-58";

  return (
    <>
      {/* Print-only closing report */}
      <div className="receipt-print-area hidden print:block">
        <div
          className={receiptCls}
          style={{
            fontFamily: "monospace",
            fontSize: "11px",
            margin: "0 auto",
          }}
        >
          <div style={{ textAlign: "center", marginBottom: "8px" }}>
            <div
              className="receipt-title"
              style={{ fontSize: "14px", fontWeight: "bold" }}
            >
              {shopName}
            </div>
            {shopPhone && <div style={{ fontSize: "10px" }}>{shopPhone}</div>}
            <div
              style={{ fontSize: "12px", fontWeight: "bold", marginTop: "6px" }}
            >
              {t("daily_close_report")}
            </div>
            <div style={{ fontSize: "10px" }}>{printDate}</div>
            <div style={{ fontSize: "9px", color: "#555" }}>
              Printed: {printTime}
            </div>
          </div>
          <div style={{ borderTop: "1px dashed #000", margin: "6px 0" }} />
          {[
            ["Opening Cash", formatCurrency(opening)],
            [
              `Cash Sales (${summary?.salesCount || 0})`,
              `+ ${formatCurrency(cashSales)}`,
            ],
            [
              `Payments (${summary?.paymentCount || 0})`,
              `+ ${formatCurrency(payments)}`,
            ],
            [
              `Expenses (${summary?.expenseCount || 0})`,
              `− ${formatCurrency(expensesTotal)}`,
            ],
            ...(supplierPayments > 0
              ? [["Supplier Paid", `− ${formatCurrency(supplierPayments)}`]]
              : []),
            ...(nonCashIn > 0
              ? [["Cheque/bank received", `− ${formatCurrency(nonCashIn)}`]]
              : []),
            ...(nonCashOut > 0
              ? [["Cheque/bank paid", `+ ${formatCurrency(nonCashOut)}`]]
              : []),
          ].map(([k, v]) => (
            <div
              key={k}
              style={{
                display: "flex",
                justifyContent: "space-between",
                fontSize: "10px",
                marginBottom: "2px",
              }}
            >
              <span>{k}</span>
              <span>{v}</span>
            </div>
          ))}
          <div style={{ borderTop: "1px solid #000", margin: "4px 0" }} />
          <div
            className="receipt-total"
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontWeight: "bold",
              fontSize: "12px",
            }}
          >
            <span>CLOSING CASH</span>
            <span>{formatSignedCurrency(closingCash)}</span>
          </div>
          <div style={{ borderTop: "1px dashed #000", margin: "6px 0" }} />
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: "10px",
            }}
          >
            <span>Udhar Given ({summary?.creditCount || 0})</span>
            <span>{formatCurrency(credit)}</span>
          </div>
          {expenses.length > 0 && (
            <>
              <div style={{ borderTop: "1px dashed #000", margin: "6px 0" }} />
              <div
                style={{
                  fontWeight: "bold",
                  fontSize: "10px",
                  marginBottom: "3px",
                }}
              >
                EXPENSES
              </div>
              {expenses.map((e) => (
                <div
                  key={e.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: "9px",
                    marginBottom: "1px",
                  }}
                >
                  <span>
                    {expenseCategories.find((c) => c.value === e.category)
                      ?.label ??
                      e.category.replace(/^cat_/, "").replace(/_/g, " ")}
                    {e.note ? ` (${e.note})` : ""}
                  </span>
                  <span>{formatCurrency(e.amount)}</span>
                </div>
              ))}
            </>
          )}
          <div style={{ borderTop: "1px dashed #000", margin: "6px 0" }} />
          <div style={{ textAlign: "center", fontSize: "9px" }}>
            {receiptFooter}
          </div>
          <div
            style={{
              textAlign: "center",
              fontSize: "8px",
              marginTop: "3px",
              color: "#888",
            }}
          >
            Bahi — Digital Khata
          </div>
        </div>
      </div>

      {/* Main UI */}
      <div className="space-y-4 animate-fade-in print:hidden max-w-lg mx-auto">
        {/* Date navigator */}
        <div className="flex items-center gap-2 bg-card rounded-xl border border-border px-3 py-2.5 shadow-sm">
          <button
            onClick={() => shiftDate(-1)}
            className="p-1.5 rounded-lg hover:bg-muted transition text-muted-foreground shrink-0"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex-1 text-center min-w-0">
            <p className="font-semibold text-foreground text-sm truncate">
              {shortDate}
            </p>
            {isToday && (
              <p className="text-[11px] text-primary font-medium leading-none mt-0.5">
                {t("today")}
              </p>
            )}
          </div>
          <button
            onClick={() => shiftDate(1)}
            disabled={isToday}
            className="p-1.5 rounded-lg hover:bg-muted transition text-muted-foreground disabled:opacity-30 shrink-0"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <input
            type="date"
            value={date}
            max={today}
            onChange={(e) => setDate(e.target.value)}
            className="w-[130px] px-2.5 py-1.5 rounded-lg border border-input bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-ring shrink-0"
          />
        </div>

        {loading ? (
          <div className="flex items-center justify-center h-40">
            <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <>
            <div className="bg-card rounded-xl border border-border p-4 shadow-sm">
              <label className="block text-xs font-medium text-muted-foreground mb-2">
                {t("opening_cash")}
              </label>
              <input
                type="number"
                placeholder="0"
                value={openingCash}
                onChange={(e) => changeOpeningCash(e.target.value)}
                className="w-full px-4 py-3 rounded-lg border border-input bg-background text-foreground text-2xl font-mono font-bold focus:outline-none focus:ring-2 focus:ring-ring"
              />
              <p className="text-xs text-muted-foreground mt-1.5">
                {t("opening_cash_hint")}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {[
                {
                  label: t("cash_sales"),
                  value: cashSales,
                  count: summary?.salesCount,
                  icon: Wallet,
                  color: "text-primary",
                  bg: "bg-primary/10",
                },
                {
                  label: t("payments_received"),
                  value: payments,
                  count: summary?.paymentCount,
                  icon: TrendingDown,
                  color: "text-success",
                  bg: "bg-success/10",
                },
              ].map((c, i) => (
                <motion.div
                  key={c.label}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.06 }}
                  className="bg-card rounded-xl border border-border p-4 shadow-sm"
                >
                  <div className="flex items-start justify-between mb-2">
                    <p className="text-xs text-muted-foreground font-medium leading-tight pr-1">
                      {c.label}
                    </p>
                    <div className={`p-1.5 rounded-lg ${c.bg} shrink-0`}>
                      <c.icon className={`w-3.5 h-3.5 ${c.color}`} />
                    </div>
                  </div>
                  <p className={`text-xl font-display font-bold ${c.color}`}>
                    {formatCurrency(c.value)}
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {c.count ?? 0}
                  </p>
                </motion.div>
              ))}
            </div>

            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-card rounded-xl border border-border p-4 shadow-sm flex items-center justify-between"
            >
              <div>
                <p className="text-xs text-muted-foreground font-medium">
                  {t("credit_given")}
                </p>
                <p className="text-xl font-display font-bold text-destructive mt-0.5">
                  {formatCurrency(credit)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {summary?.creditCount ?? 0}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-destructive/10">
                <TrendingUp className="w-5 h-5 text-destructive" />
              </div>
            </motion.div>

            {/* Expenses Section */}
            <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-muted-foreground" />
                  <h3 className="font-display font-semibold text-sm text-card-foreground">
                    {t("expenses")}{" "}
                    <span className="text-muted-foreground font-normal">
                      — {formatCurrency(expensesTotal)}
                    </span>
                  </h3>
                </div>
                <button
                  onClick={() => setShowExpenseForm((s) => !s)}
                  className="flex items-center gap-1 text-xs text-primary font-medium hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" /> {t("add_expense")}
                </button>
              </div>
              {showExpenseForm && (
                <form
                  onSubmit={handleAddExpense}
                  className="p-4 border-b border-border bg-muted/20 space-y-2"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <SelectField
                      value={expCategory}
                      onValueChange={setExpCategory}
                      options={expenseCategories}
                    />
                    <input
                      type="number"
                      value={expAmount}
                      onChange={(e) => setExpAmount(e.target.value)}
                      placeholder={t("expense_amount")}
                      required
                      className="px-3 py-2 rounded-lg border border-input bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                  </div>
                  <input
                    value={expNote}
                    onChange={(e) => setExpNote(e.target.value)}
                    placeholder={t("expense_note")}
                    className="w-full px-3 py-2 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={savingExpense}
                      className="flex-1 py-2 bg-primary text-primary-foreground rounded-lg text-xs font-medium hover:opacity-90 transition disabled:opacity-50"
                    >
                      {t("save")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowExpenseForm(false)}
                      className="px-3 py-2 bg-secondary text-secondary-foreground rounded-lg text-xs font-medium"
                    >
                      {t("cancel")}
                    </button>
                  </div>
                </form>
              )}
              {expenses.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                  {t("no_expenses")}
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {expenses.map((e) => (
                    <div
                      key={e.id}
                      className="flex items-center gap-3 px-4 py-2.5"
                    >
                      <span className="text-xs px-2 py-0.5 rounded-full bg-warning/10 text-warning font-medium shrink-0">
                        {expenseCategories.find((c) => c.value === e.category)
                          ?.label ??
                          e.category.replace(/^cat_/, "").replace(/_/g, " ")}
                      </span>
                      <p className="text-sm text-card-foreground truncate flex-1">
                        {e.note || "—"}
                      </p>
                      <p className="text-sm font-mono font-semibold text-warning shrink-0">
                        {formatCurrency(e.amount)}
                      </p>
                      <button
                        onClick={() => handleDeleteExpense(e.id)}
                        className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Register Summary */}
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-card rounded-xl border border-border p-4 shadow-sm"
            >
              <div className="flex items-center gap-2 mb-3">
                <ClipboardCheck className="w-4 h-4 text-muted-foreground" />
                <h3 className="font-display font-semibold text-sm text-card-foreground">
                  {t("register_summary")}
                </h3>
              </div>
              <div className="space-y-2 text-sm">
                {[
                  [
                    t("opening_cash"),
                    formatCurrency(opening),
                    "text-foreground",
                  ],
                  [
                    `+ ${t("cash_sales")}`,
                    formatCurrency(cashSales),
                    "text-primary",
                  ],
                  [
                    `+ ${t("payments_received")}`,
                    formatCurrency(payments),
                    "text-success",
                  ],
                  [
                    `− ${t("expenses")}`,
                    formatCurrency(expensesTotal),
                    "text-warning",
                  ],
                  ...(supplierPayments > 0
                    ? [
                        [
                          `− ${t("supplier_paid")}`,
                          formatCurrency(supplierPayments),
                          "text-warning",
                        ],
                      ]
                    : []),
                  ...(nonCashIn > 0
                    ? [[`− ${t("non_cash_in")}`, formatCurrency(nonCashIn), "text-muted-foreground"]]
                    : []),
                  ...(nonCashOut > 0
                    ? [[`+ ${t("non_cash_out")}`, formatCurrency(nonCashOut), "text-muted-foreground"]]
                    : []),
                ].map(([k, v, cls]) => (
                  <div key={k} className="flex justify-between items-center">
                    <span className="text-muted-foreground">{k}</span>
                    <span className={`font-mono font-medium ${cls}`}>{v}</span>
                  </div>
                ))}
                <div className="h-px bg-border" />
                <div className="flex justify-between items-center">
                  <span className="font-display font-bold text-card-foreground">
                    {t("closing_cash")}
                  </span>
                  <span
                    className={`font-display font-bold text-xl font-mono ${closingCash < 0 ? "text-destructive" : "text-primary"}`}
                  >
                    {formatSignedCurrency(closingCash)}
                  </span>
                </div>
                {closingCash < 0 && (
                  <p className="text-xs text-destructive">{t("closing_cash_negative")}</p>
                )}
              </div>
            </motion.div>

            {transactions.length > 0 && (
              <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
                <div className="px-4 py-3 border-b border-border">
                  <h3 className="font-display font-semibold text-sm text-card-foreground">
                    {transactions.length}{" "}
                    {transactions.length !== 1
                      ? t("transactions")
                      : t("transaction")}
                  </h3>
                </div>
                <div className="divide-y divide-border max-h-64 overflow-y-auto">
                  {transactions.map((tt) => (
                    <div
                      key={tt.id}
                      className="flex items-center gap-3 px-4 py-2.5"
                    >
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-full font-medium shrink-0 ${
                          tt.type === "sale"
                            ? "bg-primary/10 text-primary"
                            : tt.type === "credit"
                              ? "bg-destructive/10 text-destructive"
                              : tt.type === "purchase"
                                ? "bg-warning/10 text-warning"
                                : "bg-success/10 text-success"
                        }`}
                      >
                        {tt.type === "sale"
                          ? t("cash_sale")
                          : tt.type === "credit"
                            ? t("udhar_credit")
                            : tt.type === "purchase"
                              ? t("purchase")
                              : tt.type === "supplier_payment"
                                ? t("supplier_paid")
                                : t("payment_wapsi")}
                      </span>
                      <p className="text-sm text-card-foreground truncate flex-1">
                        {tt.customerName || tt.description?.slice(0, 28) || "—"}
                      </p>
                      <p
                        className={`text-sm font-mono font-semibold shrink-0 ${
                          tt.type === "sale"
                            ? "text-primary"
                            : tt.type === "credit" || tt.type === "purchase"
                              ? "text-destructive"
                              : "text-success"
                        }`}
                      >
                        {tt.type === "payment" || tt.type === "supplier_payment"
                          ? "−"
                          : "+"}
                        {formatCurrency(tt.amount)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Action buttons */}
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={sendWhatsApp}
                style={{ backgroundColor: "#25D366", color: "white" }}
                className="flex items-center justify-center gap-2 py-3.5 rounded-xl font-semibold text-sm hover:opacity-90 transition"
              >
                <MessageCircle className="w-4 h-4" /> {t("whatsapp_summary")}
              </button>
              <button
                onClick={() => window.print()}
                className="flex items-center justify-center gap-2 py-3.5 bg-primary text-primary-foreground rounded-xl font-semibold text-sm hover:opacity-90 transition"
              >
                <Printer className="w-4 h-4" /> {t("print")}
              </button>
            </div>
            <p className="text-center text-xs text-muted-foreground">
              {t("whatsapp_summary_sub")}
            </p>
          </>
        )}
      </div>
    </>
  );
}
