/**
 * The Roznamcha's sheets: a quick sale or expense, cash put in / taken out,
 * the opening cash, counting the galla note by note, past days, and an entry's
 * details.
 */
import { useCan, useStaffName } from "@/hooks/useActor";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowDownToLine, ArrowUpFromLine, Minus, Pencil, Plus, Trash2 } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  deleteCashMove,
  deleteExpense,
  deleteTransaction,
  EXPENSE_CATEGORIES,
  frequentExpenses,
  NOTES,
  notesText,
  notesTotal,
  parseNotes,
  restoreDeleted,
  type GallaDay,
} from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { amountOf } from "@/lib/calc";
import { useBusy } from "@/hooks/useBusy";
import { cn, formatCurrency, parseNonNegative, roundMoney, sumMoney, toLocalDateInput } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { AmountField } from "@/ui/AmountField";
import { MoneyInput } from "@/ui/MoneyInput";
import { Money } from "@/ui/Money";
import { Segmented } from "@/ui/Segmented";
import { inputClass } from "@/ui/Field";
import { EXPENSE_KEY, dayHeader, expenseLabel, timeOf } from "../shared";
import type { CashMove, Expense, Transaction } from "@/types";

export type Row =
  | { kind: "t"; at: string; t: Transaction; who: string }
  | { kind: "e"; at: string; e: Expense }
  | { kind: "m"; at: string; m: CashMove };

export type Method = "cash" | "wallet" | "bank";

function Pills<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string }) {
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium text-muted-foreground">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn("h-9 rounded-full border px-3.5 text-sm", value === o.value ? "border-primary bg-accent font-medium text-accent-foreground" : "border-input bg-card hover:bg-muted")}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ── Cash sale / expense ─────────────────────────────────────────────────────

/** Cash sale or expense: amount, how it was paid, a note (and a category for expenses). */
export function QuickMoneySheet({
  open,
  onClose,
  title,
  tone,
  notePh,
  categories,
  initial,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  tone: "got" | "gave";
  notePh: string;
  categories?: boolean;
  /** Filled in when editing an entry. */
  initial?: { amount: number; note: string; category?: string; method?: Method };
  onSave: (amount: number, note: string, method: Method, category?: string) => Promise<void>;
}) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [cat, setCat] = useState("");
  const [method, setMethod] = useState<Method>("cash");
  // Expenses written again and again (chai, bijli), one tap to fill in.
  const often = useLiveQuery(() => (open && categories && !initial ? frequentExpenses() : Promise.resolve([])), [open, categories, !!initial]);
  useEffect(() => {
    if (open) {
      setAmount(initial ? String(initial.amount) : "");
      setNote(initial?.note ?? "");
      setCat(initial?.category ?? "");
      setMethod(initial?.method ?? "cash");
    }
    // `initial` is read only when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
              await onSave(value, note.trim(), method, cat);
              onClose();
            })
          }
        >
          {value ? `${tr("save")} · ${formatCurrency(value)}` : tr("save")}
        </Button>
      }
    >
      <div className="space-y-4">
        {!!often?.length && (
          <div>
            <p className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("often_used")}</p>
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1">
              {often.map((o, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    setAmount(String(o.amount));
                    setNote(o.note);
                    setCat(o.category);
                    setMethod(o.method ?? "cash");
                  }}
                  className="h-9 shrink-0 rounded-full border border-input bg-card px-3.5 text-sm hover:bg-muted"
                >
                  {o.note || expenseLabel(o.category, tr)} · <bdi className="num">{formatCurrency(o.amount)}</bdi>
                </button>
              ))}
            </div>
          </div>
        )}
        <AmountField label={tr("amount")} value={amount} onChange={setAmount} tone={tone} autoFocus />
        <Pills
          label={tr(categories ? "paid_from" : "received_in")}
          value={method}
          onChange={setMethod}
          options={[
            { value: "cash", label: tr(categories ? "method_galla" : "method_cash") },
            { value: "wallet", label: tr("method_wallet") },
            { value: "bank", label: tr("method_bank") },
          ]}
        />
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
                {tr(EXPENSE_KEY[c])}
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

// ── Cash put in / taken out ─────────────────────────────────────────────────

