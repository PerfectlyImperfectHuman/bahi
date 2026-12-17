import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, MessageCircle, Printer, ReceiptText, ShoppingBag, Wallet, Calculator, Trash2 } from "lucide-react";
import { addExpense, addTransaction, db, deleteExpense, deleteTransaction, EXPENSE_CATEGORIES, summarizeDay } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { amountOf } from "@/lib/calc";
import { useLanguage } from "@/contexts/LanguageContext";
import { useMode } from "@/contexts/ModeContext";
import { modeIncludes } from "@/lib/modeConfig";
import { useToday } from "@/hooks/useToday";
import { useBusy } from "@/hooks/useBusy";
import { useSettings } from "@/hooks/useData";
import { addDaysLocal, cn, dateInputToISO, formatCurrency, parseNonNegative, roundMoney, shareOnWhatsApp, sumMoney } from "@/lib/utils";
import { TopBar, IconButton } from "@/ui/TopBar";
import { Money } from "@/ui/Money";
import { Button } from "@/ui/Button";
import { Sheet } from "@/ui/Sheet";
import { AmountField } from "@/ui/AmountField";
import { inputClass } from "@/ui/Field";
import { MoneyInput } from "../items/ItemSheet";
import { dayHeader, timeOf } from "../shared";
import type { Expense, Transaction } from "@/types";

const openingKey = (d: string) => `openingCash:${d}`;
const countedKey = (d: string) => `countedCash:${d}`;
const readNum = (k: string) => parseNonNegative(localStorage.getItem(k) ?? "") ?? 0;

type Row =
  | { kind: "t"; at: string; t: Transaction; who: string }
  | { kind: "e"; at: string; e: Expense };

/**
 * Roznamcha: one day of the shop. How much cash should be in the galla,
 * what came in and went out, and every entry of the day.
 */
