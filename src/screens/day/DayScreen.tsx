import { useBranchId, useBranchNames } from "@/hooks/useBranch";
import { searchScore } from "@/lib/textMatch";
import { useCan } from "@/hooks/useActor";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { ArrowLeftRight, Calculator, CalendarDays, ChevronLeft, ChevronRight, MessageCircle, Printer, ReceiptText, Search, ShoppingBag, TrendingUp, Wallet } from "lucide-react";
import {
  addCashMove,
  addExpense,
  addTransaction,
  db,
  deleteCashMove,
  deleteExpense,
  deleteTransaction,
  dayProfit,
  loadGalla,
  methodTotals,
  setDayCash,
  setDayCount,
  updateCashMove,
  updateExpense,
  updateTransaction,
  type GallaDay,
} from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useMode } from "@/contexts/ModeContext";
import { modeIncludes } from "@/lib/modeConfig";
import { useToday } from "@/hooks/useToday";
import { useSettings } from "@/hooks/useData";
import { addDaysLocal, cn, dateInputToISO, formatCurrency, shareOnWhatsApp, toLocalDateInput } from "@/lib/utils";
import { TopBar, IconButton } from "@/ui/TopBar";
import { Money } from "@/ui/Money";
import { Button } from "@/ui/Button";
import { Chips } from "@/ui/Segmented";
import { inputClass } from "@/ui/Field";
import { dayHeader, expenseLabel, timeOf } from "../shared";
import { CashMoveSheet, CountSheet, DayEntrySheet, OpeningSheet, PastDaysSheet, QuickMoneySheet, type Method, type Row } from "./DaySheets";
import type { Transaction } from "@/types";

type Filter = "all" | "sales" | "khata" | "expenses" | "suppliers" | "galla";

function groupOf(r: Row): Exclude<Filter, "all"> {
  if (r.kind === "e") return "expenses";
  if (r.kind === "m") return "galla";
  const t = r.t;
  if (t.type === "purchase" || t.type === "supplier_payment") return "suppliers";
  if (t.type === "credit" || t.type === "payment" || (t.type === "return" && t.toKhata)) return "khata";
  return "sales";
}

/**
 * Roznamcha: one day of the shop. How much cash should be in the galla (it
 * carries over from the day before), what came in and went out, what moved
 * outside the galla (JazzCash, bank), and every entry of the day.
 */
