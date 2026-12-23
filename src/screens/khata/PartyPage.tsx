import { useCan } from "@/hooks/useActor";
import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { errorText } from "@/hooks/useBusy";
import { CalendarClock, ChevronRight, FileCheck2, FileText, MessageCircle, MessageSquare, Pencil, Phone, ReceiptText, Search } from "lucide-react";
import { daysSince, db, deleteCustomer, deleteSupplier, khataStats, markReminded, updateCustomer, updateSupplier } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useFeature, useMode } from "@/contexts/ModeContext";
import { modeIncludes } from "@/lib/modeConfig";
import { useSettings } from "@/hooks/useData";
import { useToday } from "@/hooks/useToday";
import { cn, formatCurrency, shareOnWhatsApp, toLocalDateInput } from "@/lib/utils";
import { TopBar, IconButton } from "@/ui/TopBar";
import { Avatar } from "@/ui/Avatar";
import { Money } from "@/ui/Money";
import { Button } from "@/ui/Button";
import { Sheet } from "@/ui/Sheet";
import { Chips } from "@/ui/Segmented";
import { inputClass } from "@/ui/Field";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { balanceText, dayHeader, relativeDay, timeOf } from "../shared";
import { PartyFormSheet, type PartyKind } from "./PartyFormSheet";
import { EntrySheet, type EntryType } from "./EntrySheet";
import { EntryDetailSheet } from "./EntryDetailSheet";
import { StatementSheet } from "./StatementSheet";
import { KistSection } from "./KistSection";
import { reminderText, reminderTone, smsHref, useMsgDetails, useMsgLang } from "./messages";
import { MsgOptions } from "./MsgOptions";
import { KhataSummary } from "./KhataSummary";
import { MergeSheet } from "./MergeSheet";
import { PartyLink } from "./PartyLink";
import { buildRegister, describe, type RegisterLine } from "./register";
import type { Customer, Supplier, Transaction } from "@/types";

export { buildRegister, type RegisterLine } from "./register";

type LineFilter = "all" | "plus" | "minus";

