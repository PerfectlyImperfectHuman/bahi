import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { phoneHit, searchList, searchScore } from "@/lib/textMatch";
import { Link, useSearchParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { Banknote, Bell, ChevronRight, Download, MessageCircle, Pencil, Plus, RotateCcw, Search, Trash2, Undo2 } from "lucide-react";
import {
  addCheque,
  bounceCheque,
  clearCheque,
  db,
  deleteCheque,
  deleteTransaction,
  nextChequeNo,
  presentAgain,
  updateCheque,
  updateChequeStatus,
  updateSettings,
} from "@/lib/db";
import { useSettings } from "@/hooks/useData";
import { saveTextFile } from "@/lib/fileShare";
import { cell } from "@/lib/itemsFile";
import { remindDaysOf, remindHourOf, rescheduleChequeReminders } from "@/lib/reminders";
import { Switch } from "@/ui/Switch";
import { IconButton } from "@/ui/TopBar";
import { useTr, type TrKey } from "@/lib/tr";
import { amountOf } from "@/lib/calc";
import { useBusy } from "@/hooks/useBusy";
import { useToday } from "@/hooks/useToday";
import { useLanguage } from "@/contexts/LanguageContext";
import { addDaysLocal, cn, dateInputToISO, formatCurrency, shareOnWhatsApp, sumMoney, toLocalDateInput } from "@/lib/utils";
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
  const settings = useSettings();
  const [params, setParams] = useSearchParams();
  // The khata page links here with ?new=received&party=<id> ("Got a cheque").
  const [type, setType] = useState<ChequeType>(() => (params.get("new") === "issued" ? "issued" : "received"));
  const [adding, setAdding] = useState(() => params.has("new"));
  const [startParty] = useState(() => params.get("party") ?? "");
  const [editId, setEditId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);
  const [remindOpen, setRemindOpen] = useState(false);
  const [q, setQ] = useState("");

  const all = cheques ?? [];
  const closeAdd = () => {
    setAdding(false);
    setEditId(null);
    if (params.has("new")) {
      const p = new URLSearchParams(params);
      p.delete("new");
      p.delete("party");
      setParams(p, { replace: true });
    }
  };
  const openOf = (t: ChequeType) => all.filter((c) => c.type === t && isOpen(c));
  const toReceive = sumMoney(openOf("received").map((c) => c.amount));
  const toGive = sumMoney(openOf("issued").map((c) => c.amount));

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const digits = needle.replace(/[^\d]/g, "");
    const mine = all.filter(
      (c) =>
        c.type === type &&
        (!needle ||
          searchScore(needle, c.partyName) > 0 ||
          searchScore(needle, c.bankName) > 0 ||
          (!!digits && (c.chequeNo.replace(/[^\d]/g, "").includes(digits) || String(c.amount).startsWith(digits)))),
    );
    const byDate = (a: Cheque, b: Cheque) => a.chequeDate.localeCompare(b.chequeDate);
    const pending = mine.filter((c) => c.status === "pending").sort(byDate);
    return {
      due: pending.filter((c) => ymdOf(c) <= today),
      coming: pending.filter((c) => ymdOf(c) > today),
      bank: mine.filter((c) => c.status === "deposited").sort(byDate),
      done: mine.filter((c) => !isOpen(c)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    };
  }, [all, type, today, q]);
  const week = useMemo(() => {
    const end = addDaysLocal(today, 7);
    const list = groups.coming.filter((c) => ymdOf(c) <= end);
    return { n: list.length, amount: sumMoney(list.map((c) => c.amount)) };
  }, [groups.coming, today]);
  const remindDays = remindDaysOf(settings);
  const remindOn = settings?.chequeReminders !== false;

  async function downloadCsv() {
    const head = "type,status,party,amount,cheque_no,bank,cheque_date,bounces,notes";
    const rows = [...all]
      .sort((a, b) => a.chequeDate.localeCompare(b.chequeDate))
      .map((c) =>
        [c.type, c.status, c.partyName, c.amount, c.chequeNo, c.bankName, ymdOf(c), c.bounces ?? 0, c.notes].map((v) => cell(v)).join(","),
      );
    await saveTextFile(`bahi-cheques-${today}.csv`, "\uFEFF" + [head, ...rows].join("\r\n"), "text/csv");
  }

  const current = all.find((c) => c.id === openId) ?? null;
  const received = type === "received";

  return (
    <>
      <TopBar
        title={tr("cheques")}
        back="/more"
        actions={
          <>
            {all.length > 0 && (
              <IconButton label={tr("chq_csv")} onClick={() => void downloadCsv()}>
                <Download className="h-5 w-5" />
              </IconButton>
            )}
            <Button size="sm" variant="secondary" className="hidden lg:inline-flex" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>
              {tr("chq_new")}
            </Button>
          </>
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

        <button
          type="button"
          onClick={() => setRemindOpen(true)}
          className="flex w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-start text-sm hover:bg-muted/50"
        >
          <Bell className={cn("h-5 w-5 shrink-0", remindOn ? "text-primary" : "text-muted-foreground")} />
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{tr("rem_title")}</span>
            <span className="block text-muted-foreground">
              {remindOn ? tr(remindDays ? "rem_summary" : "rem_summary_day", { n: remindDays, time: hourLabel(remindHourOf(settings)) }) : tr("off")}
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
        </button>

        {all.filter((c) => c.type === type).length > 6 && (
          <div className="relative">
            <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tr("chq_search")}
              aria-label={tr("chq_search")}
              className={cn(inputClass, "ps-10")}
            />
          </div>
        )}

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
            <Group title={tr("chq_coming")} hint={week.n ? tr("chq_week", { n: week.n, amount: formatCurrency(week.amount) }) : undefined}>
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

      <NewChequeSheet
        open={adding || !!editId}
        onClose={closeAdd}
        type={type}
        cheques={all}
        onSaved={setType}
        editing={all.find((c) => c.id === editId) ?? null}
        partyId={startParty}
      />
      <ChequeSheet
        cheque={current}
        onClose={() => setOpenId(null)}
        onEdit={(id) => {
          setOpenId(null);
          setEditId(id);
        }}
      />
      <ReminderSheet open={remindOpen} onClose={() => setRemindOpen(false)} />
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
            <span className={cn("text-xs", c.bounces ? "font-medium text-destructive" : "text-muted-foreground")}>
              {c.bounces ? `${tr("chq_bounced_n", { n: c.bounces })} · ` : ""}
              {when.rel}
            </span>
          ) : (
            <span className={cn("rounded-full px-2 py-px text-xs font-medium", st.cls)}>{tr(st.key)}</span>
          )}
        </span>
      </button>
    </li>
  );
}

