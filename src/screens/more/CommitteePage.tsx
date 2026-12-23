import { useId, useMemo, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { ArrowUp, ChevronDown, CircleCheck, Circle, HandCoins, MessageCircle, Pencil, Plus, Shuffle, Undo2, X } from "lucide-react";
import type { Committee, CommitteeMember } from "@/types";
import {
  db,
  addCommittee,
  updateCommittee,
  deleteCommittee,
  setCommitteePaid,
  setCommitteeGiven,
  currentMonth,
  stageOf,
  monthOf,
  potOf,
  turnOf,
  paidIds,
  unpaidIn,
  drawOrder,
  COMMITTEE_MAX_MEMBERS,
  ValidationError,
  type MemberInput,
} from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useFeature } from "@/contexts/ModeContext";
import { useSettings } from "@/hooks/useData";
import { useToday } from "@/hooks/useToday";
import { useActor } from "@/hooks/useActor";
import { can } from "@/data/actor";
import { useAllCustomers } from "@/data/liveStore";
import { TopBar, IconButton } from "@/ui/TopBar";
import { EmptyState, Group, Row } from "@/ui/List";
import { Button } from "@/ui/Button";
import { Field, inputClass } from "@/ui/Field";
import { MoneyInput } from "@/ui/MoneyInput";
import { Sheet } from "@/ui/Sheet";
import { Avatar } from "@/ui/Avatar";
import { Money } from "@/ui/Money";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { cn, formatCurrency, shareOnWhatsApp, todayLocal } from "@/lib/utils";

type Tr = ReturnType<typeof useTr>;

const showErr = (tr: Tr, e: unknown) => toast.error(e instanceof ValidationError && e.key ? tr(e.key, e.vars) : e instanceof Error ? e.message : String(e));

function useMonthName() {
  const { lang } = useLanguage();
  return (ym: string) => new Date(`${ym}-15T12:00:00`).toLocaleDateString(lang === "ur" ? "ur-PK" : "en-PK", { month: "short", year: "numeric" });
}
function useDayName() {
  const { lang } = useLanguage();
  return (iso: string) =>
    new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(lang === "ur" ? "ur-PK" : "en-PK", { day: "numeric", month: "short" });
}

/** May this person see committees here? */
function useAllowed(): boolean {
  const on = useFeature("committee");
  const actor = useActor();
  return on && can("cashOut", actor);
}

const STAGE_ORDER = { running: 0, upcoming: 1, finished: 2 } as const;

// ── List ─────────────────────────────────────────────────────────────────────

export function CommitteesPage() {
  const tr = useTr();
  const allowed = useAllowed();
  const today = useToday();
  const monthName = useMonthName();
  const list = useLiveQuery(() => db.committees.toArray(), []);
  const [adding, setAdding] = useState(false);

  const sorted = useMemo(
    () => (list ?? []).slice().sort((a, b) => STAGE_ORDER[stageOf(a, today)] - STAGE_ORDER[stageOf(b, today)] || b.createdAt.localeCompare(a.createdAt)),
    [list, today],
  );

  if (!allowed) return <Navigate to="/more" replace />;

  return (
    <>
      <TopBar title={tr("committees")} back="/more" />
      <div className="mx-auto w-full max-w-md space-y-6 px-4 pb-28 pt-4 lg:pb-10">
        {list && list.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card">
            <EmptyState icon={<HandCoins className="h-6 w-6" />} title={tr("cm_empty")} />
          </div>
        ) : (
          <Group>
            {sorted.map((c) => {
              const stage = stageOf(c, today);
              const k = currentMonth(c, today);
              const paid = paidIds(c, k).size;
              const turn = turnOf(c, k);
              const sub =
                stage === "upcoming"
                  ? tr("cm_starts", { month: monthName(c.startMonth) })
                  : stage === "finished"
                    ? tr("cm_finished")
                    : tr("cm_turn", { name: turn?.name ?? "" });
              return (
                <Row
                  key={c.id}
                  to={`/more/committees/${c.id}`}
                  title={c.name}
                  subtitle={
                    <>
                      <Money value={c.amount} /> · {sub}
                    </>
                  }
                  right={
                    stage === "finished" ? undefined : (
                      <span
                        dir="ltr"
                        className={cn(
                          "num shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold",
                          paid === c.members.length ? "bg-success/10 text-success" : "bg-muted text-muted-foreground",
                        )}
                      >
                        {paid}/{c.members.length}
                      </span>
                    )
                  }
                  chevron
                />
              );
            })}
          </Group>
        )}
        <Button block size="lg" icon={<Plus className="h-5 w-5" />} onClick={() => setAdding(true)}>
          {tr("cm_new")}
        </Button>
      </div>
      {adding && <CommitteeForm cur={null} onClose={() => setAdding(false)} />}
    </>
  );
}