export default function PartyPage() {
  const { kind: rawKind, id = "" } = useParams();
  const kind: PartyKind | null = rawKind === "c" || rawKind === "s" ? rawKind : null;
  const tr = useTr();
  const canEdit = useCan("edit");
  const { lang } = useLanguage();
  const { mode } = useMode();
  const linkOn = useFeature("customerLink");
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
  const [merging, setMerging] = useState(false);
  const [filter, setFilter] = useState<LineFilter>("all");
  const [q, setQ] = useState("");
  const [msgLang, setMsgLang] = useMsgLang(lang);
  const [withDetails, setWithDetails] = useMsgDetails();

  const party = data?.party ?? null;
  const opening = kind === "s" && party ? Number((party as Supplier).openingBalance) || 0 : 0;
  const lines = useMemo(() => (data && kind ? buildRegister(kind, data.txns, opening) : []), [data, kind, opening]);
  const balance = lines.length ? lines[lines.length - 1].balance : opening;
  const stats = useMemo(
    () => (data?.party && kind ? khataStats(kind, data.txns, opening, kind === "s" ? data.party.createdAt : "", today) : null),
    [data, kind, opening, today],
  );

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const digits = term.replace(/[^\d]/g, "");
    return lines.filter((l) => {
      if (filter === "plus" && !l.plus) return false;
      if (filter === "minus" && !l.minus) return false;
      if (!term) return true;
      if (digits && String(Math.round(l.t.amount)).includes(digits)) return true;
      const words = [l.t.description, ...(l.t.items?.map((i) => i.name) ?? [])].join(" ").toLowerCase();
      return words.includes(term);
    });
  }, [lines, filter, q]);

  const groups = useMemo(() => {
    const out: { day: string; lines: RegisterLine[] }[] = [];
    for (const l of [...shown].reverse()) {
      const day = toLocalDateInput(l.t.date);
      const g = out[out.length - 1];
      if (g && g.day === day) g.lines.push(l);
      else out.push({ day, lines: [l] });
    }
    return out;
  }, [shown]);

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
  const supplier = isC ? null : (party as Supplier);
  // A customer's day to pay us, or the day we said we would pay a supplier.
  const promise = (customer?.promiseDate ?? supplier?.promiseDate ?? "") && balance > 0 ? (customer?.promiseDate ?? supplier?.promiseDate ?? "") : "";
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

  const reminder = reminderText(
    msgLang,
    settings,
    party.name,
    balance,
    withDetails && stats
      ? {
          owedSince: stats.owedSince,
          lastPayment: stats.lastPayment ? { date: stats.lastPayment, amount: stats.lastPaymentAmount } : null,
          recent: lines
            .filter((l) => !l.info)
            .slice(-3)
            .reverse()
            .map((l) => ({ date: l.t.date, amount: l.plus - l.minus })),
        }
      : undefined,
    isC ? reminderTone(stats?.owedSince ? daysSince(stats.owedSince, today) : 0, !!overdue) : 0,
  );
  const sendReminder = (how: "wa" | "sms") => {
    if (how === "sms") {
      if (!party.phone) return toast(tr("no_phone"));
      window.location.href = smsHref(party.phone, reminder);
    } else shareOnWhatsApp(reminder, party.phone || undefined);
    void markReminded(id).catch(() => undefined);
    setRemind(false);
  };
  const showTools = lines.length > 8;
  const canEditParty = canEdit;

  return (
    <>
      <TopBar
        back={backTo}
        title={party.name}
        subtitle={party.phone || undefined}
        actions={
          canEditParty ? (
            <IconButton label={tr(isC ? "edit_customer" : "edit_supplier")} onClick={() => setEditing(true)}>
              <Pencil className="h-5 w-5" />
            </IconButton>
          ) : undefined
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

          {/* promise date (customer) / pay-by day (supplier) */}
          {balance > 0 && (
            <button
              type="button"
              onClick={() => setPromiseOpen(true)}
              className={cn(
                "mt-4 flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-start text-sm",
                promise ? (overdue ? "bg-destructive/10 text-destructive" : "bg-accent text-accent-foreground") : "bg-muted text-muted-foreground hover:bg-secondary",
              )}
            >
              <CalendarClock className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1">
                {promise
                  ? overdue
                    ? tr(isC ? "promise_overdue" : "pay_overdue", { date: dayHeader(promise, tr, lang) })
                    : tr(isC ? "promise_on" : "pay_on", { date: dayHeader(promise, tr, lang) })
                  : tr(isC ? "promise_set" : "pay_set")}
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

        {stats && lines.length > 0 && <KhataSummary kind={kind} stats={stats} today={today} />}

        {/* ── Kist (Pro) ──────────────────────────────────────────── */}
        {showKist && <KistSection customerId={id} customerName={party.name} addOpen={kistOpen} onAddOpenChange={setKistOpen} />}

        {/* ── Cheques (Pro) ───────────────────────────────────────── */}
        {modeIncludes(mode, "pro") && <PartyCheques partyId={id} isC={isC} />}
        {linkOn && isC && party && <PartyLink customer={party as Customer} />}

        {/* ── Register ────────────────────────────────────────────── */}
        <section className="mt-5" aria-label={tr("entries")}>
          {showTools && (
            <div className="mb-3 space-y-3">
              <Chips
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: tr("filter_all") },
                  { value: "plus", label: tr(isC ? "tag_udhar" : "goods_taken") },
                  { value: "minus", label: tr("filter_payments") },
                ]}
              />
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={tr("search_entries")}
                  aria-label={tr("search_entries")}
                  className={cn(inputClass, "ps-9")}
                />
              </div>
            </div>
          )}
          {lines.length > 0 && shown.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-6 py-10 text-center text-muted-foreground">{tr("no_entries_match")}</p>
          ) : lines.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-6 py-10 text-center text-muted-foreground">
              {tr("first_entry_hint")}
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
              {opening !== 0 && filter === "all" && !q && (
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
        <div className="mx-auto grid max-w-3xl grid-cols-2 gap-3 px-4 pt-3 pb-[max(0.75rem,var(--sab))] lg:px-6">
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
            <Button size="lg" variant="secondary" icon={<MessageSquare className="h-5 w-5" />} onClick={() => sendReminder("sms")}>
              {tr("sms")}
            </Button>
            <Button
              size="lg"
              variant="got"
              icon={<MessageCircle className="h-5 w-5" />}
              onClick={() => sendReminder("wa")}
            >
              {tr("whatsapp")}
            </Button>
          </div>
        }
      >
        <MsgOptions value={msgLang} onChange={setMsgLang} details={withDetails} onDetails={setWithDetails} />
        <div
          className="mt-4 whitespace-pre-wrap rounded-2xl bg-muted p-4 text-[0.9375rem] leading-relaxed"
          dir={msgLang === "ur" ? "rtl" : "ltr"}
          lang={msgLang === "ur" ? "ur" : "en"}
        >
          {reminder}
        </div>
        {customer?.remindedAt && (
          <p className="mt-2 text-sm text-muted-foreground">{tr("reminded_when", { when: relativeDay(customer.remindedAt, tr, lang) })}</p>
        )}
        {!settings?.paymentInfo && (
          <button type="button" onClick={() => navigate("/more/shop")} className="mt-3 text-sm font-medium text-primary hover:underline">
            {tr("add_payment_info")}
          </button>
        )}
      </Sheet>

      {/* Promise date / pay-by day */}
      <PromiseSheet
          open={promiseOpen}
          onClose={() => setPromiseOpen(false)}
          title={tr(isC ? "promise_q" : "pay_q")}
          value={customer?.promiseDate ?? supplier?.promiseDate ?? ""}
          today={today}
          onSave={async (v) => {
            try {
              if (isC) await updateCustomer(id, { promiseDate: v });
              else await updateSupplier(id, { promiseDate: v });
              setPromiseOpen(false);
              toast.success(tr(v ? "promise_saved" : "saved"));
            } catch (e) {
              toast.error(errorText(e));
            }
          }}
        />

      <PartyFormSheet
        open={editing}
        onClose={() => setEditing(false)}
        kind={kind}
        party={party}
        onDelete={() => {
          setEditing(false);
          setConfirmDelete(true);
        }}
        onMerge={() => {
          setEditing(false);
          setMerging(true);
        }}
      />

      <MergeSheet open={merging} onClose={() => setMerging(false)} kind={kind} from={{ id, name: party.name, phone: party.phone }} />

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
    "flex min-w-0 flex-col items-center gap-1.5 rounded-xl py-2.5 text-sm font-medium transition-colors hover:bg-muted active:bg-secondary",
    accent ? "text-success" : "text-foreground",
  );
  const body = (
    <>
      <span className={cn("grid h-10 w-10 place-items-center rounded-full", accent ? "bg-success/10" : "bg-muted")}>{icon}</span>
      <span className="max-w-full truncate text-[0.8125rem] text-foreground">{label}</span>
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
  title,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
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
      title={title}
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

/** Pro: this party's cheques still waiting, and a quick way to write one down. */
function PartyCheques({ partyId, isC }: { partyId: string; isC: boolean }) {
  const tr = useTr();
  const open = useLiveQuery(
    () => db.cheques.filter((c) => c.partyId === partyId && (c.status === "pending" || c.status === "deposited")).toArray(),
    [partyId],
  );
  const bounced = useLiveQuery(() => db.cheques.filter((c) => c.partyId === partyId).toArray().then((l) => l.reduce((n, c) => n + (c.bounces ?? 0), 0)), [partyId]);
  if (open === undefined) return null;
  const total = open.reduce((n, c) => n + c.amount, 0);
  return (
    <div className="mt-4 flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-muted">
        <FileCheck2 className="h-5 w-5" />
      </span>
      <Link to="/cheques" className="min-w-0 flex-1">
        <span className="block font-medium">{tr("cheques")}</span>
        <span className="block truncate text-sm text-muted-foreground">
          {open.length ? tr("party_chq_open", { n: open.length, amount: formatCurrency(total) }) : tr("party_chq_none")}
          {bounced ? <span className="font-medium text-destructive"> · {tr("chq_bounced_n", { n: bounced })}</span> : null}
        </span>
      </Link>
      <Link
        to={`/cheques?new=${isC ? "received" : "issued"}&party=${partyId}`}
        className="shrink-0 rounded-full bg-muted px-4 py-2 text-sm font-medium hover:bg-secondary"
      >
        + {tr("chq_short")}
      </Link>
    </div>
  );
}