export default function DayScreen() {
  const tr = useTr();
  const { lang } = useLanguage();
  const { mode } = useMode();
  const settings = useSettings();
  const today = useToday();
  const navigate = useNavigate();
  const [date, setDate] = useState(today);
  const [sheet, setSheet] = useState<"sale" | "expense" | "opening" | "count" | null>(null);
  const [detail, setDetail] = useState<Row | null>(null);
  const [tick, setTick] = useState(0); // re-read opening/count after saving them

  useEffect(() => setDate(today), [today]);

  const data = useLiveQuery(async () => {
    const [txns, expenses, customers, suppliers] = await Promise.all([
      db.transactions.toArray(),
      db.expenses.toArray(),
      db.customers.toArray(),
      db.suppliers.toArray(),
    ]);
    return { txns, expenses, customers, suppliers };
  }, []);

  const view = useMemo(() => {
    if (!data) return null;
    const s = summarizeDay(date, data.txns, data.expenses);
    const y = summarizeDay(addDaysLocal(date, -1), data.txns, data.expenses);
    const cashIn = (x: typeof s) => roundMoney(x.cashSales + x.paymentsReceived - x.nonCashReceived);
    const cashOut = (x: typeof s) => roundMoney(x.expenses + x.supplierPayments - x.nonCashPaid);
    void tick;
    const opening = readNum(openingKey(date));
    const yOpening = localStorage.getItem(openingKey(addDaysLocal(date, -1)));
    const yCounted = localStorage.getItem(countedKey(addDaysLocal(date, -1)));
    const yesterdayClose =
      yCounted !== null ? readNum(countedKey(addDaysLocal(date, -1))) : yOpening !== null ? roundMoney(readNum(openingKey(addDaysLocal(date, -1))) + cashIn(y) - cashOut(y)) : null;
    const galla = roundMoney(opening + cashIn(s) - cashOut(s));
    const countedRaw = localStorage.getItem(countedKey(date));
    const counted = countedRaw !== null ? readNum(countedKey(date)) : null;

    const names = new Map<string, string>();
    for (const c of data.customers) names.set(c.id, c.name);
    for (const sp of data.suppliers) names.set(sp.id, sp.name);
    const inDay = (iso: string) => {
      const d = new Date(iso);
      const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return ymd === date;
    };
    const rows: Row[] = [
      ...data.txns.filter((t) => inDay(t.date)).map((t) => ({ kind: "t" as const, at: t.date, t, who: names.get(t.customerId || t.supplierId || "") ?? "" })),
      ...data.expenses.filter((e) => inDay(e.date)).map((e) => ({ kind: "e" as const, at: e.date, e })),
    ].sort((a, b) => b.at.localeCompare(a.at));

    const cashReceived = roundMoney(s.paymentsReceived - nonCashPayments(data.txns, date));
    return { s, opening, galla, counted, yesterdayClose, rows, cashReceived };
  }, [data, date, tick]);

  const s = view?.s;
  const nonCash = s ? roundMoney(s.nonCashReceived) : 0;
  const isToday = date === today;

  function summaryText(): string {
    if (!view || !s) return "";
    const L = (k: Parameters<typeof tr>[0], v: number) => `${tr(k)}: ${formatCurrency(v)}`;
    return [
      `*${settings?.shopName || "Bahi"} — ${tr("nav_day")}*`,
      dayHeader(date, tr, lang),
      "",
      L("opening_cash", view.opening),
      L("cash_sales", s.cashSales),
      L("cash_received", view.cashReceived),
      L("expenses", s.expenses),
      L("supplier_payments", roundMoney(s.supplierPayments - s.nonCashPaid)),
      `*${L("cash_in_galla", view.galla)}*`,
      "",
      L("udhar_given", s.creditGiven),
      ...(nonCash ? [L("non_cash_in", nonCash)] : []),
    ].join("\n");
  }

  return (
    <>
      <TopBar
        title={tr("nav_day")}
        actions={
          <>
            <IconButton label={tr("share")} onClick={() => shareOnWhatsApp(summaryText())}>
              <MessageCircle className="h-5 w-5" />
            </IconButton>
            <IconButton label={tr("print")} onClick={() => window.print()}>
              <Printer className="h-5 w-5" />
            </IconButton>
          </>
        }
      />
      <div className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-28 pt-3 lg:px-6 lg:pb-10">
        {/* Date stepper */}
        <div className="flex items-center gap-2">
          <IconButton label={tr("prev_day")} onClick={() => setDate(addDaysLocal(date, -1))}>
            <ChevronLeft className="h-5 w-5 rtl:rotate-180" />
          </IconButton>
          <label className="relative flex-1 text-center">
            <span className="text-base font-semibold">{dayHeader(date, tr, lang)}</span>
            <input
              type="date"
              value={date}
              max={today}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              aria-label={tr("change_date")}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
          <IconButton label={tr("next_day")} onClick={() => !isToday && setDate(addDaysLocal(date, 1))}>
            <ChevronRight className={cn("h-5 w-5 rtl:rotate-180", isToday && "opacity-30")} />
          </IconButton>
        </div>

        {!view || !s ? (
          <div className="h-72 animate-pulse rounded-2xl bg-muted" />
        ) : (
          <>
            {/* Galla */}
            <section className="print-area overflow-hidden rounded-2xl border border-border bg-card">
              <div className="p-5">
                <p className="text-sm text-muted-foreground">{tr("cash_in_galla")}</p>
                <Money value={view.galla} className="mt-0.5 block text-[2.25rem] font-bold leading-tight" />
                {view.counted !== null && (
                  <p
                    className={cn(
                      "mt-1 text-sm font-medium",
                      view.counted === view.galla ? "text-success" : view.counted < view.galla ? "text-destructive" : "text-warning",
                    )}
                  >
                    {view.counted === view.galla
                      ? tr("count_matches")
                      : view.counted < view.galla
                        ? tr("count_short", { amount: formatCurrency(view.galla - view.counted) })
                        : tr("count_over", { amount: formatCurrency(view.counted - view.galla) })}
                  </p>
                )}
              </div>
              <dl className="divide-y divide-border border-t border-border text-[0.9375rem]">
                <Line label={tr("opening_cash")} value={view.opening} onClick={() => setSheet("opening")} hint={view.opening === 0 ? tr("tap_to_set") : undefined} />
                <Line label={tr("cash_sales")} value={s.cashSales} sign="+" count={s.salesCount} />
                <Line label={tr("cash_received")} value={view.cashReceived} sign="+" count={s.paymentCount} />
                <Line label={tr("expenses")} value={s.expenses} sign="−" count={s.expenseCount} />
                <Line label={tr("supplier_payments")} value={roundMoney(s.supplierPayments - s.nonCashPaid)} sign="−" count={s.supplierPaymentCount} />
              </dl>
              <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border bg-muted/40 px-5 py-3 text-sm text-muted-foreground">
                <span>
                  {tr("udhar_given")} <Money value={s.creditGiven} tone={s.creditGiven ? "gave" : "muted"} className="font-medium" />
                </span>
                {nonCash > 0 && (
                  <span>
                    {tr("non_cash_in")} <Money value={nonCash} className="font-medium" />
                  </span>
                )}
              </div>
              <div className="border-t border-border p-3">
                <Button variant="ghost" size="md" block icon={<Calculator className="h-4 w-4" />} onClick={() => setSheet("count")}>
                  {view.counted === null ? tr("count_galla") : tr("recount_galla")}
                </Button>
              </div>
            </section>

            {/* What happens most at a counter */}
            {isToday && (
              <div className={cn("grid gap-2", modeIncludes(mode, "advanced") ? "grid-cols-3" : "grid-cols-2")}>
                <ActionTile icon={<ShoppingBag className="h-5 w-5" />} label={tr("cash_sale")} onClick={() => setSheet("sale")} tone="got" />
                <ActionTile icon={<Wallet className="h-5 w-5" />} label={tr("expense")} onClick={() => setSheet("expense")} tone="gave" />
                {modeIncludes(mode, "advanced") && <ActionTile icon={<ReceiptText className="h-5 w-5" />} label={tr("new_bill")} onClick={() => navigate("/bill")} tone="plain" />}
              </div>
            )}

            {/* Entries */}
            <section>
              <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
                {tr("entries")} · {view.rows.length}
              </h2>
              {view.rows.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-border px-6 py-8 text-center text-muted-foreground">{tr("no_entries_day")}</p>
              ) : (
                <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                  {view.rows.map((r) => (
                    <li key={r.kind === "t" ? r.t.id : r.e.id}>
                      <RowView r={r} onOpen={() => setDetail(r)} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>

      <QuickMoneySheet
        open={sheet === "sale"}
        onClose={() => setSheet(null)}
        title={tr("cash_sale")}
        tone="got"
        notePh={tr("cash_sale_ph")}
        onSave={async (amount, note) => {
          const t = await addTransaction({ type: "sale", amount, description: note, date: isToday ? new Date().toISOString() : dateInputToISO(date) });
          toast.success(tr("saved"), { action: { label: tr("undo"), onClick: () => void deleteTransaction(t.id) } });
        }}
      />
      <QuickMoneySheet
        open={sheet === "expense"}
        onClose={() => setSheet(null)}
        title={tr("expense")}
        tone="gave"
        notePh={tr("note_ph_expense")}
        categories
        onSave={async (amount, note, category) => {
          const e = await addExpense({ amount, note, category: category || "Other", date: isToday ? new Date().toISOString() : dateInputToISO(date) });
          toast.success(tr("saved"), { action: { label: tr("undo"), onClick: () => void deleteExpense(e.id) } });
        }}
      />
      <CashSheet
        open={sheet === "opening"}
        onClose={() => setSheet(null)}
        title={tr("opening_cash")}
        hint={tr("opening_hint")}
        initial={view?.opening ?? 0}
        suggestion={view?.yesterdayClose ?? null}
        suggestionLabel={tr("use_yesterday_close")}
        onSave={(v) => {
          if (v === null) localStorage.removeItem(openingKey(date));
          else localStorage.setItem(openingKey(date), String(v));
          setTick((x) => x + 1);
        }}
      />
      <CashSheet
        open={sheet === "count"}
        onClose={() => setSheet(null)}
        title={tr("count_galla")}
        hint={tr("count_hint", { amount: formatCurrency(view?.galla ?? 0) })}
        initial={view?.counted ?? 0}
        suggestion={null}
        suggestionLabel=""
        onSave={(v) => {
          if (v === null) localStorage.removeItem(countedKey(date));
          else localStorage.setItem(countedKey(date), String(v));
          setTick((x) => x + 1);
        }}
      />
      <DayEntrySheet row={detail} onClose={() => setDetail(null)} />
    </>
  );
}

/** Payments received in the day that were not cash (bank / wallet / cheque). */
function nonCashPayments(txns: Transaction[], ymd: string): number {
  return sumMoney(
    txns
      .filter((t) => t.type === "payment" && t.method && t.method !== "cash")
      .filter((t) => {
        const d = new Date(t.date);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` === ymd;
      })
      .map((t) => t.amount),
  );
}

function Line({ label, value, sign, count, onClick, hint }: { label: string; value: number; sign?: "+" | "−"; count?: number; onClick?: () => void; hint?: string }) {
  const body = (
    <>
      <dt className="flex min-w-0 items-baseline gap-2">
        <span className="w-4 shrink-0 text-center text-muted-foreground">{sign ?? ""}</span>
        <span className="truncate">{label}</span>
        {!!count && <span className="text-xs text-muted-foreground">({count})</span>}
        {hint && <span className="text-xs font-medium text-primary">{hint}</span>}
      </dt>
      <dd>
        <Money value={value} tone={value === 0 ? "muted" : sign === "+" ? "got" : sign === "−" ? "gave" : "plain"} className="font-medium" />
      </dd>
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className="flex w-full items-center justify-between gap-3 px-5 py-3 text-start hover:bg-muted/50">
      {body}
    </button>
  ) : (
    <div className="flex items-center justify-between gap-3 px-5 py-3">{body}</div>
  );
}

function ActionTile({ icon, label, onClick, tone }: { icon: React.ReactNode; label: string; onClick: () => void; tone: "got" | "gave" | "plain" }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-card px-2 py-3.5 text-sm font-medium transition-colors hover:bg-muted active:bg-secondary"
    >
      <span
        className={cn(
          "grid h-10 w-10 place-items-center rounded-full",
          tone === "got" ? "bg-success/10 text-success" : tone === "gave" ? "bg-destructive/10 text-destructive" : "bg-accent text-accent-foreground",
        )}
      >
        {icon}
      </span>
      {label}
    </button>
  );
}

function RowView({ r, onOpen }: { r: Row; onOpen: () => void }) {
  const tr = useTr();
  const { lang } = useLanguage();
  let title = "";
  let sub = "";
  let tone: "got" | "gave" | "plain" | "muted" = "plain";
  let to: string | null = null;
  if (r.kind === "e") {
    title = r.e.note || r.e.category;
    sub = `${tr("expense")} · ${r.e.category}`;
    tone = "gave";
  } else {
    const t = r.t;
    const label: Record<Transaction["type"], string> = {
      sale: tr("cash_sale"),
      credit: tr("udhar"),
      payment: tr("payment_received"),
      purchase: tr("goods_taken"),
      supplier_payment: tr("payment_made"),
    };
    title = r.who || (t.items?.length ? t.items.map((i) => i.name).join(", ") : t.description) || label[t.type];
    sub = label[t.type] + (t.method && t.method !== "cash" ? ` · ${tr(t.method === "bank" ? "method_bank" : t.method === "wallet" ? "method_wallet" : "method_cheque")}` : "");
    tone = t.type === "sale" || t.type === "payment" ? "got" : t.type === "credit" ? "gave" : t.type === "supplier_payment" ? "gave" : "plain";
    if (t.customerId && (t.type === "credit" || t.type === "payment")) to = `/khata/c/${t.customerId}`;
    else if (t.supplierId) to = `/khata/s/${t.supplierId}`;
  }
  const amount = r.kind === "e" ? r.e.amount : r.t.amount;
  const inner = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        <span className="block truncate text-sm text-muted-foreground">
          {timeOf(r.at, lang)} · {sub}
        </span>
      </span>
      <Money value={amount} tone={tone} className="shrink-0 font-semibold" />
    </>
  );
  const cls = "flex min-h-[3.75rem] w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-muted/50 active:bg-muted";
  return to ? (
    <Link to={to} className={cls}>
      {inner}
    </Link>
  ) : (
    <button type="button" onClick={onOpen} className={cls}>
      {inner}
    </button>
  );
}

/** Cash sale / expense: amount, optional note (and category for expenses). */
function QuickMoneySheet({
  open,
  onClose,
  title,
  tone,
  notePh,
  categories,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  tone: "got" | "gave";
  notePh: string;
  categories?: boolean;
  onSave: (amount: number, note: string, category?: string) => Promise<void>;
}) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [cat, setCat] = useState("");
  useEffect(() => {
    if (open) {
      setAmount("");
      setNote("");
      setCat("");
    }
  }, [open]);
  const value = amountOf(amount);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <Button
          size="lg"
          block
          variant={tone}
          loading={busy}
          disabled={!value}
          onClick={() =>
            value &&
            run(async () => {
              await onSave(value, note.trim(), cat);
              onClose();
            })
          }
        >
          {value ? `${tr("save")} · ${formatCurrency(value)}` : tr("save")}
        </Button>
      }
    >
      <div className="space-y-4">
        <AmountField label={tr("amount")} value={amount} onChange={setAmount} tone={tone} autoFocus />
        {categories && (
          <div className="flex flex-wrap gap-1.5">
            {EXPENSE_CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={cat === c}
                onClick={() => setCat(cat === c ? "" : c)}
                className={cn("h-9 rounded-full border px-3.5 text-sm", cat === c ? "border-primary bg-accent text-accent-foreground" : "border-input bg-card hover:bg-muted")}
              >
                {tr(EXPENSE_KEY[c] ?? "exp_other")}
              </button>
            ))}
          </div>
        )}
        <div>
          <label htmlFor="quick-note" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("note")} · {tr("optional")}
          </label>
          <input id="quick-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={notePh} className={inputClass} />
        </div>
      </div>
    </Sheet>
  );
}

const EXPENSE_KEY: Record<string, Parameters<ReturnType<typeof useTr>>[0]> = {
  Rent: "exp_rent",
  Electricity: "exp_electricity",
  Salary: "exp_salary",
  Transport: "exp_transport",
  "Tea / Food": "exp_food",
  Repairs: "exp_repairs",
  Other: "exp_other",
};

function CashSheet({
  open,
  onClose,
  title,
  hint,
  initial,
  suggestion,
  suggestionLabel,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  hint: string;
  initial: number;
  suggestion: number | null;
  suggestionLabel: string;
  onSave: (v: number | null) => void;
}) {
  const tr = useTr();
  const [v, setV] = useState("");
  useEffect(() => {
    if (open) setV(initial ? String(initial) : "");
  }, [open, initial]);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <Button
          size="lg"
          block
          onClick={() => {
            onSave(v.trim() === "" ? null : parseNonNegative(v) ?? 0);
            onClose();
          }}
        >
          {tr("save")}
        </Button>
      }
    >
      <p className="mb-3 text-sm text-muted-foreground">{hint}</p>
      <MoneyInput id="cash-amount" label={title} value={v} onChange={setV} strong />
      {suggestion !== null && suggestion > 0 && (
        <button type="button" onClick={() => setV(String(suggestion))} className="mt-2 rounded-full border border-primary/40 bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground">
          {suggestionLabel}: <span className="num" dir="ltr">{formatCurrency(suggestion)}</span>
        </button>
      )}
    </Sheet>
  );
}

/** Cash sale or expense of the day: details and delete. */
function DayEntrySheet({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const tr = useTr();
  const { lang } = useLanguage();
  const [busy, run] = useBusy();
  if (!row) return <Sheet open={false} onClose={onClose} title="">{null}</Sheet>;
  const amount = row.kind === "e" ? row.e.amount : row.t.amount;
  const items = row.kind === "t" ? row.t.items ?? [] : [];
  return (
    <Sheet
      open
      onClose={onClose}
      title={row.kind === "e" ? tr("expense") : tr("cash_sale")}
      subtitle={`${dayHeader(row.at.slice(0, 10), tr, lang)} · ${timeOf(row.at, lang)}`}
      focusField={false}
      footer={
        <Button
          variant="danger-ghost"
          size="lg"
          block
          loading={busy}
          icon={<Trash2 className="h-5 w-5" />}
          onClick={() =>
            run(async () => {
              if (row.kind === "e") await deleteExpense(row.e.id);
              else await deleteTransaction(row.t.id);
              toast.success(tr("deleted_to_bin"));
              onClose();
            })
          }
        >
          {tr("delete")}
        </Button>
      }
    >
      <Money value={amount} className="block text-4xl font-bold" tone={row.kind === "e" ? "gave" : "got"} />
      {row.kind === "e" && (
        <p className="mt-2 text-muted-foreground">
          {tr(EXPENSE_KEY[row.e.category] ?? "exp_other")}
          {row.e.note ? ` · ${row.e.note}` : ""}
        </p>
      )}
      {row.kind === "t" && row.t.description && !items.length && <p className="mt-2 text-muted-foreground">{row.t.description}</p>}
      {items.length > 0 && (
        <ul className="mt-4 divide-y divide-border rounded-2xl border border-border">
          {items.map((it, i) => (
            <li key={i} className="flex justify-between gap-3 px-4 py-2.5">
              <span className="min-w-0 truncate">
                {it.name} <span className="num text-sm text-muted-foreground">×{it.qty}</span>
              </span>
              <Money value={roundMoney(it.qty * it.unitPrice)} />
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
