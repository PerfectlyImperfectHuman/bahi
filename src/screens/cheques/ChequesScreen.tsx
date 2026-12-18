import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { Banknote, ChevronRight, Plus, Trash2 } from "lucide-react";
import { addCheque, clearCheque, db, deleteCheque, updateChequeStatus } from "@/lib/db";
import { useTr, type TrKey } from "@/lib/tr";
import { amountOf } from "@/lib/calc";
import { useBusy } from "@/hooks/useBusy";
import { useToday } from "@/hooks/useToday";
import { useLanguage } from "@/contexts/LanguageContext";
import { addDaysLocal, cn, dateInputToISO, formatCurrency, sumMoney, toLocalDateInput } from "@/lib/utils";
import { TopBar, Page } from "@/ui/TopBar";
import { Segmented, Chips } from "@/ui/Segmented";
import { Money } from "@/ui/Money";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Field, inputClass } from "@/ui/Field";
import { AmountField } from "@/ui/AmountField";
import { EmptyState } from "@/ui/List";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { daysBetween } from "../reports/compute";
import type { Cheque, ChequeStatus, ChequeType } from "@/types";

const OPEN: ChequeStatus[] = ["pending", "deposited"];
const isOpen = (c: Cheque) => OPEN.includes(c.status);
const ymdOf = (c: Cheque) => toLocalDateInput(c.chequeDate);

const STATUS: Record<ChequeStatus, { key: TrKey; cls: string }> = {
  pending: { key: "chq_st_pending", cls: "bg-muted text-muted-foreground" },
  deposited: { key: "chq_st_deposited", cls: "bg-accent text-accent-foreground" },
  cleared: { key: "chq_st_cleared", cls: "bg-success/10 text-success" },
  bounced: { key: "chq_st_bounced", cls: "bg-destructive/10 text-destructive" },
  cancelled: { key: "chq_st_cancelled", cls: "bg-muted text-muted-foreground" },
};

/** Banks most shops see; the ones this shop used come first. */
const BANKS = ["HBL", "MCB", "UBL", "Meezan", "Allied", "Alfalah", "NBP", "Askari", "Faysal", "Bank Al Habib"];

/**
 * Cheques (Pro). Post-dated cheques are promises with a date: the screen's
 * job is to say which ones can go to the bank today, which are coming, and
 * which are waiting at the bank. Clearing one writes the payment in the khata.
 */
