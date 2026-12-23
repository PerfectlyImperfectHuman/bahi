import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useLiveQuery } from "dexie-react-hooks";
import { AlertTriangle, CalendarClock, MessageCircle, ReceiptText } from "lucide-react";
import { addTransaction, daysSince, db, deleteTransaction, khataStats, updateCustomer, updateTransaction } from "@/lib/db";
import { useTr, type TrKey } from "@/lib/tr";
import { amountOf } from "@/lib/calc";
import { useBusy } from "@/hooks/useBusy";
import { useSettings } from "@/hooks/useData";
import { useToday } from "@/hooks/useToday";
import { useLanguage } from "@/contexts/LanguageContext";
import { useMode } from "@/contexts/ModeContext";
import { modeIncludes } from "@/lib/modeConfig";
import { addDaysLocal, cn, dateInputToISO, formatCurrency, formatDate, parseLocalDate, roundMoney, shareOnWhatsApp, toLocalDateInput } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { AmountField } from "@/ui/AmountField";
import { inputClass } from "@/ui/Field";
import { entryText, savedMsgLang } from "./messages";
import { balanceText } from "../shared";
import type { PaymentMethod, Transaction } from "@/types";
import type { PartyKind } from "./PartyFormSheet";

export type EntryType = "credit" | "payment" | "purchase" | "supplier_payment";

const TITLE: Record<EntryType, TrKey> = {
  credit: "sheet_udhar_title",
  payment: "sheet_payment_title",
  purchase: "sheet_purchase_title",
  supplier_payment: "sheet_supplier_payment_title",
};
const OUT: Record<EntryType, boolean> = { credit: true, payment: false, purchase: false, supplier_payment: true };
const WA_PREF = "bahi:sendEntryOnWhatsApp";

/**
 * Add or edit one udhar / payment. The amount is the only required field;
 * everything else has a sensible default (today, cash, no note).
 */