// ── One committee ────────────────────────────────────────────────────────────

export function CommitteePage() {
  const tr = useTr();
  const allowed = useAllowed();
  const { id = "" } = useParams();
  const today = useToday();
  const monthName = useMonthName();
  const c = useLiveQuery(async () => (await db.committees.get(id)) ?? null, [id]);
  const [editing, setEditing] = useState(false);
  const [showPast, setShowPast] = useState(false);

  if (!allowed) return <Navigate to="/more" replace />;
  if (c === null) return <Navigate to="/more/committees" replace />;
  if (!c) return <TopBar title={tr("committees")} back="/more/committees" />;

  const n = c.members.length;
  const stage = stageOf(c, today);
  const k = currentMonth(c, today);
  const pastCount = stage === "finished" ? n - 1 : k;
  const status =
    stage === "upcoming" ? tr("cm_starts", { month: monthName(c.startMonth) }) : stage === "finished" ? tr("cm_finished") : tr("cm_month_of", { k: k + 1, n });

  return (
    <>
      <TopBar
        title={c.name}
        back="/more/committees"
        actions={
          <IconButton label={tr("edit")} onClick={() => setEditing(true)}>
            <Pencil className="h-5 w-5" />
          </IconButton>
        }
      />
      <div className="mx-auto w-full max-w-md space-y-6 px-4 pb-28 pt-4 lg:pb-10">
        <section className="rounded-2xl border border-border bg-card p-5">
          <p className="ur-tight text-sm font-medium text-muted-foreground">{tr("cm_pot")}</p>
          <p className="mt-0.5 text-[2rem] font-bold leading-tight">
            <Money value={potOf(c)} />
          </p>
          <p className="ur-tight mt-1 text-sm text-muted-foreground">
            <span dir="ltr" className="num whitespace-nowrap">
              {formatCurrency(c.amount)} × {n}
            </span>{" "}
            · {status}
          </p>
        </section>

        <MonthBlock c={c} k={stage === "finished" ? n - 1 : k} />

        {pastCount > 0 && (
          <section>
            <button
              type="button"
              onClick={() => setShowPast(!showPast)}
              aria-expanded={showPast}
              className="flex min-h-11 w-full items-center gap-2 px-1 text-start text-[0.8125rem] font-semibold text-muted-foreground"
            >
              <span className="min-w-0 flex-1">{tr("cm_past")}</span>
              <ChevronDown className={cn("h-4 w-4 transition-transform", showPast && "rotate-180")} />
            </button>
            {showPast && (
              <div className="space-y-6 pt-2">
                {Array.from({ length: pastCount }, (_, i) => pastCount - 1 - i).map((m) => (
                  <MonthBlock key={m} c={c} k={m} past />
                ))}
              </div>
            )}
          </section>
        )}
      </div>
      {editing && <CommitteeForm cur={c} onClose={() => setEditing(false)} />}
    </>
  );
}