export default function ChequesScreen() {
  const tr = useTr();
  const today = useToday();
  const cheques = useLiveQuery(() => db.cheques.toArray(), []);
  const [type, setType] = useState<ChequeType>("received");
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);

  const all = cheques ?? [];
  const openOf = (t: ChequeType) => all.filter((c) => c.type === t && isOpen(c));
  const toReceive = sumMoney(openOf("received").map((c) => c.amount));
  const toGive = sumMoney(openOf("issued").map((c) => c.amount));

  const groups = useMemo(() => {
    const mine = all.filter((c) => c.type === type);
    const byDate = (a: Cheque, b: Cheque) => a.chequeDate.localeCompare(b.chequeDate);
    const pending = mine.filter((c) => c.status === "pending").sort(byDate);
    return {
      due: pending.filter((c) => ymdOf(c) <= today),
      coming: pending.filter((c) => ymdOf(c) > today),
      bank: mine.filter((c) => c.status === "deposited").sort(byDate),
      done: mine.filter((c) => !isOpen(c)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    };
  }, [all, type, today]);

  const current = all.find((c) => c.id === openId) ?? null;
  const received = type === "received";

  return (
    <>
      <TopBar
        title={tr("cheques")}
        back="/more"
        actions={
          <Button size="sm" variant="secondary" className="hidden lg:inline-flex" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>
            {tr("chq_new")}
          </Button>
        }
      />
      <Page className="space-y-4 pb-28 lg:pb-8">
        <div className="grid grid-cols-2 overflow-hidden rounded-2xl border border-border bg-card">
          <button
            type="button"
            onClick={() => setType("received")}
            className={cn("p-4 text-start transition-colors", received ? "bg-card" : "bg-muted/40 hover:bg-muted/60")}
          >
            <p className="text-sm text-muted-foreground">{tr("chq_to_receive")}</p>
            <Money value={toReceive} tone={toReceive ? "got" : "muted"} className="mt-1 block text-2xl font-bold" />
          </button>
          <button
            type="button"
            onClick={() => setType("issued")}
            className={cn("border-s border-border p-4 text-start transition-colors", !received ? "bg-card" : "bg-muted/40 hover:bg-muted/60")}
          >
            <p className="text-sm text-muted-foreground">{tr("chq_to_give")}</p>
            <Money value={toGive} tone={toGive ? "plain" : "muted"} className="mt-1 block text-2xl font-bold" />
          </button>
        </div>

        <Segmented
          value={type}
          onChange={setType}
          options={[
            { value: "received", label: `${tr("chq_received")} · ${openOf("received").length}` },
            { value: "issued", label: `${tr("chq_issued")} · ${openOf("issued").length}` },
          ]}
        />

        {cheques === undefined ? (
          <div className="h-40 animate-pulse rounded-2xl border border-border bg-card" aria-hidden />
        ) : groups.due.length + groups.coming.length + groups.bank.length + groups.done.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border">
            <EmptyState
              icon={<Banknote className="h-6 w-6" />}
              title={tr(received ? "chq_empty_r" : "chq_empty_i")}
              body={tr("chq_empty_body")}
              action={
                <Button icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>
                  {tr("chq_new")}
                </Button>
              }
            />
          </div>
        ) : (
          <>
            <Group title={tr(received ? "chq_due_r" : "chq_due_i")} hint={tr(received ? "chq_due_r_hint" : "chq_due_i_hint")} accent>
              {groups.due.map((c) => (
                <ChequeRow key={c.id} c={c} today={today} onOpen={() => setOpenId(c.id)} />
              ))}
            </Group>
            <Group title={tr("chq_coming")}>
              {groups.coming.map((c) => (
                <ChequeRow key={c.id} c={c} today={today} onOpen={() => setOpenId(c.id)} />
              ))}
            </Group>
            <Group title={tr("chq_at_bank")}>
              {groups.bank.map((c) => (
                <ChequeRow key={c.id} c={c} today={today} onOpen={() => setOpenId(c.id)} />
              ))}
            </Group>
            <Group title={tr("chq_done")}>
              {(showAllDone ? groups.done : groups.done.slice(0, 10)).map((c) => (
                <ChequeRow key={c.id} c={c} today={today} onOpen={() => setOpenId(c.id)} />
              ))}
            </Group>
            {!showAllDone && groups.done.length > 10 && (
              <Button variant="ghost" block onClick={() => setShowAllDone(true)}>
                {tr("chq_show_all", { n: groups.done.length })}
              </Button>
            )}
          </>
        )}
      </Page>

      <button
        type="button"
        onClick={() => setAdding(true)}
        className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] end-4 z-30 inline-flex h-14 items-center gap-2 rounded-full bg-primary px-5 font-semibold text-primary-foreground shadow-lg shadow-primary/25 hover:bg-primary/90 lg:hidden"
      >
        <Plus className="h-5 w-5" />
        {tr("chq_new")}
      </button>

      <NewChequeSheet open={adding} onClose={() => setAdding(false)} type={type} cheques={all} onSaved={setType} />
      <ChequeSheet cheque={current} onClose={() => setOpenId(null)} />
    </>
  );
}

function Group({ title, hint, accent, children }: { title: string; hint?: string; accent?: boolean; children: ReactNode[] }) {
  if (children.length === 0) return null;
  return (
    <section>
      <h2 className={cn("px-1 text-sm font-semibold", accent ? "text-foreground" : "text-muted-foreground")}>{title}</h2>
      {hint && <p className="px-1 text-sm text-muted-foreground">{hint}</p>}
      <ul
        className={cn(
          "mt-2 divide-y divide-border overflow-hidden rounded-2xl border bg-card",
          accent ? "border-primary/40 ring-1 ring-primary/15" : "border-border",
        )}
      >
        {children}
      </ul>
    </section>
  );
}

/** "Today", "In 3 days", "5 days late" for open cheques; the status for done ones. */
function useWhen() {
  const tr = useTr();
  const { lang } = useLanguage();
  return (c: Cheque, today: string) => {
    const d = daysBetween(today, ymdOf(c));
    const date = new Date(c.chequeDate).toLocaleDateString(lang === "ur" ? "ur-PK" : "en-PK", { day: "numeric", month: "short", year: "numeric" });
    if (c.status !== "pending") return { date, rel: "" };
    if (d === 0) return { date, rel: tr("today") };
    return { date, rel: d > 0 ? tr("in_days", { n: d }) : tr("chq_days_past", { n: -d }) };
  };
}