/** One cheque: details and the next step for its status. */
function ChequeSheet({ cheque, onClose, onEdit }: { cheque: Cheque | null; onClose: () => void; onEdit: (id: string) => void }) {
  const tr = useTr();
  const today = useToday();
  const when = useWhen();
  const { lang } = useLanguage();
  const [busy, run] = useBusy();
  const [confirm, setConfirm] = useState<"clear" | "bounce" | "cancel" | "delete" | "undo" | "again" | null>(null);
  const [charge, setCharge] = useState("");
  const [againDate, setAgainDate] = useState(today);
  const partyPhone = useLiveQuery(async () => {
    if (!cheque?.partyId) return "";
    const p = cheque.partyType === "supplier" ? await db.suppliers.get(cheque.partyId) : await db.customers.get(cheque.partyId);
    return p?.phone ?? "";
  }, [cheque?.partyId, cheque?.partyType]);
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

  const toCustomer = received && c.partyType === "customer" && !!c.partyId;
  const message = (): string => {
    const vars = { name: c.partyName, amount: formatCurrency(c.amount), no: c.chequeNo, date: w.date, bank: c.bankName || "" };
    if (c.status === "bounced") return tr("chq_msg_bounced", vars);
    return tr(received ? "chq_msg_deposit" : "chq_msg_issued", vars);
  };
  const actions: ReactNode[] = [];
  if (c.status === "bounced")
    actions.push(
      <Button key="again" size="lg" block icon={<RotateCcw className="h-5 w-5" />} disabled={busy} onClick={() => {
        setAgainDate(today);
        setConfirm("again");
      }}>
        {tr("chq_again")}
      </Button>,
    );
  if (c.status === "cleared" && c.clearedTransactionId)
    actions.push(
      <Button key="undo" variant="secondary" size="lg" block icon={<Undo2 className="h-5 w-5" />} disabled={busy} onClick={() => setConfirm("undo")}>
        {tr("chq_undo_clear")}
      </Button>,
    );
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
        <Button variant="secondary" disabled={busy} onClick={() => {
          setCharge("");
          setConfirm("bounce");
        }}>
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

          <div className="grid grid-cols-2 gap-2">
            {c.partyType !== "other" && c.status !== "cancelled" && c.status !== "cleared" && (
              <Button variant="secondary" icon={<MessageCircle className="h-4 w-4" />} onClick={() => shareOnWhatsApp(message(), partyPhone || undefined)}>
                {tr("whatsapp")}
              </Button>
            )}
            {c.status !== "cleared" && (
              <Button variant="secondary" icon={<Pencil className="h-4 w-4" />} disabled={busy} onClick={() => onEdit(c.id)}>
                {tr("edit")}
              </Button>
            )}
          </div>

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
      <Sheet
        open={confirm === "bounce"}
        onClose={() => setConfirm(null)}
        title={tr("chq_bounce_q")}
        subtitle={`${c.partyName} · ${formatCurrency(c.amount)}`}
        focusField={false}
        footer={
          <Button
            size="lg"
            block
            variant="gave"
            loading={busy}
            onClick={() =>
              void run(async () => {
                const fee = toCustomer ? amountOf(charge) ?? 0 : 0;
                await bounceCheque(c.id, fee);
                toast.success(tr(fee ? "chq_bounced_fee_toast" : "chq_bounced_toast", { amount: formatCurrency(fee) }));
                setConfirm(null);
              })
            }
          >
            {tr("chq_mark_bounced")}
          </Button>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">{tr("chq_bounce_body")}</p>
          {toCustomer && (
            <>
              <AmountField id="chq-fee" label={`${tr("chq_fee")} · ${tr("optional")}`} value={charge} onChange={setCharge} size="md" />
              <p className="-mt-2 text-sm text-muted-foreground">{tr("chq_fee_hint", { name: c.partyName })}</p>
            </>
          )}
          {(c.bounces ?? 0) > 0 && <p className="text-sm font-medium text-destructive">{tr("chq_bounced_before", { n: c.bounces ?? 0 })}</p>}
        </div>
      </Sheet>
      <Sheet
        open={confirm === "again"}
        onClose={() => setConfirm(null)}
        title={tr("chq_again")}
        subtitle={`${c.partyName} · ${formatCurrency(c.amount)}`}
        focusField={false}
        footer={
          <Button
            size="lg"
            block
            loading={busy}
            onClick={() =>
              void run(async () => {
                await presentAgain(c.id, dateInputToISO(againDate));
                toast.success(tr("chq_again_toast"));
                setConfirm(null);
              })
            }
          >
            {tr("save")}
          </Button>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{tr("chq_again_body")}</p>
          <Chips
            value={[today, addDaysLocal(today, 3), addDaysLocal(today, 7)].includes(againDate) ? againDate : ""}
            onChange={setAgainDate}
            options={[
              { value: today, label: tr("today") },
              { value: addDaysLocal(today, 3), label: tr("in_days", { n: 3 }) },
              { value: addDaysLocal(today, 7), label: tr("in_days", { n: 7 }) },
            ]}
          />
          <input
            type="date"
            value={againDate}
            onChange={(e) => e.target.value && setAgainDate(e.target.value)}
            aria-label={tr("chq_date")}
            className={cn(inputClass, "w-auto")}
            lang={lang}
          />
        </div>
      </Sheet>
      <ConfirmDialog
        open={confirm === "undo"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={tr("chq_undo_q")}
        description={tr("chq_undo_body", { amount: formatCurrency(c.amount), name: c.partyName })}
        confirmLabel={tr("chq_undo_clear")}
        cancelLabel={tr("cancel")}
        onConfirm={() =>
          void run(async () => {
            if (c.clearedTransactionId) await deleteTransaction(c.clearedTransactionId);
            toast.success(tr("chq_undo_toast"));
            setConfirm(null);
          })
        }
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
  editing,
  partyId,
}: {
  open: boolean;
  onClose: () => void;
  type: ChequeType;
  cheques: Cheque[];
  /** The list switches to the side the new cheque is on, so it is seen. */
  onSaved: (type: ChequeType) => void;
  /** Correct this cheque instead of writing a new one. */
  editing?: Cheque | null;
  /** Start with this customer/supplier picked (from their khata page). */
  partyId?: string;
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
    if (editing) {
      setType(editing.type);
      setName(editing.partyName);
      setParty(editing.partyId && editing.partyType !== "other" ? { id: editing.partyId, name: editing.partyName } : null);
      setAmount(String(editing.amount));
      setNo(editing.chequeNo);
      setBank(editing.bankName);
      setDate(toLocalDateInput(editing.chequeDate));
      setNotes(editing.notes);
    } else {
      setType(initialType);
      setName("");
      setParty(null);
      setAmount("");
      setNo("");
      setBank("");
      setDate(today);
      setNotes("");
    }
    setTried(false);
  }, [open, initialType, today, editing]);
  // Opened from a khata page: that customer/supplier is already picked.
  useEffect(() => {
    if (!open || editing || !partyId || party) return;
    const list = initialType === "received" ? customers : suppliers;
    const p = list.find((x) => x.id === partyId);
    if (p) {
      setParty({ id: p.id, name: p.name, phone: p.phone });
      setName(p.name);
    }
  }, [open, editing, partyId, party, customers, suppliers, initialType]);

  const received = type === "received";
  const people: Party[] = (received ? customers : suppliers).filter((p) => p.isActive !== false);
  const q = name.trim().toLowerCase();
  const matches = party || !q ? [] : searchList(people, q, (p) => p.name, (p, s) => phoneHit(p.phone, s)).slice(0, 5);

  const banks = useMemo(() => {
    const used = [...new Set(cheques.map((c) => c.bankName).filter(Boolean))];
    return [...used, ...BANKS.filter((b) => !used.some((u) => u.toLowerCase() === b.toLowerCase()))].slice(0, 10);
  }, [cheques]);

  const amt = amountOf(amount);
  // This shop's own cheque book: suggest the next number.
  const suggestNo = !editing && type === "issued" && !no ? nextChequeNo(cheques, bank) : "";
  // A party whose cheques bounced before is worth a second look.
  const bouncedBefore = party
    ? cheques.filter((c) => c.partyId === party.id && c.id !== editing?.id).reduce((n, c) => n + (c.bounces ?? 0), 0)
    : 0;
  // Same number, same direction, same (or unknown) bank: almost certainly entered twice.
  const noKey = no.replace(/[\s-]/g, "");
  const dupe = noKey
    ? cheques.find(
        (c) =>
          c.id !== editing?.id &&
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
      const fields = {
        partyName: party?.name ?? name.trim(),
        partyId: party?.id,
        partyType: (party ? (received ? "customer" : "supplier") : "other") as Cheque["partyType"],
        amount: amt!,
        chequeNo: no.trim(),
        bankName: bank.trim(),
        chequeDate: dateInputToISO(date),
        notes: notes.trim(),
      };
      if (editing) await updateCheque(editing.id, fields);
      else await addCheque({ ...fields, type, status: "pending" });
      toast.success(tr(editing ? "saved" : "chq_recorded"));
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
      title={tr(editing ? "chq_edit" : "chq_new")}
      footer={
        <Button size="lg" block loading={busy} onClick={save}>
          {tr("save")}
        </Button>
      }
    >
      <div className="space-y-4">
        {!editing && (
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
        )}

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
          {bouncedBefore > 0 && <p className="mt-1 text-sm font-medium text-destructive">{tr("chq_party_bounced", { n: bouncedBefore })}</p>}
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
          hint={
            dupe ? (
              <span className="font-medium text-warning">{tr("cheque_no_dup", { no: dupe.chequeNo, name: dupe.partyName })}</span>
            ) : suggestNo ? (
              <button type="button" onClick={() => setNo(suggestNo)} className="font-medium text-primary">
                {tr("chq_next_no", { no: suggestNo })}
              </button>
            ) : undefined
          }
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

function hourLabel(h: number): string {
  const d = new Date(2000, 0, 1, h);
  return d.toLocaleTimeString("en-PK", { hour: "numeric", hour12: true });
}

/** When cheque reminders ring: how many days before, at what hour, or off. */
function ReminderSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tr = useTr();
  const settings = useSettings();
  const on = settings?.chequeReminders !== false;
  const days = remindDaysOf(settings);
  const hour = remindHourOf(settings);
  const native = !!(globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();
  const set = (u: Parameters<typeof updateSettings>[0]) =>
    void updateSettings(u)
      .then(() => rescheduleChequeReminders())
      .catch(() => toast.error(tr("error_generic")));
  return (
    <Sheet open={open} onClose={onClose} title={tr("rem_title")} focusField={false}>
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-border px-4 py-3">
          <span className="font-medium">{tr("rem_on")}</span>
          <Switch on={on} onChange={() => set({ chequeReminders: !on })} label={tr("rem_on")} />
        </div>
        {on && (
          <>
            <div>
              <p className="mb-1.5 text-sm font-medium">{tr("rem_days_q")}</p>
              <Chips
                value={String(days)}
                onChange={(v) => set({ chequeRemindDays: Number(v) })}
                options={[0, 1, 2, 3, 7].map((n) => ({ value: String(n), label: n ? tr("rem_days_n", { n }) : tr("rem_same_day") }))}
              />
            </div>
            <div>
              <p className="mb-1.5 text-sm font-medium">{tr("rem_time_q")}</p>
              <Chips
                value={String(hour)}
                onChange={(v) => set({ remindHour: Number(v) })}
                options={[8, 9, 10, 12, 17].map((h) => ({ value: String(h), label: hourLabel(h) }))}
              />
            </div>
          </>
        )}
        <p className="text-sm text-muted-foreground">{tr(native ? "rem_how_app" : "rem_how_web")}</p>
      </div>
    </Sheet>
  );
}