export default function DayScreen() {
  const tr = useTr();
  const { lang } = useLanguage();
  const { mode } = useMode();
  const settings = useSettings();
  const today = useToday();
  // Pro branches: this phone's branch has its own galla and day book.
  const branch = useBranchId();
  const branchNames = useBranchNames();
  const navigate = useNavigate();
  const [date, setDate] = useState(today);
  const [sheet, setSheet] = useState<"sale" | "expense" | "move" | "opening" | "count" | "past" | null>(null);
  const [detail, setDetail] = useState<Row | null>(null);
  const [editing, setEditing] = useState<Row | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const advanced = modeIncludes(mode, "advanced");

  useEffect(() => setDate(today), [today]);
  useEffect(() => {
    setFilter("all");
    setQ("");
  }, [date]);

  // This day and the 62 before it (for the galla carried over), through the date indexes.
  const data = useLiveQuery(async () => {
    const g = await loadGalla(date, undefined, branch);
    const ids = Array.from(new Set(g.txns.filter((t) => toLocalDateInput(t.date) === date).map((t) => t.customerId || t.supplierId || "").filter(Boolean)));
    const [customers, suppliers] = await Promise.all([db.customers.bulkGet(ids), db.suppliers.bulkGet(ids)]);
    const names = new Map<string, string>();
    for (const p of [...customers, ...suppliers]) if (p) names.set(p.id, p.name);
    return { ...g, names, dayCash: g.cash[g.cash.length - 1] };
  }, [date, branch]);

  const view = useMemo(() => {
    if (!data) return null;
    const day = data.book[data.book.length - 1];
    const prev = data.book.length > 1 ? data.book[data.book.length - 2] : null;
    const carried = prev && (prev.openingFrom !== "none" || prev.counted !== null) ? prev.close : null;
    const inDay = (iso: string) => toLocalDateInput(iso) === date;
    const rows: Row[] = [
      ...data.txns.filter((t) => inDay(t.date) && !t.opening).map((t) => ({ kind: "t" as const, at: t.date, t, who: data.names.get(t.customerId || t.supplierId || "") ?? "" })),
      ...data.expenses.filter((e) => inDay(e.date)).map((e) => ({ kind: "e" as const, at: e.date, e })),
      ...data.moves.filter((m) => inDay(m.date)).map((m) => ({ kind: "m" as const, at: m.date, m })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    const methods = methodTotals(date, data.txns, data.expenses);
    const profit = dayProfit(date, data.txns);
    return { day, carried, rows, methods, profit, book: data.book, countedAt: data.dayCash?.countedAt, countNotes: data.dayCash?.countNotes };
  }, [data, date]);

  const day = view?.day ?? null;
  const f = day?.flows;
  const { inGalla, countGap } = gallaNow(day);
  const isToday = date === today;
  const when = () => (isToday ? new Date().toISOString() : dateInputToISO(date));

  const shown = useMemo(() => {
    if (!view) return [];
    const term = q.trim().toLowerCase();
    const digits = term.replace(/\D/g, "");
    return view.rows.filter((r) => {
      if (filter !== "all" && groupOf(r) !== filter) return false;
      if (!term) return true;
      const amount = r.kind === "e" ? r.e.amount : r.kind === "m" ? r.m.amount : r.t.amount;
      if (digits && String(Math.round(amount)).includes(digits)) return true;
      const words =
        r.kind === "e"
          ? `${r.e.note} ${expenseLabel(r.e.category, tr)}`
          : r.kind === "m"
            ? r.m.note
            : `${r.who} ${r.t.description} ${r.t.items?.map((i) => i.name).join(" ") ?? ""} ${r.t.receiptNo ?? ""}`;
      return words.toLowerCase().includes(term) || searchScore(term, words) > 0;
    });
  }, [view, filter, q, tr]);

  const groupsPresent = useMemo(() => new Set(view?.rows.map(groupOf) ?? []), [view]);

  // Swipe across the screen to go a day back or forward.
  const touch = useRef<{ x: number; y: number } | null>(null);
  function onTouchStart(e: React.TouchEvent) {
    const el = e.target as HTMLElement;
    if (el.closest("input, textarea, .overflow-x-auto, [role=dialog]")) return (touch.current = null);
    touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }
  function onTouchEnd(e: React.TouchEvent) {
    const s = touch.current;
    touch.current = null;
    if (!s) return;
    const dx = e.changedTouches[0].clientX - s.x;
    const dy = e.changedTouches[0].clientY - s.y;
    if (Math.abs(dx) < 70 || Math.abs(dy) > 45) return;
    const forward = lang === "ur" ? dx > 0 : dx < 0;
    if (forward) {
      if (!isToday) setDate(addDaysLocal(date, 1));
    } else setDate(addDaysLocal(date, -1));
  }

  function summaryText(): string {
    if (!day || !f || !view) return "";
    const L = (k: Parameters<typeof tr>[0], v: number, sign = "") => `${sign}${tr(k)}: ${formatCurrency(v)}`;
    const m = view.methods;
    const outside = (["wallet", "bank", "cheque"] as const)
      .filter((k) => m[k].in || m[k].out)
      .map((k) => `${tr(k === "bank" ? "method_bank" : k === "wallet" ? "method_wallet" : "method_cheque")}: +${formatCurrency(m[k].in)} / −${formatCurrency(m[k].out)}`);
    return [
      `*${settings?.shopName || tr("app_name")} — ${tr("day_summary_title")}*`,
      dayHeader(date, tr, lang),
      "",
      L("opening_cash", day.opening),
      L("cash_sales", f.sales, "+ "),
      L("cash_received", f.received, "+ "),
      ...(f.added ? [L("cash_added", f.added, "+ ")] : []),
      L("expenses", f.expenses, "− "),
      L("supplier_payments", f.suppliers, "− "),
      ...(f.returns ? [L("returns_paid", f.returns, "− ")] : []),
      ...(f.takenOut ? [L("cash_taken_out", f.takenOut, "− ")] : []),
      ...(countGap ? [L(countGap < 0 ? "count_short_line" : "count_over_line", Math.abs(countGap), countGap < 0 ? "− " : "+ ")] : []),
      `*${L("cash_in_galla", inGalla)}*`,
      ...(day.counted !== null
        ? [
            `${tr("count_total")}: ${formatCurrency(day.counted)} (${
              day.diff === 0 ? "✓" : tr(day.diff! < 0 ? "short_amount" : "over_amount", { amount: formatCurrency(Math.abs(day.diff!)) })
            })`,
          ]
        : []),
      "",
      L("udhar_given", f.udharGiven),
      ...(outside.length ? ["", `${tr("outside_galla")}:`, ...outside] : []),
      ...(advanced && view.profit.revenue > 0 ? ["", L("day_profit", view.profit.profit)] : []),
    ].join("\n");
  }

  const canCash = useCan("cashOut");
  const tiles = (isToday && advanced ? 1 : 0) + (canCash ? 3 : 1);

  return (
    <>
      <TopBar
        title={tr("nav_day")}
        subtitle={branch ? tr("branch_at", { name: branchNames.get(branch) ?? "" }) : undefined}
        actions={
          <>
            <IconButton label={tr("past_days")} onClick={() => setSheet("past")}>
              <CalendarDays className="h-5 w-5" />
            </IconButton>
            <IconButton label={tr("share")} onClick={() => shareOnWhatsApp(summaryText())}>
              <MessageCircle className="h-5 w-5" />
            </IconButton>
            <IconButton label={tr("print")} onClick={() => window.print()}>
              <Printer className="h-5 w-5" />
            </IconButton>
          </>
        }
      />
      <div className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-28 pt-3 lg:px-6 lg:pb-10" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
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
          <IconButton label={tr("next_day")} disabled={isToday} onClick={() => setDate(addDaysLocal(date, 1))}>
            <ChevronRight className={cn("h-5 w-5 rtl:rotate-180", isToday && "opacity-30")} />
          </IconButton>
        </div>

        {!view || !day || !f ? (
          <div className="h-72 animate-pulse rounded-2xl bg-muted" />
        ) : (
          <>
            {/* Galla */}
            <section className="overflow-hidden rounded-2xl border border-border bg-card" aria-label={tr("cash_in_galla")}>
              <div className="p-5">
                <p className="text-sm text-muted-foreground">{tr("cash_in_galla")}</p>
                <Money value={inGalla} signed tone={inGalla < 0 ? "gave" : "plain"} className="mt-0.5 block text-[2.25rem] font-bold leading-tight" />
                {inGalla < 0 && <p className="mt-1 text-sm text-destructive">{tr("galla_negative")}</p>}
                {day.counted !== null && day.diff !== null && (
                  <p className={cn("mt-1 text-sm font-medium", day.diff === 0 ? "text-success" : day.diff < 0 ? "text-destructive" : "text-warning")}>
                    {day.diff === 0
                      ? tr("count_matches")
                      : day.diff < 0
                        ? tr("count_short", { amount: formatCurrency(-day.diff) })
                        : tr("count_over", { amount: formatCurrency(day.diff) })}
                    {view.countedAt && <span className="font-normal text-muted-foreground"> · {tr("counted_at", { time: timeOf(view.countedAt, lang) })}</span>}
                  </p>
                )}
              </div>
              <dl className="divide-y divide-border border-t border-border text-[0.9375rem]">
                <Line
                  label={tr("opening_cash")}
                  value={day.opening}
                  onClick={canCash ? () => setSheet("opening") : undefined}
                  hint={day.openingFrom === "carried" ? tr("opening_carried") : day.openingFrom === "none" ? tr("tap_to_set") : undefined}
                  hintMuted={day.openingFrom === "carried"}
                />
                <Line label={tr("cash_sales")} value={f.sales} sign="+" />
                <Line label={tr("cash_received")} value={f.received} sign="+" />
                {f.added > 0 && <Line label={tr("cash_added")} value={f.added} sign="+" />}
                <Line label={tr("expenses")} value={f.expenses} sign="−" />
                <Line label={tr("supplier_payments")} value={f.suppliers} sign="−" />
                {f.returns > 0 && <Line label={tr("returns_paid")} value={f.returns} sign="−" />}
                {f.takenOut > 0 && <Line label={tr("cash_taken_out")} value={f.takenOut} sign="−" />}
                {countGap !== 0 && <Line label={tr(countGap < 0 ? "count_short_line" : "count_over_line")} value={Math.abs(countGap)} sign={countGap < 0 ? "−" : "+"} />}
              </dl>
              <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border bg-muted/40 px-5 py-3 text-sm text-muted-foreground">
                <span>
                  {tr("udhar_given")} <Money value={f.udharGiven} tone={f.udharGiven ? "gave" : "muted"} className="font-medium" />
                </span>
                {(day.openingFrom !== "none" || day.counted !== null) && (
                  <span>{tr("tomorrow_starts", { amount: formatCurrency(day.close) })}</span>
                )}
              </div>
              <div className="border-t border-border p-3">
                <Button variant="ghost" size="md" block icon={<Calculator className="h-4 w-4" />} onClick={() => setSheet("count")}>
                  {day.counted === null ? tr("count_galla") : tr("recount_galla")}
                </Button>
              </div>
            </section>

            {/* What happens most at a counter */}
            <div className={cn("grid gap-2", tiles === 4 ? "grid-cols-4" : tiles === 3 ? "grid-cols-3" : tiles === 2 ? "grid-cols-2" : "grid-cols-1")}>
              <ActionTile icon={<ShoppingBag className="h-5 w-5" />} label={tr("cash_sale")} onClick={() => setSheet("sale")} tone="got" />
              {canCash && <ActionTile icon={<Wallet className="h-5 w-5" />} label={tr("expense")} onClick={() => setSheet("expense")} tone="gave" />}
              {canCash && <ActionTile icon={<ArrowLeftRight className="h-5 w-5" />} label={tr("galla_in_out")} onClick={() => setSheet("move")} tone="plain" />}
              {isToday && advanced && <ActionTile icon={<ReceiptText className="h-5 w-5" />} label={tr("new_bill")} onClick={() => navigate("/bill")} tone="plain" />}
            </div>
            {!isToday && <p className="-mt-2 text-center text-sm text-muted-foreground">{tr("adding_to_day", { day: dayHeader(date, tr, lang) })}</p>}

            {/* Money that never touched the galla */}
            {(["wallet", "bank", "cheque"] as const).some((k) => view.methods[k].in || view.methods[k].out) && (
              <section className="rounded-2xl border border-border bg-card">
                <h2 className="px-5 pt-3 text-sm font-semibold text-muted-foreground">{tr("outside_galla")}</h2>
                <dl className="divide-y divide-border text-[0.9375rem]">
                  {(["wallet", "bank", "cheque"] as const)
                    .filter((k) => view.methods[k].in || view.methods[k].out)
                    .map((k) => (
                      <div key={k} className="flex items-center justify-between gap-3 px-5 py-3">
                        <dt className="min-w-0 truncate">{tr(k === "bank" ? "method_bank" : k === "wallet" ? "method_wallet" : "method_cheque")}</dt>
                        <dd className="flex shrink-0 gap-3 text-sm">
                          {view.methods[k].in > 0 && (
                            <span className="text-success">
                              +<Money value={view.methods[k].in} tone="got" className="font-medium" />
                            </span>
                          )}
                          {view.methods[k].out > 0 && (
                            <span className="text-destructive">
                              −<Money value={view.methods[k].out} tone="gave" className="font-medium" />
                            </span>
                          )}
                        </dd>
                      </div>
                    ))}
                </dl>
              </section>
            )}

            {/* Profit on what was sold (needs purchase prices) */}
            {advanced && view.profit.revenue > 0 && (
              <section className="flex items-start gap-3 rounded-2xl border border-border bg-card px-5 py-3.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground">
                  <TrendingUp className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-muted-foreground">{tr("day_profit")}</p>
                  <Money value={view.profit.profit} signed tone={view.profit.profit < 0 ? "gave" : "got"} className="block text-lg font-semibold" />
                  {view.profit.unknown > 0 && <p className="mt-0.5 text-xs text-muted-foreground">{tr("day_profit_unknown", { n: view.profit.unknown })}</p>}
                </div>
              </section>
            )}

            {/* Entries */}
            <section aria-label={tr("entries")}>
              <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
                {tr("entries")} · {view.rows.length}
              </h2>
              {view.rows.length > 5 && groupsPresent.size > 1 && (
                <div className="mb-3">
                  <Chips
                    value={filter}
                    onChange={setFilter}
                    options={[
                      { value: "all", label: tr("filter_all") },
                      ...(["sales", "khata", "expenses", "suppliers", "galla"] as const)
                        .filter((g) => groupsPresent.has(g))
                        .map((g) => ({
                          value: g,
                          label: tr(g === "sales" ? "filter_sales" : g === "khata" ? "filter_khata" : g === "expenses" ? "expenses" : g === "suppliers" ? "suppliers" : "filter_galla"),
                        })),
                    ]}
                  />
                </div>
              )}
              {view.rows.length > 10 && (
                <div className="relative mb-3">
                  <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("search_day")} aria-label={tr("search_day")} className={cn(inputClass, "ps-9")} />
                </div>
              )}
              {view.rows.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-border px-6 py-8 text-center text-muted-foreground">{tr("no_entries_day")}</p>
              ) : shown.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-border px-6 py-8 text-center text-muted-foreground">{tr("no_entries_match")}</p>
              ) : (
                <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                  {shown.map((r) => (
                    <li key={r.kind === "t" ? r.t.id : r.kind === "e" ? r.e.id : r.m.id}>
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
        onSave={async (amount, note, method) => {
          const t = await addTransaction({ type: "sale", amount, description: note, method, date: when() });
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
        onSave={async (amount, note, method, category) => {
          const e = await addExpense({ amount, note, category: category || "Other", method, date: when() });
          toast.success(tr("saved"), { action: { label: tr("undo"), onClick: () => void deleteExpense(e.id) } });
        }}
      />
      <QuickMoneySheet
        open={!!editing && editing.kind !== "m"}
        onClose={() => setEditing(null)}
        title={tr(editing?.kind === "e" ? "edit_expense" : "edit_sale")}
        tone={editing?.kind === "e" ? "gave" : "got"}
        notePh={editing?.kind === "e" ? tr("note_ph_expense") : tr("cash_sale_ph")}
        categories={editing?.kind === "e"}
        initial={
          editing?.kind === "e"
            ? { amount: editing.e.amount, note: editing.e.note, category: editing.e.category, method: editing.e.method ?? "cash" }
            : editing?.kind === "t"
              ? { amount: editing.t.amount, note: editing.t.description ?? "", method: (editing.t.method as Method | undefined) ?? "cash" }
              : undefined
        }
        onSave={async (amount, note, method, category) => {
          if (editing?.kind === "e") await updateExpense(editing.e.id, { amount, note, category: category || "Other", method });
          else if (editing?.kind === "t") await updateTransaction(editing.t.id, { amount, description: note, method });
          toast.success(tr("saved"));
        }}
      />
      <CashMoveSheet
        open={sheet === "move" || editing?.kind === "m"}
        onClose={() => {
          setSheet(null);
          setEditing(null);
        }}
        initial={editing?.kind === "m" ? { direction: editing.m.direction, amount: editing.m.amount, note: editing.m.note } : undefined}
        onSave={async (direction, amount, note) => {
          if (editing?.kind === "m") {
            await updateCashMove(editing.m.id, { direction, amount, note });
            toast.success(tr("saved"));
          } else {
            const m = await addCashMove({ direction, amount, note, date: when() });
            toast.success(tr("saved"), { action: { label: tr("undo"), onClick: () => void deleteCashMove(m.id) } });
          }
        }}
      />
      <OpeningSheet open={sheet === "opening"} onClose={() => setSheet(null)} day={day} carried={view?.carried ?? null} onSave={(v) => setDayCash(date, "opening", v)} />
      <CountSheet
        open={sheet === "count"}
        onClose={() => setSheet(null)}
        day={day}
        countNotes={view?.countNotes}
        onSave={async (counted, notes, takeHome) => {
          await setDayCount(date, counted, day?.expected ?? 0, notes);
          if (counted !== null && takeHome > 0) await addCashMove({ direction: "out", amount: takeHome, note: tr("move_why_home"), date: when() });
          toast.success(tr("saved"));
        }}
      />
      <PastDaysSheet open={sheet === "past"} onClose={() => setSheet(null)} book={view?.book ?? []} onPick={setDate} />
      <DayEntrySheet
        row={detail}
        onClose={() => setDetail(null)}
        onEdit={(r) => {
          setDetail(null);
          setEditing(r);
        }}
      />

      {day && f && view && createPortal(<DayPrint day={day} date={date} profit={advanced && view.profit.revenue > 0 ? view.profit.profit : null} />, document.body)}
    </>
  );
}

/** What is in the galla right now. Once it is counted, the count is the truth:
 *  the gap goes in as its own line so the lines still add up. */
function gallaNow(day: GallaDay | null): { inGalla: number; countGap: number } {
  if (!day) return { inGalla: 0, countGap: 0 };
  if (day.counted === null) return { inGalla: day.expected, countGap: 0 };
  return { inGalla: day.close, countGap: day.diff ?? 0 };
}

/** The day on the 58 mm printer. */
function DayPrint({ day, date, profit }: { day: GallaDay; date: string; profit: number | null }) {
  const tr = useTr();
  const { lang } = useLanguage();
  const settings = useSettings();
  const f = day.flows;
  const { inGalla, countGap } = gallaNow(day);
  const L = ({ k, v, s = "" }: { k: Parameters<typeof tr>[0]; v: number; s?: string }) => (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 4 }}>
      <span>
        {s}
        {tr(k)}
      </span>
      <span>{formatCurrency(v)}</span>
    </div>
  );
  return (
    <div className="receipt-print-area hidden print:block">
      <div className="receipt-58" style={{ fontFamily: "monospace", fontSize: 10, padding: "2mm" }}>
        <div style={{ textAlign: "center", fontWeight: 700, fontSize: 13 }}>{settings?.shopName || tr("app_name")}</div>
        <div style={{ textAlign: "center" }}>
          {tr("day_summary_title")} · {dayHeader(date, tr, lang)}
        </div>
        <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
        <L k="opening_cash" v={day.opening} />
        <L k="cash_sales" v={f.sales} s="+ " />
        <L k="cash_received" v={f.received} s="+ " />
        {f.added > 0 && <L k="cash_added" v={f.added} s="+ " />}
        <L k="expenses" v={f.expenses} s="- " />
        <L k="supplier_payments" v={f.suppliers} s="- " />
        {f.returns > 0 && <L k="returns_paid" v={f.returns} s="- " />}
        {f.takenOut > 0 && <L k="cash_taken_out" v={f.takenOut} s="- " />}
        {countGap !== 0 && <L k={countGap < 0 ? "count_short_line" : "count_over_line"} v={Math.abs(countGap)} s={countGap < 0 ? "- " : "+ "} />}
        <div style={{ borderTop: "1px solid #000", margin: "4px 0" }} />
        <div style={{ fontWeight: 700 }}>
          <L k="cash_in_galla" v={inGalla} />
        </div>
        {day.counted !== null && <L k="count_total" v={day.counted} />}
        <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
        <L k="udhar_given" v={f.udharGiven} />
        {profit !== null && <L k="day_profit" v={profit} />}
      </div>
    </div>
  );
}

function Line({ label, value, sign, onClick, hint, hintMuted }: { label: string; value: number; sign?: "+" | "−"; onClick?: () => void; hint?: string; hintMuted?: boolean }) {
  const body = (
    <>
      <dt className="flex min-w-0 items-baseline gap-2">
        <span className="w-4 shrink-0 text-center text-muted-foreground">{sign ?? ""}</span>
        <span className="truncate">{label}</span>
        {hint && <span className={cn("shrink-0 text-xs font-medium", hintMuted ? "text-muted-foreground" : "text-primary")}>{hint}</span>}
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
      className="flex min-w-0 flex-col items-center gap-1.5 rounded-2xl border border-border bg-card px-1 py-3.5 text-center text-[0.8125rem] font-medium leading-tight transition-colors hover:bg-muted active:bg-secondary sm:text-sm"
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

const METHOD_KEY = { bank: "method_bank", wallet: "method_wallet", cheque: "method_cheque" } as const;

function RowView({ r, onOpen }: { r: Row; onOpen: () => void }) {
  const tr = useTr();
  const { lang } = useLanguage();
  let title = "";
  let sub = "";
  let tone: "got" | "gave" | "plain" | "muted" = "plain";
  let to: string | null = null;
  if (r.kind === "e") {
    title = r.e.note || expenseLabel(r.e.category, tr);
    sub = `${tr("expense")} · ${expenseLabel(r.e.category, tr)}${r.e.method && r.e.method !== "cash" ? ` · ${tr(METHOD_KEY[r.e.method])}` : ""}`;
    tone = "gave";
  } else if (r.kind === "m") {
    title = r.m.note || tr(r.m.direction === "out" ? "cash_taken_out" : "cash_added");
    sub = tr(r.m.direction === "out" ? "cash_taken_out" : "cash_added");
    tone = r.m.direction === "out" ? "gave" : "got";
  } else {
    const t = r.t;
    const label: Record<Transaction["type"], string> = {
      sale: tr("cash_sale"),
      credit: tr("udhar"),
      payment: tr("payment_received"),
      purchase: tr("goods_taken"),
      supplier_payment: tr("payment_made"),
      return: tr("txn_return"),
    };
    title = r.who || (t.items?.length ? t.items.map((i) => i.name).join(", ") : t.description) || label[t.type];
    sub = label[t.type] + (t.method && t.method !== "cash" ? ` · ${tr(METHOD_KEY[t.method])}` : "");
    if (t.type === "return" && t.toKhata) sub += ` · ${tr("return_to_khata")}`;
    tone = t.type === "sale" || t.type === "payment" ? "got" : t.type === "credit" || t.type === "supplier_payment" || t.type === "return" ? "gave" : "plain";
    if (t.customerId && (t.type === "credit" || t.type === "payment" || (t.type === "return" && t.toKhata))) to = `/khata/c/${t.customerId}`;
    else if (t.supplierId) to = `/khata/s/${t.supplierId}`;
  }
  const amount = r.kind === "e" ? r.e.amount : r.kind === "m" ? r.m.amount : r.t.amount;
  const inner = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium" dir="auto">
          {title}
        </span>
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