export function CashMoveSheet({
  open,
  onClose,
  initial,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  initial?: { direction: "in" | "out"; amount: number; note: string };
  onSave: (direction: "in" | "out", amount: number, note: string) => Promise<void>;
}) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const [dir, setDir] = useState<"in" | "out">("out");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    if (open) {
      setDir(initial?.direction ?? "out");
      setAmount(initial ? String(initial.amount) : "");
      setNote(initial?.note ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const value = amountOf(amount);
  const reasons = dir === "out" ? (["move_why_home", "move_why_bank", "move_why_owner"] as const) : (["move_why_change", "move_why_from_home"] as const);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={initial ? tr("edit_move") : tr("move_title")}
      footer={
        <Button
          size="lg"
          block
          variant={dir === "out" ? "gave" : "got"}
          loading={busy}
          disabled={!value}
          onClick={() =>
            value &&
            run(async () => {
              await onSave(dir, value, note.trim());
              onClose();
            })
          }
        >
          {value ? `${tr(dir === "out" ? "cash_taken_out" : "cash_added")} · ${formatCurrency(value)}` : tr("save")}
        </Button>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{tr("move_hint")}</p>
        <Segmented
          value={dir}
          onChange={setDir}
          options={[
            { value: "out", label: <span className="inline-flex items-center gap-1.5"><ArrowUpFromLine className="h-4 w-4" />{tr("move_out")}</span> },
            { value: "in", label: <span className="inline-flex items-center gap-1.5"><ArrowDownToLine className="h-4 w-4" />{tr("move_in")}</span> },
          ]}
        />
        <AmountField label={tr("amount")} value={amount} onChange={setAmount} tone={dir === "out" ? "gave" : "got"} autoFocus />
        <div className="flex flex-wrap gap-1.5">
          {reasons.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={note === tr(k)}
              onClick={() => setNote(note === tr(k) ? "" : tr(k))}
              className={cn("h-9 rounded-full border px-3.5 text-sm", note === tr(k) ? "border-primary bg-accent text-accent-foreground" : "border-input bg-card hover:bg-muted")}
            >
              {tr(k)}
            </button>
          ))}
        </div>
        <div>
          <label htmlFor="move-note" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("note")} · {tr("optional")}
          </label>
          <input id="move-note" value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </div>
      </div>
    </Sheet>
  );
}

// ── Opening cash ────────────────────────────────────────────────────────────

export function OpeningSheet({
  open,
  onClose,
  day,
  carried,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  day: GallaDay | null;
  /** What the day would start with from the day before, or null when there is nothing to carry. */
  carried: number | null;
  onSave: (v: number | null) => Promise<void>;
}) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const [v, setV] = useState("");
  useEffect(() => {
    if (open) setV(day && day.opening ? String(day.opening) : "");
  }, [open, day]);
  const isSet = day?.openingFrom === "set";
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("opening_cash")}
      footer={
        <Button
          size="lg"
          block
          loading={busy}
          onClick={() =>
            run(async () => {
              await onSave(v.trim() === "" ? null : parseNonNegative(v) ?? 0);
              onClose();
            })
          }
        >
          {tr("save")}
        </Button>
      }
    >
      <p className="mb-3 text-sm text-muted-foreground">{day?.openingFrom === "carried" ? tr("opening_carried_hint") : tr("opening_hint")}</p>
      <MoneyInput id="cash-amount" label={tr("opening_cash")} value={v} onChange={setV} strong />
      {carried !== null && isSet && (
        <button
          type="button"
          onClick={() =>
            run(async () => {
              await onSave(null);
              onClose();
            })
          }
          className="mt-3 h-10 rounded-full border border-primary/40 bg-accent px-4 text-sm font-medium text-accent-foreground"
        >
          {tr("opening_use_carried", { amount: formatCurrency(carried) })}
        </button>
      )}
    </Sheet>
  );
}

// ── Counting the galla ──────────────────────────────────────────────────────

