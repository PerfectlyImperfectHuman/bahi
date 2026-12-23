/**
 * Collect dues: everyone who owes, oldest and promised first, with one tap to
 * send each a WhatsApp reminder. "Send to next" walks down the list, skipping
 * people already reminded today, so a whole evening's reminders take minutes.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Check, MessageCircle, Phone } from "lucide-react";
import { toast } from "sonner";
import { errorText } from "@/hooks/useBusy";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useSettings, type CustomerWithBalance } from "@/hooks/useData";
import { ageBucket, daysSince, markReminded, remindedToday, type AgeBucket } from "@/lib/db";
import { cn, formatCurrency, roundMoney, shareOnWhatsApp } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Chips } from "@/ui/Segmented";
import { Money } from "@/ui/Money";
import { Avatar } from "@/ui/Avatar";
import { MsgOptions } from "./MsgOptions";
import { reminderText, reminderTone, useMsgDetails, useMsgLang } from "./messages";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/data/schema";
import { useFeature } from "@/contexts/ModeContext";

type Show = "all" | "promised" | "fresh";

const BUCKET_BG = ["bg-primary/70", "bg-warning", "bg-orange-500", "bg-destructive"] as const;

export function CollectSheet({ open, onClose, customers, today }: { open: boolean; onClose: () => void; customers: CustomerWithBalance[]; today: string }) {
  const tr = useTr();
  const { lang } = useLanguage();
  const settings = useSettings();
  const [show, setShow] = useState<Show>("all");
  const [bucket, setBucket] = useState<AgeBucket | null>(null);
  const [msgLang, setMsgLang] = useMsgLang(lang);
  const [details, setDetails] = useMsgDetails();
  // Pro: a customer whose cheque (not cleared yet) covers what they owe isn't chased.
  const chequesOn = useFeature("cheques");
  const chequeBy = useLiveQuery(async () => {
    if (!chequesOn || !open) return new Map<string, number>();
    const m = new Map<string, number>();
    const pending = await db.cheques.where("status").equals("pending").toArray();
    for (const q of pending)
      if (q.type === "received" && q.partyId && q.partyType !== "supplier") m.set(q.partyId, roundMoney((m.get(q.partyId) ?? 0) + q.amount));
    return m;
  }, [chequesOn, open]);

  const owing = useMemo(
    () =>
      customers
        .filter((c) => c.balance > 0)
        .map((c) => {
          const days = daysSince(c.owedSince, today);
          // How much of the balance sits in each age group (each unpaid udhar by its own date).
          const inBucket = [0, 0, 0, 0];
          for (const l of c.lots ?? []) {
            const b = ageBucket(daysSince(l.date, today));
            inBucket[b] = roundMoney(inBucket[b] + l.amount);
          }
          if (!c.lots?.length) inBucket[ageBucket(days)] = c.balance;
          const cheque = chequeBy?.get(c.id) ?? 0;
          return {
            c,
            days,
            bucket: ageBucket(days),
            inBucket,
            promised: !!c.promiseDate && c.promiseDate <= today,
            reminded: remindedToday(c, today),
            cheque,
            covered: cheque > 0 && cheque >= c.balance,
          };
        })
        .sort(
          (a, b) =>
            Number(a.covered) - Number(b.covered) || Number(b.promised) - Number(a.promised) || b.days - a.days || b.c.balance - a.c.balance,
        ),
    [customers, today, chequeBy],
  );

  const buckets = useMemo(() => {
    const amt = [0, 0, 0, 0];
    const n = [0, 0, 0, 0];
    for (const o of owing)
      o.inBucket.forEach((a, b) => {
        if (a <= 0) return;
        amt[b] = roundMoney(amt[b] + a);
        n[b]++;
      });
    return { amt, n };
  }, [owing]);
  const total = roundMoney(buckets.amt.reduce((s, a) => s + a, 0));
  const promisedCount = owing.filter((o) => o.promised).length;

  const list = owing.filter(
    (o) => (bucket === null || o.inBucket[bucket] > 0) && (show === "all" || (show === "promised" ? o.promised : !o.reminded)),
  );
  const left = list.filter((o) => !o.reminded && !o.covered);

  function send(c: CustomerWithBalance, days = 0, broken = false) {
    const text = reminderText(
      msgLang,
      settings,
      c.name,
      c.balance,
      details ? { owedSince: c.owedSince, lastPayment: c.lastPayment ? { date: c.lastPayment, amount: c.lastPaymentAmount } : null } : undefined,
      reminderTone(days, broken),
    );
    shareOnWhatsApp(text, c.phone || undefined);
    void markReminded(c.id).catch((e) => toast.error(errorText(e)));
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("collect_dues")}
      subtitle={owing.length ? tr(owing.length === 1 ? "collect_sub_one" : "collect_sub", { n: owing.length, amount: formatCurrency(total) }) : undefined}
      wide
      focusField={false}
      footer={
        owing.length > 0 ? (
          <Button size="lg" block variant="got" icon={<MessageCircle className="h-5 w-5" />} disabled={!left.length} onClick={() => left[0] && send(left[0].c, left[0].days, left[0].promised && left[0].c.promiseDate! < today)}>
            {left.length ? tr("send_next", { n: left.length }) : tr("all_reminded")}
          </Button>
        ) : undefined
      }
    >
      {owing.length === 0 ? (
        <p className="py-10 text-center text-muted-foreground">{tr("nobody_owes")}</p>
      ) : (
        <div className="space-y-4">
          {/* How old the dues are: a bar, and four buttons that filter the list */}
          <div>
            <div className="flex h-3 overflow-hidden rounded-full bg-muted" aria-hidden>
              {buckets.amt.map((a, i) => (a > 0 ? <div key={i} className={BUCKET_BG[i]} style={{ width: `${(a / total) * 100}%` }} /> : null))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {([0, 1, 2, 3] as AgeBucket[]).map((b) => (
                <button
                  key={b}
                  type="button"
                  aria-pressed={bucket === b}
                  disabled={!buckets.n[b]}
                  onClick={() => setBucket(bucket === b ? null : b)}
                  className={cn(
                    "rounded-xl border px-3 py-2 text-start transition-colors disabled:opacity-40",
                    bucket === b ? "border-foreground bg-muted" : "border-border bg-card hover:bg-muted/60",
                  )}
                >
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", BUCKET_BG[b])} />
                    <span className="truncate">{tr(`age_${b}` as "age_0")}</span>
                  </span>
                  <Money value={buckets.amt[b]} tone={b >= 2 && buckets.amt[b] > 0 ? "gave" : "plain"} className="mt-0.5 block text-sm font-semibold" />
                  <span className="text-xs text-muted-foreground">{buckets.n[b] === 1 ? tr("one_person") : tr("n_people", { n: buckets.n[b] })}</span>
                </button>
              ))}
            </div>
          </div>

          <Chips
            value={show}
            onChange={setShow}
            options={[
              { value: "all", label: tr("filter_all") },
              ...(promisedCount ? [{ value: "promised" as const, label: `${tr("filter_promised")} · ${promisedCount}` }] : []),
              { value: "fresh", label: tr("filter_not_reminded") },
            ]}
          />

          <MsgOptions value={msgLang} onChange={setMsgLang} details={details} onDetails={setDetails} />

          <ul className="divide-y divide-border rounded-2xl border border-border">
            {list.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted-foreground">{tr("all_reminded")}</li>}
            {list.map(({ c, days, promised, reminded, cheque }) => (
              <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
                <Link to={`/khata/c/${c.id}`} onClick={onClose} className="flex min-w-0 flex-1 items-center gap-3">
                  <Avatar name={c.name} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{c.name}</span>
                    <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      {promised && <span className="font-medium text-destructive">{tr(c.promiseDate === today ? "due_today" : "overdue")}</span>}
                      {days > 0 && <span className={cn(days > 60 && "text-destructive")}>{tr("age_short", { n: days })}</span>}
                      {cheque > 0 && <span className="font-medium text-success">{tr("cheque_covers", { amount: formatCurrency(cheque) })}</span>}
                      {reminded && (
                        <span className="inline-flex items-center gap-0.5 text-success">
                          <Check className="h-3 w-3" />
                          {tr("reminded_when", { when: tr("today") })}
                        </span>
                      )}
                    </span>
                  </span>
                  <Money value={c.balance} tone="gave" className="shrink-0 text-sm font-semibold" />
                </Link>
                {c.phone ? (
                  <a href={`tel:${c.phone}`} aria-label={`${tr("call")} ${c.name}`} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-muted text-foreground hover:bg-secondary">
                    <Phone className="h-4 w-4" />
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => send(c, days, promised && c.promiseDate! < today)}
                  aria-label={`${tr("whatsapp")} ${c.name}`}
                  className={cn(
                    "grid h-10 w-10 shrink-0 place-items-center rounded-full",
                    reminded ? "bg-muted text-muted-foreground" : "bg-success/15 text-success hover:bg-success/25",
                  )}
                >
                  <MessageCircle className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  );
}