/** One month: whose turn, who paid, remind / hand over. */
function MonthBlock({ c, k, past }: { c: Committee; k: number; past?: boolean }) {
  const tr = useTr();
  const today = useToday();
  const monthName = useMonthName();
  const dayName = useDayName();
  const [reminding, setReminding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const paid = paidIds(c, k);
  const unpaid = unpaidIn(c, k);
  const turn = turnOf(c, k);
  const given = c.given[String(k)];
  const pot = potOf(c);

  async function toggle(m: CommitteeMember) {
    setBusy(m.id);
    try {
      await setCommitteePaid(c.id, k, m.id, !paid.has(m.id), today);
    } catch (e) {
      showErr(tr, e);
    } finally {
      setBusy(null);
    }
  }

  async function give(at: string | null) {
    try {
      await setCommitteeGiven(c.id, k, at);
      if (at) toast.success(tr("cm_given_toast", { name: turn?.name ?? "" }));
    } catch (e) {
      showErr(tr, e);
    }
  }

  return (
    <section className="space-y-3">
      <Group
        title={
          <span className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate">{monthName(monthOf(c.startMonth, k))}</span>
            <span dir="ltr" className="num shrink-0">
              {paid.size}/{c.members.length}
            </span>
          </span>
        }
      >
        {turn && (
          <div className="flex items-center gap-3 bg-primary/5 px-4 py-3">
            <Avatar name={turn.name} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold leading-snug">{turn.name}</p>
              <p className="ur-tight text-sm text-muted-foreground">
                {given ? tr("cm_given_on", { date: dayName(given) }) : tr("cm_gets", { amount: formatCurrency(pot) })}
              </p>
            </div>
            {given && (
              <button
                type="button"
                onClick={() => void give(null)}
                aria-label={tr("undo")}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted"
              >
                <Undo2 className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
        {c.members.map((m, i) => {
          const isPaid = paid.has(m.id);
          const on = c.paidAt?.[`${k}:${m.id}`];
          return (
            <button
              key={m.id}
              type="button"
              disabled={busy === m.id}
              onClick={() => void toggle(m)}
              aria-pressed={isPaid}
              className="flex min-h-[3.5rem] w-full items-center gap-3 px-4 py-2 text-start transition-colors hover:bg-muted/60 active:bg-muted"
            >
              {isPaid ? <CircleCheck className="h-6 w-6 shrink-0 text-success" /> : <Circle className="h-6 w-6 shrink-0 text-muted-foreground/50" />}
              <span dir="ltr" className="num w-5 shrink-0 text-center text-xs text-muted-foreground">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium leading-snug">{m.name}</span>
              <span className={cn("ur-tight shrink-0 text-sm", isPaid ? "text-success" : "text-muted-foreground")}>
                {isPaid ? (on ? `${tr("cm_paid")} · ${dayName(on)}` : tr("cm_paid")) : tr("cm_unpaid")}
              </span>
            </button>
          );
        })}
      </Group>

      {unpaid.length > 0 ? (
        <Button block size={past ? "md" : "lg"} variant="secondary" icon={<MessageCircle className="h-5 w-5" />} onClick={() => setReminding(true)}>
          {tr("cm_remind")}
        </Button>
      ) : (
        !given &&
        turn && (
          <Button block size={past ? "md" : "lg"} icon={<HandCoins className="h-5 w-5" />} onClick={() => void give(new Date().toISOString())}>
            {tr("cm_give", { name: turn.name })}
          </Button>
        )
      )}
      {reminding && <RemindSheet c={c} k={k} unpaid={unpaid} onClose={() => setReminding(false)} />}
    </section>
  );
}

function RemindSheet({ c, k, unpaid, onClose }: { c: Committee; k: number; unpaid: CommitteeMember[]; onClose: () => void }) {
  const tr = useTr();
  const settings = useSettings();
  const monthName = useMonthName();
  const [sent, setSent] = useState<Set<string>>(new Set());
  const send = (m: CommitteeMember) => {
    shareOnWhatsApp(
      tr("cm_remind_msg", {
        name: m.name,
        committee: c.name,
        month: monthName(monthOf(c.startMonth, k)),
        amount: formatCurrency(c.amount),
        shop: settings?.shopName || tr("app_name"),
      }),
      m.phone || undefined,
    );
    setSent((s) => new Set(s).add(m.id));
  };
  return (
    <Sheet open onClose={onClose} title={tr("cm_remind")} focusField={false}>
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
        {unpaid.map((m) => (
          <div key={m.id} className="flex min-h-[3.5rem] items-center gap-3 px-4 py-2">
            <Avatar name={m.name} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium leading-snug">{m.name}</p>
              {m.phone && (
                <p dir="ltr" className="num truncate text-start text-sm text-muted-foreground">
                  {m.phone}
                </p>
              )}
            </div>
            <Button size="sm" variant={sent.has(m.id) ? "ghost" : "secondary"} icon={<MessageCircle className="h-4 w-4" />} onClick={() => send(m)}>
              {tr("whatsapp")}
            </Button>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

// ── New / edit ───────────────────────────────────────────────────────────────

const thisMonth = () => todayLocal().slice(0, 7);
const tempId = () => `m_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;

function CommitteeForm({ cur, onClose }: { cur: Committee | null; onClose: () => void }) {
  const tr = useTr();
  const navigate = useNavigate();
  const customers = useAllCustomers();
  const listId = useId();
  const monthName = useMonthName();
  const [name, setName] = useState(cur?.name ?? "");
  const [amount, setAmount] = useState(cur ? String(cur.amount) : "");
  const [start, setStart] = useState(cur?.startMonth ?? thisMonth());
  const [members, setMembers] = useState<MemberInput[]>(cur?.members.map((m) => ({ ...m })) ?? []);
  const [who, setWho] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [askDelete, setAskDelete] = useState(false);

  const named = useMemo(() => (customers ?? []).filter((x) => x.isActive !== false && x.name.trim()), [customers]);
  const full = members.length >= COMMITTEE_MAX_MEMBERS;
  // A year either side of now (and the saved month, wherever it is).
  const months = useMemo(() => {
    const base = thisMonth();
    const list = Array.from({ length: 25 }, (_, i) => monthOf(base, i - 12));
    if (!list.includes(start)) list.push(start);
    return list.sort();
  }, [start]);

  function pickName(v: string) {
    setWho(v.slice(0, 80));
    // A customer's name: copy their phone too.
    const hit = named.find((x) => x.name.trim().toLowerCase() === v.trim().toLowerCase());
    if (hit?.phone) setPhone(hit.phone.slice(0, 30));
  }

  function addMember() {
    const nm = who.trim();
    if (!nm || full) return;
    setMembers((list) => [...list, { id: tempId(), name: nm, phone: phone.trim() || undefined }]);
    setWho("");
    setPhone("");
    document.getElementById("cm-who")?.focus();
  }

  const move = (i: number) => setMembers((list) => (i <= 0 ? list : [...list.slice(0, i - 1), list[i], list[i - 1], ...list.slice(i + 1)]));
  const remove = (i: number) => setMembers((list) => list.filter((_, j) => j !== i));

  async function save() {
    setBusy(true);
    try {
      const input = { name, amount: Number(amount), startMonth: start, members };
      if (cur) await updateCommittee(cur.id, input);
      else {
        const c = await addCommittee(input);
        navigate(`/more/committees/${c.id}`);
      }
      toast.success(tr("saved"));
      onClose();
    } catch (e) {
      showErr(tr, e);
    } finally {
      setBusy(false);
    }
  }

  const ready = !!name.trim() && Number(amount) > 0 && /^\d{4}-\d{2}$/.test(start) && members.length >= 2;

  return (
    <Sheet
      open
      onClose={onClose}
      title={cur ? tr("cm_edit") : tr("cm_new")}
      footer={
        <Button block size="lg" loading={busy} disabled={!ready} onClick={() => void save()}>
          {tr("save")}
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label={tr("name")} value={name} onChange={(e) => setName(e.target.value.slice(0, 80))} placeholder={tr("cm_name_ph")} />
        <div className="grid grid-cols-2 gap-3">
          <MoneyInput id="cm-amount" label={tr("cm_amount")} value={amount} onChange={setAmount} />
          <div className="min-w-0">
            <label htmlFor="cm-start" className="mb-1.5 block truncate text-sm font-medium leading-snug text-muted-foreground">
              {tr("cm_start")}
            </label>
            <select id="cm-start" value={start} onChange={(e) => setStart(e.target.value)} className={cn(inputClass, "px-2.5")}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthName(m)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-muted-foreground">
              {tr("cm_members")} <span className="num">({members.length})</span>
            </p>
            {members.length >= 2 && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Shuffle className="h-4 w-4" />}
                onClick={() => {
                  setMembers((list) => drawOrder(list));
                  toast.success(tr("cm_drawn"));
                }}
              >
                {tr("cm_draw")}
              </Button>
            )}
          </div>

          {members.length > 0 && (
            <ol className="mb-3 divide-y divide-border overflow-hidden rounded-2xl border border-border">
              {members.map((m, i) => (
                <li key={m.id ?? i} className="flex min-h-12 items-center gap-2 ps-3">
                  <span dir="ltr" className="num w-5 shrink-0 text-center text-xs text-muted-foreground">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1 py-1.5">
                    <p className="truncate font-medium leading-snug">{m.name}</p>
                    {m.phone && (
                      <p dir="ltr" className="num truncate text-start text-xs text-muted-foreground">
                        {m.phone}
                      </p>
                    )}
                  </div>
                  {i > 0 && (
                    <button
                      type="button"
                      onClick={() => move(i)}
                      aria-label={tr("cm_move_up")}
                      className="grid h-11 w-10 shrink-0 place-items-center text-muted-foreground hover:bg-muted"
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => remove(i)}
                    aria-label={tr("delete")}
                    className="grid h-11 w-10 shrink-0 place-items-center text-muted-foreground hover:bg-muted"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ol>
          )}

          {!full && (
            <div className="space-y-2">
              <input
                id="cm-who"
                list={listId}
                value={who}
                onChange={(e) => pickName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addMember();
                  }
                }}
                placeholder={tr("cm_member_ph")}
                aria-label={tr("cm_member_ph")}
                className={inputClass}
                autoComplete="off"
              />
              <datalist id={listId}>
                {named.slice(0, 300).map((x) => (
                  <option key={x.id} value={x.name} />
                ))}
              </datalist>
              <div className="flex gap-2">
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.slice(0, 30))}
                  placeholder={`${tr("phone")} · ${tr("optional")}`}
                  aria-label={tr("phone")}
                  inputMode="tel"
                  type="tel"
                  dir="ltr"
                  className={cn(inputClass, "min-w-0 flex-1")}
                />
                <Button
                  size="lg"
                  variant="secondary"
                  className="shrink-0 rounded-xl"
                  icon={<Plus className="h-5 w-5" />}
                  disabled={!who.trim()}
                  onClick={addMember}
                >
                  {tr("cm_add")}
                </Button>
              </div>
            </div>
          )}
          {members.length < 2 && <p className="mt-2 text-sm text-muted-foreground">{tr("cm_err_members")}</p>}
        </div>

        {cur && (
          <Button variant="danger-ghost" onClick={() => setAskDelete(true)}>
            {tr("delete")}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={askDelete}
        onOpenChange={setAskDelete}
        title={tr("cm_delete_q", { name: cur?.name ?? "" })}
        description={tr("bin_note")}
        confirmLabel={tr("delete")}
        cancelLabel={tr("cancel")}
        onConfirm={async () => {
          try {
            await deleteCommittee(cur!.id);
            onClose();
            navigate("/more/committees", { replace: true });
          } catch (e) {
            showErr(tr, e);
          }
        }}
      />
    </Sheet>
  );
}