export function CountSheet({
  open,
  onClose,
  day,
  countNotes,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  day: GallaDay | null;
  countNotes?: string;
  /** counted (null clears), the notes as text, and cash taken home after counting. */
  onSave: (counted: number | null, notes: string, takeHome: number) => Promise<void>;
}) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const [mode, setMode] = useState<"notes" | "total">("notes");
  const [counts, setCounts] = useState<Partial<Record<number, number>>>({});
  const [coins, setCoins] = useState("");
  const [total, setTotal] = useState("");
  const [home, setHome] = useState("");
  useEffect(() => {
    if (!open) return;
    const p = parseNotes(countNotes);
    const hasNotes = Object.keys(p.counts).length > 0 || p.coins > 0;
    setCounts(p.counts);
    setCoins(p.coins ? String(p.coins) : "");
    setTotal(day?.counted != null && !hasNotes ? String(day.counted) : "");
    setMode(day?.counted != null && !hasNotes ? "total" : "notes");
    setHome("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const counted = mode === "notes" ? notesTotal(counts, Number(coins) || 0) : parseNonNegative(total) ?? 0;
  const touched = mode === "notes" ? Object.values(counts).some((n) => (n ?? 0) > 0) || (Number(coins) || 0) > 0 : total.trim() !== "";
  const expected = day?.expected ?? 0;
  const diff = roundMoney(counted - expected);
  const takeHome = Math.min(counted, amountOf(home) ?? 0);
  const step = (n: number, by: number) => setCounts((c) => ({ ...c, [n]: Math.max(0, (c[n] ?? 0) + by) }));

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("count_galla")}
      subtitle={tr("count_hint", { amount: formatCurrency(expected) })}
      focusField={false}
      footer={
        <div className="flex gap-2">
          {day?.counted != null && (
            <Button
              size="lg"
              variant="danger-ghost"
              aria-label={tr("clear_count")}
              title={tr("clear_count")}
              onClick={() =>
                run(async () => {
                  await onSave(null, "", 0);
                  onClose();
                })
              }
            >
              <Trash2 className="h-5 w-5" />
            </Button>
          )}
          <Button
            size="lg"
            block
            loading={busy}
            disabled={!touched}
            onClick={() =>
              run(async () => {
                await onSave(counted, mode === "notes" ? notesText(counts, Number(coins) || 0) : "", takeHome);
                onClose();
              })
            }
          >
            {touched ? `${tr("save")} · ${formatCurrency(counted)}` : tr("save")}
          </Button>
        </div>
      }
    >
      <Segmented
        value={mode}
        onChange={setMode}
        options={[
          { value: "notes", label: tr("count_by_notes") },
          { value: "total", label: tr("count_by_total") },
        ]}
      />
      {mode === "notes" ? (
        <ul className="mt-3 divide-y divide-border rounded-2xl border border-border">
          {NOTES.map((n) => (
            <li key={n} className="flex items-center gap-2 px-3 py-1.5">
              <span className="num w-14 shrink-0 font-semibold" dir="ltr">
                {n.toLocaleString("en-PK")}
              </span>
              <span className="text-muted-foreground">×</span>
              <div className="flex items-center" dir="ltr">
                <button type="button" aria-label={`− ${n}`} onClick={() => step(n, -1)} className="grid h-10 w-10 place-items-center rounded-full hover:bg-muted">
                  <Minus className="h-4 w-4" />
                </button>
                <input
                  inputMode="numeric"
                  aria-label={`${n}`}
                  value={counts[n] ? String(counts[n]) : ""}
                  placeholder="0"
                  onChange={(e) => setCounts((c) => ({ ...c, [n]: Math.max(0, Math.floor(Number(e.target.value.replace(/\D/g, "")) || 0)) }))}
                  onFocus={(e) => e.currentTarget.select()}
                  className="num h-10 w-14 rounded-lg border border-input bg-background text-center text-base"
                />
                <button type="button" aria-label={`+ ${n}`} onClick={() => step(n, 1)} className="grid h-10 w-10 place-items-center rounded-full hover:bg-muted">
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              <span className="num ms-auto text-sm text-muted-foreground" dir="ltr">
                {counts[n] ? formatCurrency(n * (counts[n] ?? 0)) : ""}
              </span>
            </li>
          ))}
          <li className="px-3 py-2.5">
            <MoneyInput id="count-coins" label={tr("coins")} value={coins} onChange={setCoins} />
          </li>
        </ul>
      ) : (
        <div className="mt-3">
          <MoneyInput id="count-total" label={tr("count_total")} value={total} onChange={setTotal} strong />
        </div>
      )}

      {touched && (
        <div className="mt-4 rounded-2xl bg-muted px-4 py-3">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm text-muted-foreground">{tr("count_total")}</span>
            <Money value={counted} className="text-xl font-bold" />
          </div>
          <p className={cn("mt-1 text-sm font-medium", diff === 0 ? "text-success" : diff < 0 ? "text-destructive" : "text-warning")}>
            {diff === 0 ? tr("count_matches") : diff < 0 ? tr("count_short", { amount: formatCurrency(-diff) }) : tr("count_over", { amount: formatCurrency(diff) })}
          </p>
        </div>
      )}

      {touched && counted > 0 && (
        <div className="mt-4">
          <MoneyInput id="count-home" label={tr("take_home_now")} value={home} onChange={setHome} />
          <p className="mt-1.5 text-xs text-muted-foreground">{tr("take_home_hint")}</p>
          <p className="mt-2 text-sm font-medium">{tr("tomorrow_starts", { amount: formatCurrency(roundMoney(counted - takeHome)) })}</p>
        </div>
      )}
    </Sheet>
  );
}

