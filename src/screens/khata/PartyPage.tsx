import { useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { errorText } from "@/hooks/useBusy";
import { CalendarClock, ChevronRight, FileText, MessageCircle, MessageSquare, Pencil, Phone, ReceiptText } from "lucide-react";
import { db, deleteCustomer, deleteSupplier, updateCustomer } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useMode } from "@/contexts/ModeContext";
import { modeIncludes } from "@/lib/modeConfig";
import { useSettings } from "@/hooks/useData";
import { useToday } from "@/hooks/useToday";
import { byDateAsc, cn, formatCurrency, roundMoney, shareOnWhatsApp, toLocalDateInput } from "@/lib/utils";
import { TopBar, IconButton } from "@/ui/TopBar";
import { Avatar } from "@/ui/Avatar";
import { Money } from "@/ui/Money";
import { Button } from "@/ui/Button";
import { Sheet } from "@/ui/Sheet";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { balanceText, dayHeader, timeOf } from "../shared";
import { PartyFormSheet, type PartyKind } from "./PartyFormSheet";
import { EntrySheet, type EntryType } from "./EntrySheet";
import { EntryDetailSheet } from "./EntryDetailSheet";
import { StatementSheet } from "./StatementSheet";
import { KistSection } from "./KistSection";
import { reminderText, smsHref } from "./messages";
import type { Customer, Supplier, Transaction } from "@/types";

export interface RegisterLine {
  t: Transaction;
  /** Adds to the balance (customer udhar / supplier goods). */
  plus: number;
  /** Takes from the balance (payments). */
  minus: number;
  /** Shown but does not change the balance (cash bill to a known customer). */
  info: boolean;
  balance: number;
}

/** Running balance, oldest first. */
export function buildRegister(kind: PartyKind, txns: Transaction[], opening: number): RegisterLine[] {
  let bal = opening;
  return [...txns].sort(byDateAsc).map((t) => {
    let plus = 0;
    let minus = 0;
    let info = false;
    if (kind === "c") {
      if (t.type === "credit") plus = t.amount;
      else if (t.type === "payment" || (t.type === "return" && t.toKhata)) minus = t.amount;
      else info = true;
    } else {
      if (t.type === "purchase") plus = t.amount;
      else if (t.type === "supplier_payment") minus = t.amount;
      else info = true;
    }
    bal = roundMoney(bal + plus - minus);
    return { t, plus, minus, info, balance: bal };
  });
}