function ChequeRow({ c, today, onOpen }: { c: Cheque; today: string; onOpen: () => void }) {
  const tr = useTr();
  const when = useWhen()(c, today);
  const st = STATUS[c.status];
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-muted/50 active:bg-muted">
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate font-medium rtl:text-right">
            {c.partyName}
          </span>
          <span className="block truncate text-sm text-muted-foreground">
            {/* each part isolated, so a Latin number and an Urdu date don't mix */}
            {[c.chequeNo && `#${c.chequeNo}`, c.bankName, when.date].filter(Boolean).map((part, i) => (
              <Fragment key={i}>
                {i > 0 && " · "}
                <bdi>{part}</bdi>
              </Fragment>
            ))}
          </span>
        </span>
        <span className="shrink-0 text-end">
          <Money value={c.amount} tone={c.status === "bounced" || c.status === "cancelled" ? "muted" : "plain"} className="block font-semibold" />
          {c.status === "pending" ? (
            <span className="text-xs text-muted-foreground">{when.rel}</span>
          ) : (
            <span className={cn("rounded-full px-2 py-px text-xs font-medium", st.cls)}>{tr(st.key)}</span>
          )}
        </span>
      </button>
    </li>
  );
}

/** One cheque: details and the next step for its status. */
function ChequeSheet({ cheque, onClose }: { cheque: Cheque | null; onClose: () => void }) {
  const tr = useTr();
  const today = useToday();
  const when = useWhen();
  const [busy, run] = useBusy();
  const [confirm, setConfirm] = useState<"clear" | "bounce" | "cancel" | "delete" | null>(null);
  // Keep the last cheque on screen while the sheet slides away.
  const [shown, setShown] = useState<Cheque | null>(cheque);
  useEffect(() => {
    if (cheque) setShown(cheque);
  }, [cheque]);
  const c = cheque ?? shown;
  if (!c) return null;

  const received = c.type === "received";
  const linked = !!c.partyId && (c.partyType === "customer" || c.partyType === "supplier");
  const w = when(c, today);
  const setStatus = (s: ChequeStatus, msg: TrKey) =>
    run(async () => {
      await updateChequeStatus(c.id, s);
      toast.success(tr(msg));
      setConfirm(null);
    });

  const actions: ReactNode[] = [];
  if (isOpen(c)) {
    actions.push(
      <Button key="clear" variant="got" size="lg" block loading={busy} onClick={() => setConfirm("clear")}>
        {tr(received ? "chq_mark_cleared" : "chq_mark_cashed")}
      </Button>,
    );
    if (c.status === "pending" && received)
      actions.push(
        <Button key="dep" variant="secondary" size="lg" block disabled={busy} onClick={() => void setStatus("deposited", "chq_deposited_toast")}>
          {tr("chq_mark_deposited")}
        </Button>,
      );
    actions.push(
      <div key="row" className="grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={busy} onClick={() => setConfirm("bounce")}>
          {tr("chq_mark_bounced")}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => setConfirm("cancel")}>
          {tr("chq_mark_cancelled")}
        </Button>
      </div>,
    );
  }

  return (
    <>
      <Sheet open={!!cheque} onClose={onClose} title={c.partyName} subtitle={tr(received ? "chq_received" : "chq_issued")} focusField={false}>
        <div className="space-y-4">
          <div className="rounded-2xl bg-muted/50 p-4">
            <Money value={c.amount} className="block text-3xl font-bold" />
            <span className={cn("mt-2 inline-block rounded-full px-2.5 py-0.5 text-sm font-medium", STATUS[c.status].cls)}>
              {tr(STATUS[c.status].key)}
              {w.rel ? ` · ${w.rel}` : ""}
            </span>
          </div>
          <dl className="divide-y divide-border rounded-2xl border border-border text-sm">
            <Detail label={tr("chq_no")} value={c.chequeNo || "—"} ltr />
            <Detail label={tr("chq_bank")} value={c.bankName || "—"} />
            <Detail label={tr("chq_date")} value={w.date} />
            {c.notes && <Detail label={tr("note")} value={c.notes} />}
          </dl>

          {linked && (
            <Link
              to={`/khata/${c.partyType === "customer" ? "c" : "s"}/${c.partyId}`}
              className="flex items-center justify-between rounded-2xl border border-border px-4 py-3 text-sm font-medium hover:bg-muted/50"
            >
              {tr("chq_open_khata", { name: c.partyName })}
              <ChevronRight className="h-4 w-4 text-muted-foreground rtl:rotate-180" />
            </Link>
          )}
          {c.status === "cleared" && (
            <p className="text-sm text-muted-foreground">{tr(c.clearedTransactionId ? "chq_cleared_posted" : "chq_cleared_unlinked")}</p>
          )}
          {c.status === "bounced" && linked && received && <p className="text-sm text-muted-foreground">{tr("chq_bounced_hint")}</p>}

          <div className="space-y-2">{actions}</div>

          <Button variant="danger-ghost" block icon={<Trash2 className="h-4 w-4" />} disabled={busy} onClick={() => setConfirm("delete")}>
            {tr("chq_delete")}
          </Button>
        </div>
      </Sheet>

      <ConfirmDialog
        open={confirm === "clear"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={tr(received ? "chq_clear_q" : "chq_clear_q_i")}
        description={
          linked
            ? tr(received ? "chq_clear_body_r" : "chq_clear_body_i", { amount: formatCurrency(c.amount), name: c.partyName })
            : tr("chq_clear_body_other")
        }
        confirmLabel={tr(received ? "chq_mark_cleared" : "chq_mark_cashed")}
        cancelLabel={tr("cancel")}
        confirmVariant="primary"
        onConfirm={() =>
          void run(async () => {
            const id = await clearCheque(c.id);
            toast.success(tr(id ? "chq_cleared_toast" : "chq_cleared_plain"));
            setConfirm(null);
          })
        }
      />
      <ConfirmDialog
        open={confirm === "bounce"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={tr("chq_bounce_q")}
        description={tr("chq_bounce_body")}
        confirmLabel={tr("chq_mark_bounced")}
        cancelLabel={tr("cancel")}
        onConfirm={() => void setStatus("bounced", "chq_bounced_toast")}
      />
      <ConfirmDialog
        open={confirm === "cancel"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={tr("chq_cancel_q")}
        description={tr("chq_bounce_body")}
        confirmLabel={tr("chq_mark_cancelled")}
        cancelLabel={tr("cancel")}
        onConfirm={() => void setStatus("cancelled", "chq_cancelled_toast")}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={tr("chq_delete_q")}
        description={tr(c.status === "cleared" && c.clearedTransactionId ? "chq_delete_body_cleared" : "chq_delete_body")}
        confirmLabel={tr("delete")}
        cancelLabel={tr("cancel")}
        onConfirm={() =>
          void run(async () => {
            await deleteCheque(c.id);
            toast.success(tr("deleted_to_bin"));
            setConfirm(null);
            onClose();
          })
        }
      />
    </>
  );
}

function Detail({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-2.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-end font-medium" dir={ltr ? "ltr" : undefined}>
        {value}
      </dd>
    </div>
  );
}

type Party = { id: string; name: string; phone?: string };

/** Write down a cheque: who, how much, number, bank, the date on it. */
function NewChequeSheet({
  open,
  onClose,
  type: initialType,
  cheques,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  type: ChequeType;
  cheques: Cheque[];
  /** The list switches to the side the new cheque is on, so it is seen. */
  onSaved: (type: ChequeType) => void;
}) {
  const tr = useTr();
  const today = useToday();
  const [busy, run] = useBusy();
  const customers = useLiveQuery(() => db.customers.toArray(), []) ?? [];
  const suppliers = useLiveQuery(() => db.suppliers.toArray(), []) ?? [];

  const [type, setType] = useState<ChequeType>(initialType);
  const [name, setName] = useState("");
  const [party, setParty] = useState<Party | null>(null);
  const [amount, setAmount] = useState("");
  const [no, setNo] = useState("");
  const [bank, setBank] = useState("");
  const [date, setDate] = useState(today);
  const [notes, setNotes] = useState("");
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!open) return;
    setType(initialType);
    setName("");
    setParty(null);
    setAmount("");
    setNo("");
    setBank("");
    setDate(today);
    setNotes("");
    setTried(false);
  }, [open, initialType, today]);

  const received = type === "received";
  const people: Party[] = (received ? customers : suppliers).filter((p) => p.isActive !== false);
  const q = name.trim().toLowerCase();
  const matches = party || !q ? [] : people.filter((p) => p.name.toLowerCase().includes(q) || (p.phone ?? "").includes(q)).slice(0, 5);

  const banks = useMemo(() => {
    const used = [...new Set(cheques.map((c) => c.bankName).filter(Boolean))];
    return [...used, ...BANKS.filter((b) => !used.some((u) => u.toLowerCase() === b.toLowerCase()))].slice(0, 10);
  }, [cheques]);

  const amt = amountOf(amount);
  // Same number, same direction, same (or unknown) bank: almost certainly entered twice.
  const noKey = no.replace(/[\s-]/g, "");
  const dupe = noKey
    ? cheques.find(
        (c) =>
          c.type === type &&
          c.chequeNo.replace(/[\s-]/g, "") === noKey &&
          (!c.bankName || !bank.trim() || c.bankName.trim().toLowerCase() === bank.trim().toLowerCase()),
      )
    : undefined;
  const errors = {
    name: !name.trim() ? tr("name_required") : "",
    amount: !amt ? tr("amount_invalid") : "",
    no: !no.trim() ? tr("chq_no_required") : "",
  };

  function save() {
    setTried(true);
    if (errors.name || errors.amount || errors.no) return;
    void run(async () => {
      await addCheque({
        type,
        partyName: party?.name ?? name.trim(),
        partyId: party?.id,
        partyType: party ? (received ? "customer" : "supplier") : "other",
        amount: amt!,
        chequeNo: no.trim(),
        bankName: bank.trim(),
        chequeDate: dateInputToISO(date),
        status: "pending",
        notes: notes.trim(),
      });
      toast.success(tr("chq_recorded"));
      onSaved(type);
      onClose();
    });
  }

  const dateChips: { value: string; label: string }[] = [
    { value: today, label: tr("today") },
    { value: addDaysLocal(today, 7), label: tr("in_days", { n: 7 }) },
    { value: addDaysLocal(today, 15), label: tr("in_days", { n: 15 }) },
    { value: addDaysLocal(today, 30), label: tr("in_days", { n: 30 }) },
  ];

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("chq_new")}
      footer={
        <Button size="lg" block loading={busy} onClick={save}>
          {tr("save")}
        </Button>
      }
    >
      <div className="space-y-4">
        <Segmented
          value={type}
          onChange={(t) => {
            setType(t);
            setParty(null);
          }}
          options={[
            { value: "received", label: tr("chq_received") },
            { value: "issued", label: tr("chq_issued") },
          ]}
        />

        <div>
          <label htmlFor="chq-party" className="mb-1.5 block text-sm font-medium">
            {tr(received ? "chq_received_from" : "chq_issued_to")}
          </label>
          {party ? (
            <div className="flex h-12 items-center justify-between gap-2 rounded-xl border border-ring bg-background px-3.5">
              <span dir="auto" className="truncate font-medium">
                {party.name}
              </span>
              <button type="button" onClick={() => setParty(null)} className="shrink-0 text-sm font-medium text-primary">
                {tr("chq_change")}
              </button>
            </div>
          ) : (
            <input
              id="chq-party"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tr(received ? "chq_party_ph_r" : "chq_party_ph_i")}
              className={cn(inputClass, tried && errors.name && "border-destructive")}
              autoComplete="off"
            />
          )}
          {matches.length > 0 && (
            <ul className="mt-1 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {matches.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setParty(p);
                      setName(p.name);
                    }}
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-start hover:bg-muted/60"
                  >
                    <span dir="auto" className="truncate">
                      {p.name}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{tr(received ? "customers" : "suppliers")}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className={cn("mt-1.5 text-sm", tried && errors.name ? "text-destructive" : "text-muted-foreground")}>
            {tried && errors.name ? errors.name : party ? tr(received ? "chq_linked_r" : "chq_linked_i") : tr("chq_pick_hint")}
          </p>
        </div>

        <AmountField id="chq-amount" label={tr("amount")} value={amount} onChange={setAmount} size="md" />
        {tried && errors.amount && <p className="-mt-2 text-sm text-destructive">{errors.amount}</p>}

        <Field
          label={tr("chq_no")}
          inputMode="numeric"
          dir="ltr"
          value={no}
          onChange={(e) => setNo(e.target.value.replace(/[^\d\s-]/g, ""))}
          error={tried && errors.no ? errors.no : undefined}
          hint={dupe ? <span className="font-medium text-warning">{tr("cheque_no_dup", { no: dupe.chequeNo, name: dupe.partyName })}</span> : undefined}
          maxLength={20}
        />

        <div>
          <Field label={`${tr("chq_bank")} · ${tr("optional")}`} value={bank} onChange={(e) => setBank(e.target.value)} maxLength={60} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {banks.map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBank(b)}
                className={cn(
                  "h-10 rounded-full border px-4 text-sm",
                  bank === b ? "border-foreground bg-foreground text-background" : "border-border bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                {b}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-sm font-medium">{tr("chq_date")}</p>
          <Chips value={dateChips.some((d) => d.value === date) ? date : ""} onChange={setDate} options={dateChips} />
          <input
            type="date"
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            aria-label={tr("chq_date")}
            className={cn(inputClass, "mt-2 w-auto")}
          />
        </div>

        <Field label={`${tr("note")} · ${tr("optional")}`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} />
      </div>
    </Sheet>
  );
}