export function EntrySheet({
  open,
  onClose,
  kind,
  partyId,
  partyName,
  phone,
  balance,
  type,
  entry,
}: {
  open: boolean;
  onClose: () => void;
  kind: PartyKind;
  partyId: string;
  partyName: string;
  phone: string;
  /** Balance before this entry (customer: + they owe; supplier: + you owe). */
  balance: number;
  type: EntryType;
  /** Set to edit an existing entry. */
  entry?: Transaction;
}) {
  const tr = useTr();
  const { lang } = useLanguage();
  const { mode } = useMode();
  const settings = useSettings();
  const today = useToday();
  const navigate = useNavigate();
  const [busy, run] = useBusy();

  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [promise, setPromise] = useState("");
  const [sendWa, setSendWa] = useState(() => localStorage.getItem(WA_PREF) === "1");
  const [error, setError] = useState("");

  const isPayment = type === "payment" || type === "supplier_payment";
  const isCustomer = kind === "c";
  const editing = !!entry;

  useEffect(() => {
    if (!open) return;
    setAmount(entry ? entry.amount.toLocaleString("en-PK") : "");
    setNote(entry?.description ?? "");
    setDate(entry ? toLocalDateInput(entry.date) : today);
    setMethod(entry?.method ?? "cash");
    setPromise("");
    setError("");
  }, [open, entry, today]);

  // Notes this person's entries used before — one tap instead of typing.
  const recentNotes = useLiveQuery(async () => {
    if (!open) return [] as string[];
    const txns = isCustomer
      ? await db.transactions.where("customerId").equals(partyId).toArray()
      : await db.transactions.where("supplierId").equals(partyId).toArray();
    const seen = new Map<string, number>();
    for (const t of txns) {
      if (t.type !== type || t.items?.length) continue;
      const d = t.description.trim();
      if (!d || d.length > 30 || d === tr("opening_balance")) continue;
      seen.set(d, (seen.get(d) ?? 0) + 1);
    }
    return [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([d]) => d);
  }, [open, partyId, type, isCustomer]);

  const value = amountOf(amount);
  // Customers: udhar adds, payment subtracts. Suppliers: goods taken add, payment subtracts.
  const balanceAfter = isCustomer
    ? roundMoney(type === "credit" ? balance + (value ?? 0) : balance - (value ?? 0))
    : roundMoney(type === "purchase" ? balance + (value ?? 0) : balance - (value ?? 0));

  // Same udhar-limit warning as the bill screen, before saving (never blocks).
  const who = useLiveQuery(async () => {
    if (!isCustomer || !open) return null;
    const c = await db.customers.get(partyId);
    if (!c) return null;
    const txns = await db.transactions.where("customerId").equals(partyId).toArray();
    const st = khataStats("c", txns, 0, "", today);
    return { creditLimit: c.creditLimit ?? 0, promiseDate: c.promiseDate || "", owedDays: st.owedSince && st.balance > 0 ? daysSince(st.owedSince, today) : 0 };
  }, [isCustomer, open, partyId, today]);
  const creditLimit = who?.creditLimit ?? 0;
  const overLimit = type === "credit" && creditLimit > 0 && !!value && balanceAfter > creditLimit;
  // Before more udhar: a promise already broken, or dues that have sat for two months (never blocks).
  const risk =
    type === "credit" && !editing && who && balance > 0
      ? who.promiseDate && who.promiseDate < today
        ? tr("risk_promise", { date: formatDate(parseLocalDate(who.promiseDate)) })
        : who.owedDays > 60
          ? tr("risk_old", { amount: formatCurrency(balance), n: who.owedDays })
          : ""
      : "";

  const tone = OUT[type] ? "gave" : "got";
  const canBill = !editing && modeIncludes(mode, "advanced") && (type === "credit" || type === "purchase") && isCustomer;
  const yesterday = addDaysLocal(today, -1);

  async function save() {
    if (!value) {
      setError(tr("amount_invalid"));
      return;
    }
    const iso = date === today && !editing ? new Date().toISOString() : dateInputToISO(date);
    await run(async () => {
      if (entry) {
        await updateTransaction(entry.id, {
          amount: value,
          description: note,
          date: date === toLocalDateInput(entry.date) ? entry.date : iso,
          method: isPayment ? method : undefined,
        });
        toast.success(tr("saved"));
        onClose();
        return;
      }
      const t = await addTransaction({
        type,
        amount: value,
        customerId: isCustomer ? partyId : undefined,
        supplierId: isCustomer ? undefined : partyId,
        description: note,
        date: iso,
        method: isPayment ? method : undefined,
      });
      if (isCustomer) {
        // A promise date is set with udhar and cleared once the khata is settled.
        if (type === "credit" && promise) await updateCustomer(partyId, { promiseDate: promise });
        else if (type === "payment" && balanceAfter <= 0) await updateCustomer(partyId, { promiseDate: "" });
      }
      onClose();
      toast.success(tr(type === "credit" || type === "purchase" ? "entry_saved_udhar" : "entry_saved_payment", { amount: formatCurrency(value) }), {
        action: { label: tr("undo"), onClick: () => void deleteTransaction(t.id).then(() => toast(tr("entry_deleted"))) },
        duration: 6000,
      });
      if (isCustomer && sendWa && phone) shareOnWhatsApp(entryText(savedMsgLang(lang), settings, t, balanceAfter), phone);
    });
  }

  function toggleWa() {
    const next = !sendWa;
    setSendWa(next);
    localStorage.setItem(WA_PREF, next ? "1" : "0");
  }

  const promiseChips = useMemo(
    () => [
      { label: tr("in_days", { n: 7 }), v: addDaysLocal(today, 7) },
      { label: tr("in_days", { n: 15 }), v: addDaysLocal(today, 15) },
      { label: tr("in_month"), v: addDaysLocal(today, 30) },
    ],
    [today, tr],
  );

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={editing ? tr("edit_entry") : tr(TITLE[type], { name: partyName })}
      subtitle={editing ? partyName : undefined}
      footer={
        <Button
          size="lg"
          block
          variant={tone}
          loading={busy}
          onClick={save}
          disabled={!value}
        >
          {value ? `${tr("save")} · ${formatCurrency(value)}` : tr("save")}
        </Button>
      }
    >
      <div className="space-y-5">
        <div>
          <AmountField
            label={tr("amount")}
            value={amount}
            onChange={(v) => {
              setAmount(v);
              setError("");
            }}
            tone={tone}
            autoFocus
          />
          {error && <p className="mt-1 text-sm text-destructive">{error}</p>}
          {/* Full settlement in one tap */}
          {isPayment && balance > 0 && !editing && (
            <button
              type="button"
              onClick={() => setAmount(balance.toLocaleString("en-PK"))}
              className="mt-1 rounded-full border border-success/40 bg-success/10 h-10 px-4 text-sm font-medium text-success"
            >
              {tr("full_amount", { amount: formatCurrency(balance) })}
            </button>
          )}
          {value && !editing && (
            <p className="mt-3 rounded-xl bg-muted px-3 py-2 text-sm">
              {tr("balance_after")}{" "}
              <bdi className={cn("num font-semibold", balanceAfter > 0 ? (isCustomer ? "text-destructive" : "text-foreground") : balanceAfter < 0 ? "text-success" : "text-muted-foreground")}>
                {balanceText(balanceAfter, tr)}
              </bdi>
              {balanceAfter === 0 && <span className="ms-1 text-muted-foreground">· {tr("settled")}</span>}
            </p>
          )}
          {overLimit && (
            <p className="mt-2 flex items-start gap-2 rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {tr("over_limit_warn", { limit: formatCurrency(creditLimit) })}
            </p>
          )}
          {risk && (
            <p className="mt-2 flex items-start gap-2 rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {risk}
            </p>
          )}
        </div>

        {/* Payment method — only for money changing hands */}
        {isPayment && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("paid_by")}</legend>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ["cash", "method_cash"],
                  ["wallet", "method_wallet"],
                  ["bank", "method_bank"],
                ] as const
              ).map(([m, k]) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={method === m}
                  onClick={() => setMethod(m)}
                  className={cn(
                    "min-h-11 min-w-0 rounded-xl border px-1.5 py-1 text-sm font-medium leading-tight transition-colors",
                    method === m ? "border-primary bg-accent text-accent-foreground" : "border-input bg-card hover:bg-muted",
                  )}
                >
                  {tr(k)}
                </button>
              ))}
            </div>
          </fieldset>
        )}

        {/* Note */}
        <div>
          <label htmlFor="entry-note" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("note")} · {tr("optional")}
          </label>
          <input
            id="entry-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={tr(type === "credit" ? "note_ph" : "note_ph_payment")}
            maxLength={500}
            className={inputClass}
          />
          {!!recentNotes?.length && !note && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {recentNotes.map((n) => (
                <button key={n} type="button" onClick={() => setNote(n)} className="h-10 rounded-full bg-muted px-4 text-sm hover:bg-secondary">
                  {n}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Date */}
        <div>
          <p className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("date")}</p>
          <div className="flex flex-wrap items-center gap-2">
            {[
              { v: today, l: tr("today") },
              { v: yesterday, l: tr("yesterday") },
            ].map((d) => (
              <button
                key={d.v}
                type="button"
                aria-pressed={date === d.v}
                onClick={() => setDate(d.v)}
                className={cn(
                  "h-10 rounded-full border px-4 text-sm font-medium",
                  date === d.v ? "border-primary bg-accent text-accent-foreground" : "border-input bg-card hover:bg-muted",
                )}
              >
                {d.l}
              </button>
            ))}
            <input
              type="date"
              value={date}
              max={today}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              aria-label={tr("change_date")}
              className={cn(
                "h-10 rounded-full border bg-card px-3 text-sm",
                date !== today && date !== yesterday ? "border-primary bg-accent text-accent-foreground" : "border-input",
              )}
            />
          </div>
        </div>

        {/* When will they pay back? (customer udhar only) */}
        {type === "credit" && isCustomer && !editing && (
          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
              <CalendarClock className="h-4 w-4" /> {tr("promise_q")} · {tr("optional")}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {promiseChips.map((c) => (
                <button
                  key={c.v}
                  type="button"
                  aria-pressed={promise === c.v}
                  onClick={() => setPromise(promise === c.v ? "" : c.v)}
                  className={cn(
                    "h-10 rounded-full border px-4 text-sm font-medium",
                    promise === c.v ? "border-primary bg-accent text-accent-foreground" : "border-input bg-card hover:bg-muted",
                  )}
                >
                  {c.label}
                </button>
              ))}
              <input
                type="date"
                value={promise}
                min={today}
                onChange={(e) => setPromise(e.target.value)}
                aria-label={tr("promise_pick")}
                className={cn(
                  "h-10 rounded-full border bg-card px-3 text-sm",
                  promise && !promiseChips.some((c) => c.v === promise) ? "border-primary bg-accent text-accent-foreground" : "border-input",
                )}
              />
            </div>
          </div>
        )}

        {/* Tell the customer (they get a WhatsApp message with the new total) */}
        {isCustomer && !editing && phone && (
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-input bg-card px-3 py-3">
            <input type="checkbox" checked={sendWa} onChange={toggleWa} className="h-5 w-5 accent-[hsl(var(--primary))]" />
            <MessageCircle className="h-5 w-5 text-success" />
            <span className="text-sm">{tr("send_wa_after")}</span>
          </label>
        )}

        {canBill && (
          <button
            type="button"
            onClick={() => {
              onClose();
              navigate(`/bill?c=${partyId}&pay=udhar`);
            }}
            className="flex w-full items-center gap-3 rounded-xl px-1 py-2 text-start text-sm font-medium text-primary hover:underline"
          >
            <ReceiptText className="h-5 w-5" /> {tr("add_items_bill")}
          </button>
        )}
      </div>
    </Sheet>
  );
}