export default function PartyPage() {
  const { kind: rawKind, id = "" } = useParams();
  const kind: PartyKind | null = rawKind === "c" || rawKind === "s" ? rawKind : null;
  const tr = useTr();
  const { lang } = useLanguage();
  const { mode } = useMode();
  const settings = useSettings();
  const today = useToday();
  const navigate = useNavigate();

  const data = useLiveQuery(async () => {
    if (!kind) return null;
    if (kind === "c") {
      const party = await db.customers.get(id);
      const txns = await db.transactions.where("customerId").equals(id).toArray();
      return { party: party ?? null, txns };
    }
    const party = await db.suppliers.get(id);
    const txns = await db.transactions.where("supplierId").equals(id).toArray();
    return { party: party ?? null, txns };
  }, [kind, id]);

  const [entryType, setEntryType] = useState<EntryType | null>(null);
  const [editEntry, setEditEntry] = useState<Transaction | null>(null);
  const [detail, setDetail] = useState<RegisterLine | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [statement, setStatement] = useState(false);
  const [kistOpen, setKistOpen] = useState(false);
  const [remind, setRemind] = useState(false);
  const [promiseOpen, setPromiseOpen] = useState(false);

  const party = data?.party ?? null;
  const opening = kind === "s" && party ? Number((party as Supplier).openingBalance) || 0 : 0;
  const lines = useMemo(() => (data && kind ? buildRegister(kind, data.txns, opening) : []), [data, kind, opening]);
  const balance = lines.length ? lines[lines.length - 1].balance : opening;

  const groups = useMemo(() => {
    const out: { day: string; lines: RegisterLine[] }[] = [];
    for (const l of [...lines].reverse()) {
      const day = toLocalDateInput(l.t.date);
      const g = out[out.length - 1];
      if (g && g.day === day) g.lines.push(l);
      else out.push({ day, lines: [l] });
    }
    return out;
  }, [lines]);

  if (!kind) return <Navigate to="/" replace />;
  if (data === undefined) return <PartySkeleton />;
  if (!party) return <Navigate to={kind === "s" ? "/?tab=suppliers" : "/"} replace />;

  const isC = kind === "c";
  const showKist = isC && modeIncludes(mode, "pro");
  const customer = isC ? (party as Customer) : null;
  const backTo = isC ? "/" : "/?tab=suppliers";
  const plusType: EntryType = isC ? "credit" : "purchase";
  const minusType: EntryType = isC ? "payment" : "supplier_payment";
  const limit = customer?.creditLimit ?? 0;
  const promise = customer?.promiseDate && balance > 0 ? customer.promiseDate : "";
  const overdue = promise && promise < today;

  const sentence =
    balance === 0
      ? tr("bal_settled", { name: party.name })
      : isC
        ? balance > 0
          ? tr("bal_owes", { name: party.name })
          : tr("bal_advance", { name: party.name })
        : balance > 0
          ? tr("bal_you_owe", { name: party.name })
          : tr("bal_they_owe", { name: party.name });

  async function removeParty() {
    if (isC) await deleteCustomer(id);
    else await deleteSupplier(id);
    toast.success(tr("deleted_to_bin"));
    navigate(backTo, { replace: true });
  }

  const reminder = reminderText(lang, settings, party.name, balance);

  return (
    <>
      <TopBar
        back={backTo}
        title={party.name}
        subtitle={party.phone || undefined}
        actions={
          <IconButton label={tr(isC ? "edit_customer" : "edit_supplier")} onClick={() => setEditing(true)}>
            <Pencil className="h-5 w-5" />
          </IconButton>
        }
      />

      <div className="mx-auto w-full max-w-3xl px-4 pb-36 pt-4 lg:px-6 lg:pb-12">
        {/* ── Balance ─────────────────────────────────────────────── */}
        <section className="rounded-2xl border border-border bg-card p-5">
          <div className="flex items-start gap-4">
            <Avatar name={party.name} size="lg" />
            <div className="min-w-0 flex-1">
              <p className="text-sm text-muted-foreground">{sentence}</p>
              <Money
                value={balance}
                tone={balance === 0 ? "muted" : balance > 0 ? (isC ? "gave" : "plain") : "got"}
                className="mt-0.5 block text-[2rem] font-bold leading-tight"
              />
            </div>
          </div>

          {/* promise date */}
          {isC && balance > 0 && (
            <button
              type="button"
              onClick={() => setPromiseOpen(true)}
              className={cn(
                "mt-4 flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-start text-sm",
                promise ? (overdue ? "bg-destructive/10 text-destructive" : "bg-accent text-accent-foreground") : "bg-muted text-muted-foreground hover:bg-secondary",
              )}
            >
              <CalendarClock className="h-4 w-4 shrink-0" />
              <span className="flex-1">
                {promise
                  ? overdue
                    ? tr("promise_overdue", { date: dayHeader(promise, tr, lang) })
                    : tr("promise_on", { date: dayHeader(promise, tr, lang) })
                  : tr("promise_set")}
              </span>
              <ChevronRight className="h-4 w-4 rtl:rotate-180" />
            </button>
          )}

          {/* credit limit */}
          {isC && limit > 0 && (
            <div className="mt-4">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>{tr("credit_limit")}</span>
                <span className="num" dir="ltr">
                  {formatCurrency(Math.max(0, balance))} / {formatCurrency(limit)}
                </span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn("h-full rounded-full", balance > limit ? "bg-destructive" : balance > limit * 0.8 ? "bg-warning" : "bg-primary")}
                  style={{ width: `${Math.min(100, Math.max(0, (balance / limit) * 100))}%` }}
                />
              </div>
            </div>
          )}

          {/* actions */}
          <div className={cn("mt-4 grid gap-1 border-t border-border pt-4", showKist ? "grid-cols-4" : "grid-cols-3")}>
            <QuickAction
              icon={<Phone className="h-5 w-5" />}
              label={tr("call")}
              href={party.phone ? `tel:${party.phone}` : undefined}
              onClick={party.phone ? undefined : () => toast(tr("no_phone"))}
            />
            {isC ? (
              <QuickAction
                icon={<MessageCircle className="h-5 w-5" />}
                label={tr("remind")}
                onClick={() => (balance > 0 ? setRemind(true) : toast(tr("nothing_to_remind")))}
                accent
              />
            ) : (
              <QuickAction
                icon={<MessageCircle className="h-5 w-5" />}
                label={tr("whatsapp")}
                onClick={() => shareOnWhatsApp("", party.phone || undefined)}
              />
            )}
            <QuickAction icon={<FileText className="h-5 w-5" />} label={tr("statement")} onClick={() => setStatement(true)} />
            {showKist && <QuickAction icon={<CalendarClock className="h-5 w-5" />} label={tr("kist_short")} onClick={() => setKistOpen(true)} />}
          </div>
        </section>

        {/* ── Kist (Pro) ──────────────────────────────────────────── */}
        {showKist && <KistSection customerId={id} customerName={party.name} addOpen={kistOpen} onAddOpenChange={setKistOpen} />}

        {/* ── Register ────────────────────────────────────────────── */}
        <section className="mt-5" aria-label={tr("entries")}>
          {lines.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-6 py-10 text-center text-muted-foreground">
              {tr(isC ? "first_entry_hint" : "first_entry_hint_s")}
            </p>
          ) : (
            <div className="overflow-clip rounded-2xl border border-border bg-card">
              {/* column heads */}
              <div className="grid grid-cols-[1fr_5.25rem_5.25rem] gap-1.5 border-b border-border bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground sm:grid-cols-[1fr_8rem_8rem]">
                <span>{tr("entries")}</span>
                <span className="text-end">{tr(isC ? "col_gave" : "col_took")}</span>
                <span className="text-end">{tr(isC ? "col_got" : "col_paid")}</span>
              </div>
              {groups.map((g) => (
                <div key={g.day}>
                  <p className="sticky top-14 z-[1] border-b border-border bg-card/95 px-3 py-1.5 text-xs font-semibold text-muted-foreground backdrop-blur">
                    {dayHeader(g.day, tr, lang)}
                  </p>
                  <ul className="divide-y divide-border">
                    {g.lines.map((l) => (
                      <li key={l.t.id}>
                        <button
                          type="button"
                          onClick={() => setDetail(l)}
                          className="grid w-full grid-cols-[1fr_5.25rem_5.25rem] items-center gap-1.5 px-3 py-3 text-start transition-colors hover:bg-muted/50 active:bg-muted sm:grid-cols-[1fr_8rem_8rem]"
                        >
                          <span className="min-w-0">
                            <span className="flex items-center gap-1.5 truncate text-[0.9375rem]">
                              {!!l.t.items?.length && <ReceiptText className="h-4 w-4 shrink-0 text-muted-foreground" />}
                              <span className="truncate">{describe(l, tr)}</span>
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                              {l.info ? (
                                timeOf(l.t.date, lang)
                              ) : (
                                <>
                                  {/* the running balance matters more than the time on a narrow phone */}
                                  <span className="hidden sm:inline">{timeOf(l.t.date, lang)} · </span>
                                  {tr("bal_short")} <bdi className="num">{balanceText(l.balance, tr)}</bdi>
                                </>
                              )}
                            </span>
                          </span>
                          <span className="text-end">
                            {l.plus > 0 && <Money value={l.plus} tone={isC ? "gave" : "plain"} className="text-[0.9375rem] font-semibold sm:text-base" />}
                            {l.info && <Money value={l.t.amount} tone="muted" className="text-sm" />}
                          </span>
                          <span className="text-end">{l.minus > 0 && <Money value={l.minus} tone="got" className="text-[0.9375rem] font-semibold sm:text-base" />}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {opening !== 0 && (
                <div className="grid grid-cols-[1fr_5.25rem_5.25rem] gap-1.5 border-t border-border px-3 py-3 text-sm text-muted-foreground sm:grid-cols-[1fr_8rem_8rem]">
                  <span>{tr("opening_balance")}</span>
                  <span className="text-end">{opening > 0 && <Money value={opening} tone="plain" />}</span>
                  <span className="text-end">{opening < 0 && <Money value={-opening} tone="got" />}</span>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* ── The two buttons that matter, always under the thumb ──── */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur lg:start-60">
        <div className="mx-auto grid max-w-3xl grid-cols-2 gap-3 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:px-6">
          <Button size="lg" variant={isC ? "gave" : "secondary"} onClick={() => setEntryType(plusType)}>
            {tr(isC ? "gave_udhar" : "took_goods")}
          </Button>
          <Button size="lg" variant="got" onClick={() => setEntryType(minusType)}>
            {tr(isC ? "got_payment" : "paid_supplier")}
          </Button>
        </div>
      </div>

      <EntrySheet
        open={entryType !== null || editEntry !== null}
        onClose={() => {
          setEntryType(null);
          setEditEntry(null);
        }}
        kind={kind}
        partyId={id}
        partyName={party.name}
        phone={party.phone}
        balance={balance}
        type={(editEntry?.type as EntryType) ?? entryType ?? plusType}
        entry={editEntry ?? undefined}
      />

      <EntryDetailSheet
        line={detail}
        kind={kind}
        partyName={party.name}
        phone={party.phone}
        onClose={() => setDetail(null)}
        onEdit={(t) => {
          setDetail(null);
          setEditEntry(t);
        }}
      />

      <StatementSheet open={statement} onClose={() => setStatement(false)} kind={kind} party={party} lines={lines} balance={balance} opening={opening} />

      {/* Reminder: WhatsApp or SMS, message shown first */}
      <Sheet
        open={remind}
        onClose={() => setRemind(false)}
        title={tr("remind")}
        subtitle={party.name}
        footer={
          <div className="grid grid-cols-2 gap-3">
            <Button
              size="lg"
              variant="secondary"
              icon={<MessageSquare className="h-5 w-5" />}
              onClick={() => {
                if (!party.phone) return toast(tr("no_phone"));
                window.location.href = smsHref(party.phone, reminder);
                setRemind(false);
              }}
            >
              {tr("sms")}
            </Button>
            <Button
              size="lg"
              variant="got"
              icon={<MessageCircle className="h-5 w-5" />}
              onClick={() => {
                shareOnWhatsApp(reminder, party.phone || undefined);
                setRemind(false);
              }}
            >
              {tr("whatsapp")}
            </Button>
          </div>
        }
      >
        <div className="whitespace-pre-wrap rounded-2xl bg-muted p-4 text-[0.9375rem] leading-relaxed">{reminder}</div>
        {!settings?.paymentInfo && (
          <button type="button" onClick={() => navigate("/more/shop")} className="mt-3 text-sm font-medium text-primary hover:underline">
            {tr("add_payment_info")}
          </button>
        )}
      </Sheet>

      {/* Promise date */}
      {isC && (
        <PromiseSheet
          open={promiseOpen}
          onClose={() => setPromiseOpen(false)}
          value={customer?.promiseDate ?? ""}
          today={today}
          onSave={async (v) => {
            try {
              await updateCustomer(id, { promiseDate: v });
              setPromiseOpen(false);
              toast.success(tr(v ? "promise_saved" : "saved"));
            } catch (e) {
              toast.error(errorText(e));
            }
          }}
        />
      )}

      <PartyFormSheet
        open={editing}
        onClose={() => setEditing(false)}
        kind={kind}
        party={party}
        onDelete={() => {
          setEditing(false);
          setConfirmDelete(true);
        }}
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={tr(isC ? "delete_customer_q" : "delete_supplier_q", { name: party.name })}
        description={tr("delete_party_body")}
        confirmLabel={tr("delete")}
        cancelLabel={tr("cancel")}
        confirmVariant="destructive"
        onConfirm={removeParty}
      />
    </>
  );
}

function describe(l: RegisterLine, tr: ReturnType<typeof useTr>): string {
  const t = l.t;
  if (t.items?.length) {
    const first = t.items[0].name;
    const what = t.items.length > 1 ? tr("bill_n_items", { name: first, n: t.items.length - 1 }) : first;
    return t.type === "return" ? `${tr("txn_return")}: ${what}` : what;
  }
  if (t.description) return t.description;
  switch (t.type) {
    case "credit":
      return tr("udhar");
    case "payment":
      return tr(t.method && t.method !== "cash" ? (t.method === "bank" ? "paid_bank" : t.method === "wallet" ? "paid_wallet" : "paid_cheque") : "payment_cash");
    case "purchase":
      return tr("goods_taken");
    case "supplier_payment":
      return tr("payment_made");
    case "return":
      return tr("txn_return");
    default:
      return tr("cash_bill");
  }
}

function QuickAction({
  icon,
  label,
  onClick,
  href,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  onClick?: () => void;
  href?: string;
  accent?: boolean;
}) {
  const cls = cn(
    "flex flex-col items-center gap-1.5 rounded-xl py-2.5 text-sm font-medium transition-colors hover:bg-muted active:bg-secondary",
    accent ? "text-success" : "text-foreground",
  );
  const body = (
    <>
      <span className={cn("grid h-10 w-10 place-items-center rounded-full", accent ? "bg-success/10" : "bg-muted")}>{icon}</span>
      <span className="text-foreground">{label}</span>
    </>
  );
  return href ? (
    <a href={href} className={cls}>
      {body}
    </a>
  ) : (
    <button type="button" onClick={onClick} className={cls}>
      {body}
    </button>
  );
}

function PromiseSheet({
  open,
  onClose,
  value,
  today,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  value: string;
  today: string;
  onSave: (v: string) => Promise<void>;
}) {
  const tr = useTr();
  const [v, setV] = useState(value);
  useEffect(() => {
    if (open) setV(value);
  }, [open, value]);
  const opts = [7, 15, 30].map((n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return { n, ymd: toLocalDateInput(d) };
  });
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("promise_q")}
      footer={
        <div className="grid grid-cols-2 gap-3">
          <Button size="lg" variant="secondary" onClick={() => void onSave("")} disabled={!value}>
            {tr("promise_clear")}
          </Button>
          <Button size="lg" onClick={() => void onSave(v)} disabled={!v}>
            {tr("save")}
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-3 gap-2">
        {opts.map((o) => (
          <button
            key={o.n}
            type="button"
            aria-pressed={v === o.ymd}
            onClick={() => setV(o.ymd)}
            className={cn(
              "h-12 rounded-xl border text-sm font-medium",
              v === o.ymd ? "border-primary bg-accent text-accent-foreground" : "border-input bg-card hover:bg-muted",
            )}
          >
            {o.n === 30 ? tr("in_month") : tr("in_days", { n: o.n })}
          </button>
        ))}
      </div>
      <label className="mt-4 block text-sm font-medium text-muted-foreground" htmlFor="promise-date">
        {tr("promise_pick")}
      </label>
      <input
        id="promise-date"
        type="date"
        min={today}
        value={v}
        onChange={(e) => setV(e.target.value)}
        className="mt-1.5 h-12 w-full rounded-xl border border-input bg-card px-3 text-base"
      />
    </Sheet>
  );
}

function PartySkeleton() {
  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 pt-20" aria-hidden>
      <div className="h-40 animate-pulse rounded-2xl bg-muted" />
      <div className="h-64 animate-pulse rounded-2xl bg-muted" />
    </div>
  );
}