// ── Past days ───────────────────────────────────────────────────────────────

export function PastDaysSheet({ open, onClose, book, onPick }: { open: boolean; onClose: () => void; book: GallaDay[]; onPick: (ymd: string) => void }) {
  const tr = useTr();
  const { lang } = useLanguage();
  const N = 30;
  const days = useMemo(() => book.slice(-N).filter((d) => d.flows.entries > 0 || d.counted !== null).reverse(), [book]);
  const sales = sumMoney(days.map((d) => d.flows.totalSales));
  const exp = sumMoney(days.map((d) => d.flows.totalExpenses));
  const diff = sumMoney(days.map((d) => d.diff ?? 0));
  const maxSales = Math.max(1, ...days.map((d) => d.flows.totalSales));
  return (
    <Sheet open={open} onClose={onClose} title={tr("past_days")} subtitle={tr("past_days_sub", { n: N })} wide focusField={false}>
      <div className="grid grid-cols-3 overflow-hidden rounded-2xl border border-border text-center">
        <Total label={tr("past_total_sales")} value={sales} tone="got" />
        <Total label={tr("past_total_exp")} value={exp} tone="gave" className="border-x border-border" />
        <Total label={tr("past_total_diff")} value={diff} tone={diff < 0 ? "gave" : "plain"} signed />
      </div>
      {days.length === 0 ? (
        <p className="py-8 text-center text-muted-foreground">{tr("no_entries_day")}</p>
      ) : (
        <ul className="mt-4 divide-y divide-border rounded-2xl border border-border">
          {days.map((d) => (
            <li key={d.date}>
              <button
                type="button"
                onClick={() => {
                  onPick(d.date);
                  onClose();
                }}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-muted/60 active:bg-muted"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{dayHeader(d.date, tr, lang)}</span>
                  <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <span className="block h-full rounded-full bg-success/70" style={{ width: `${(d.flows.totalSales / maxSales) * 100}%` }} />
                  </span>
                  <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    <span>
                      {tr("past_total_sales")} <bdi className="num">{formatCurrency(d.flows.totalSales)}</bdi>
                    </span>
                    {d.flows.totalExpenses > 0 && (
                      <span>
                        {tr("past_total_exp")} <bdi className="num">{formatCurrency(d.flows.totalExpenses)}</bdi>
                      </span>
                    )}
                    {d.diff !== null && d.diff !== 0 && (
                      <span className={d.diff < 0 ? "font-medium text-destructive" : "font-medium text-warning"}>
                        {tr(d.diff < 0 ? "short_amount" : "over_amount", { amount: formatCurrency(Math.abs(d.diff)) })}
                      </span>
                    )}
                  </span>
                </span>
                <span className="shrink-0 text-end">
                  <span className="block text-xs text-muted-foreground">{tr("galla_short")}</span>
                  <Money value={d.close} className="text-sm font-semibold" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

function Total({ label, value, tone, className, signed }: { label: string; value: number; tone: "got" | "gave" | "plain"; className?: string; signed?: boolean }) {
  return (
    <div className={cn("px-2 py-3", className)}>
      <p className="truncate text-xs text-muted-foreground">{label}</p>
      <Money value={value} tone={value === 0 ? "muted" : tone} signed={signed} className="mt-0.5 block font-semibold" />
    </div>
  );
}

// ── An entry of the day ─────────────────────────────────────────────────────

/** Only plain cash sales, expenses and galla entries are edited here; bills and khata entries have their own screens. */
export function editable(r: Row): boolean {
  return r.kind !== "t" || (r.t.type === "sale" && !r.t.items?.length && !r.t.customerId);
}

export function DayEntrySheet({ row, onClose, onEdit }: { row: Row | null; onClose: () => void; onEdit: (r: Row) => void }) {
  const tr = useTr();
  const { lang } = useLanguage();
  const [busy, run] = useBusy();
  // Hooks first, every render (React needs the same order each time).
  const canDelete = useCan("delete");
  const byName = useStaffName(row?.kind === "t" ? row.t.by : row?.kind === "e" ? row.e.by : undefined);
  const canEdit = useCan(row?.kind === "t" ? "edit" : "cashOut");
  if (!row) return <Sheet open={false} onClose={onClose} title="">{null}</Sheet>;
  const amount = row.kind === "e" ? row.e.amount : row.kind === "m" ? row.m.amount : row.t.amount;
  const items = row.kind === "t" ? row.t.items ?? [] : [];
  const method = row.kind === "e" ? row.e.method : row.kind === "t" ? row.t.method : undefined;
  const title =
    row.kind === "e" ? tr("expense") : row.kind === "m" ? tr(row.m.direction === "out" ? "cash_taken_out" : "cash_added") : tr("cash_sale");
  const out = row.kind === "e" || (row.kind === "m" && row.m.direction === "out");
  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      subtitle={`${dayHeader(toLocalDateInput(row.at), tr, lang)} · ${timeOf(row.at, lang)}`}
      focusField={false}
      footer={
        !canDelete && !canEdit ? undefined : (
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="danger-ghost"
            size="lg"
            disabled={!canDelete}
            loading={busy}
            icon={<Trash2 className="h-5 w-5" />}
            onClick={() =>
              run(async () => {
                const id = row.kind === "e" ? row.e.id : row.kind === "m" ? row.m.id : row.t.id;
                if (row.kind === "e") await deleteExpense(id);
                else if (row.kind === "m") await deleteCashMove(id);
                else await deleteTransaction(id);
                onClose();
                toast.success(tr("deleted_to_bin"), {
                  action: {
                    label: tr("undo"),
                    onClick: () => void restoreDeleted(id).then((ok) => ok && toast.success(tr("restored"))),
                  },
                });
              })
            }
          >
            {tr("delete")}
          </Button>
          <Button size="lg" variant="secondary" icon={<Pencil className="h-5 w-5" />} disabled={!editable(row) || !canEdit} onClick={() => onEdit(row)}>
            {tr("edit")}
          </Button>
        </div>
        )
      }
    >
      <Money value={amount} className="block text-4xl font-bold" tone={out ? "gave" : "got"} />
      {row.kind === "e" && (
        <p className="mt-2 text-muted-foreground">
          {expenseLabel(row.e.category, tr)}
          {row.e.note ? ` · ${row.e.note}` : ""}
        </p>
      )}
      {row.kind === "m" && row.m.note && <p className="mt-2 text-muted-foreground">{row.m.note}</p>}
      {method && method !== "cash" && (
        <p className="mt-1 text-sm text-muted-foreground">
          {tr("paid_by")}: {tr(method === "bank" ? "method_bank" : method === "wallet" ? "method_wallet" : "method_cheque")}
        </p>
      )}
      {row.kind === "t" && row.t.description && !items.length && <p className="mt-2 text-muted-foreground">{row.t.description}</p>}
      {byName && <p className="mt-1 text-sm text-muted-foreground">{tr("written_by")}: {byName}</p>}
      {items.length > 0 && (
        <ul className="mt-4 divide-y divide-border rounded-2xl border border-border">
          {items.map((it, i) => (
            <li key={i} className="flex justify-between gap-3 px-4 py-2.5">
              <span className="min-w-0 truncate">
                {it.name} <span className="num text-sm text-muted-foreground">×{it.qty}{it.pack ? ` ${it.pack}` : ""}</span>
              </span>
              <Money value={roundMoney(it.qty * it.unitPrice)} />
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
