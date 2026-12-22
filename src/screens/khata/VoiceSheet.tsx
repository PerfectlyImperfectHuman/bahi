/**
 * Pro: say a khata line — "Ali ko 500 udhar" — and save it after one look.
 * Nothing is saved without the shopkeeper's tap: the sheet shows who, how
 * much, which way and what for, each changeable, then Save.
 *
 * Accuracy, step by step:
 *  1. The recogniser is told the shop's own names (Android 13+, newer Chrome).
 *  2. It returns up to five guesses; the one that reads as a whole khata line
 *     with a known name wins (pickBest), the others stay one tap away.
 *  3. Names are matched across Urdu and Roman spelling and by sound.
 *  4. Several entries in one breath ("… aur Bilal ne 200 diye") are saved one
 *     after the other.
 * Customers and suppliers both work; for a supplier the sheet speaks in
 * "goods taken" / "money paid".
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Mic, MicOff, Square, Truck, UserPlus } from "lucide-react";
import { addCustomer, addTransaction } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useBusy } from "@/hooks/useBusy";
import { useCustomersWithBalance, useSuppliersWithBalance } from "@/hooks/useData";
import { canListen, listen, type ListenError, type Listening } from "@/lib/voice/listen";
import { matchNames, parseVoice, pickBest, splitVoice, type VoiceKind } from "@/lib/voice/parse";
import { cn, formatCurrency } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { MoneyInput } from "@/ui/MoneyInput";
import { inputClass } from "@/ui/Field";
import { Avatar } from "@/ui/Avatar";
import { balanceText } from "../shared";

type Phase = "idle" | "listening" | "review";
interface Person {
  id: string;
  name: string;
  side: "c" | "s";
  balance: number;
  lastActivity: string | null;
}

const LANG_KEY = "bahi:voiceLang";
const titleCase = (s: string) => s.replace(/(^|\s)(\p{Ll})/gu, (_m, sp: string, c: string) => sp + c.toUpperCase());

export function VoiceSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tr = useTr();
  const navigate = useNavigate();
  const customers = useCustomersWithBalance();
  const suppliers = useSuppliersWithBalance();
  const [busy, run] = useBusy();
  const [phase, setPhase] = useState<Phase>("idle");
  const [speechLang, setSpeechLangState] = useState<"ur-PK" | "en-IN">(() => (localStorage.getItem(LANG_KEY) === "en-IN" ? "en-IN" : "ur-PK"));
  const [heard, setHeard] = useState("");
  const [others, setOthers] = useState<string[]>([]);
  const [queue, setQueue] = useState<string[]>([]);
  const [step, setStep] = useState(0);
  const [error, setError] = useState<ListenError | null>(null);
  const [pick, setPick] = useState<string>(""); // "c:id", "s:id" or "new"
  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState<VoiceKind>("credit");
  const [note, setNote] = useState("");
  const session = useRef<Listening | null>(null);
  const supported = canListen();

  const setSpeechLang = (l: "ur-PK" | "en-IN") => {
    setSpeechLangState(l);
    localStorage.setItem(LANG_KEY, l);
  };

  const people = useMemo<Person[]>(
    () => [
      ...(customers ?? []).filter((c) => c.isActive !== false).map((c) => ({ id: c.id, name: c.name, side: "c" as const, balance: c.balance, lastActivity: c.lastActivity })),
      ...(suppliers ?? []).filter((s) => s.isActive !== false).map((s) => ({ id: s.id, name: s.name, side: "s" as const, balance: s.balance, lastActivity: s.lastActivity })),
    ],
    [customers, suppliers],
  );
  // Recently active people win near-ties (0–1 over the last 60 days).
  const prior = useMemo(() => {
    const now = Date.now();
    return (p: Person) => (p.lastActivity ? Math.max(0, 1 - (now - Date.parse(p.lastActivity)) / (60 * 86400000)) : 0);
  }, []);

  const current = queue[step] ?? heard;
  const parsed = useMemo(() => parseVoice(current), [current]);
  const matches = useMemo(() => matchNames(parsed.name, people, 3, prior), [parsed.name, people, prior]);

  useEffect(() => {
    if (!open) {
      session.current?.stop();
      session.current = null;
      return;
    }
    setPhase("idle");
    setHeard("");
    setOthers([]);
    setQueue([]);
    setStep(0);
    setError(null);
    if (supported) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** Fill the answers from one entry's words (the shopkeeper can still change them). */
  function fill(text: string) {
    const p = parseVoice(text);
    const m = matchNames(p.name, people, 3, prior);
    const top = m[0]?.person;
    setPick(top ? `${top.side}:${top.id}` : p.name ? "new" : "");
    setAmount(p.amount ? String(p.amount) : "");
    // For a supplier, "udhar" means goods taken on credit (the shop got goods).
    const supplierUdhar = top?.side === "s" && p.udhar && !/(^|\s)(ko|کو|to)(\s|$)/i.test(text);
    setKind(supplierUdhar ? "payment" : (p.kind ?? (top?.side === "s" ? "payment" : "credit")));
    setNote(p.note);
  }

  function understand(text: string) {
    const parts = splitVoice(text);
    setQueue(parts);
    setStep(0);
    fill(parts[0] ?? text);
    setPhase("review");
  }

  function start() {
    setError(null);
    setHeard("");
    setOthers([]);
    setPhase("listening");
    const s = listen(speechLang, setHeard, people.map((p) => p.name));
    session.current = s;
    s.done.then(
      (h) => {
        if (session.current !== s) return;
        if (!h.text.trim()) {
          setError("no_speech");
          setPhase("idle");
          return;
        }
        const best = pickBest(h.alts.length ? h.alts : [{ text: h.text }], people);
        setHeard(best.text);
        setOthers(h.alts.map((a) => a.text).filter((t) => t && t !== best.text).slice(0, 3));
        understand(best.text);
      },
      (e: ListenError) => {
        if (session.current !== s) return;
        setError(e);
        setPhase("idle");
      },
    );
  }

  const chosen = pick && pick !== "new" ? people.find((p) => `${p.side}:${p.id}` === pick) : undefined;
  const isSupplier = chosen?.side === "s";
  const value = Number(amount) || 0;
  const canSave = value > 0 && (!!chosen || (pick === "new" && parsed.name.trim().length > 0));
  const more = queue.length > 1 && step < queue.length - 1;

  async function save() {
    await run(async () => {
      let id = chosen?.id;
      let name = chosen?.name ?? "";
      const side = chosen?.side ?? "c";
      if (!id) {
        name = titleCase(parsed.name);
        const c = await addCustomer({ name, phone: "", address: "", notes: "", isActive: true, creditLimit: 0, cnic: "", email: "" });
        id = c.id;
      }
      const type = side === "s" ? (kind === "payment" ? "purchase" : "supplier_payment") : kind;
      await addTransaction({
        type,
        customerId: side === "c" ? id : undefined,
        supplierId: side === "s" ? id : undefined,
        amount: value,
        description: note.trim(),
      });
      const msg =
        side === "s"
          ? `${name}: ${tr(kind === "payment" ? "took_goods" : "paid_supplier")} ${formatCurrency(value)}`
          : tr(kind === "credit" ? "voice_saved_udhar" : "voice_saved_paid", { name, amount: formatCurrency(value) });
      const to = `/khata/${side}/${id}`;
      toast.success(msg, { action: { label: tr("open"), onClick: () => navigate(to) } });
      if (more) {
        setStep(step + 1);
        fill(queue[step + 1]);
      } else onClose();
    });
  }

  const errText: Record<ListenError, string> = {
    denied: tr("voice_err_denied"),
    no_speech: tr("voice_err_nothing"),
    unavailable: tr("voice_err_unavailable"),
    network: tr("voice_err_network"),
    language: tr("voice_err_language"),
    other: tr("voice_err_other"),
  };

  const saveLabel =
    value <= 0
      ? tr("save")
      : isSupplier
        ? `${tr(kind === "payment" ? "took_goods" : "paid_supplier")} ${formatCurrency(value)}`
        : tr(kind === "credit" ? "voice_save_udhar" : "voice_save_paid", { amount: formatCurrency(value) });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={queue.length > 1 ? `${tr("voice_title")} · ${tr("voice_step", { n: step + 1, of: queue.length })}` : tr("voice_title")}
      focusField={false}
      footer={
        phase === "review" ? (
          <div className="flex gap-2">
            <Button variant="secondary" size="lg" icon={<Mic className="h-5 w-5" />} onClick={start} disabled={!supported} aria-label={tr("voice_again")}>
              <span className="hidden sm:inline">{tr("voice_again")}</span>
            </Button>
            <Button size="lg" block variant={kind === "credit" ? "gave" : "got"} loading={busy} disabled={!canSave} onClick={() => void save()}>
              {more ? `${saveLabel} · ${tr("voice_next")}` : saveLabel}
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {phase !== "review" && (
          <div className="flex flex-col items-center gap-4 py-4 text-center">
            <button
              type="button"
              onClick={() => (phase === "listening" ? session.current?.stop() : start())}
              disabled={!supported}
              aria-label={phase === "listening" ? tr("voice_stop") : tr("voice_speak")}
              className={cn(
                "relative grid h-24 w-24 place-items-center rounded-full text-primary-foreground transition-transform active:scale-95",
                supported ? "bg-primary" : "bg-muted text-muted-foreground",
              )}
            >
              {phase === "listening" && <span className="absolute inset-0 animate-ping rounded-full bg-primary/30 motion-reduce:hidden" />}
              {!supported ? <MicOff className="h-10 w-10" /> : phase === "listening" ? <Square className="h-9 w-9" /> : <Mic className="h-10 w-10" />}
            </button>
            <p className="font-medium">{!supported ? tr("voice_err_unavailable") : phase === "listening" ? tr("voice_listening") : tr("voice_tap")}</p>
            <p className="min-h-[1.5rem] text-lg" dir="auto">
              {heard || <span className="text-muted-foreground">{tr("voice_example")}</span>}
            </p>
            {phase === "idle" && !heard && <p className="max-w-xs text-sm text-muted-foreground">{tr("voice_tips")}</p>}
            {error && <p className="text-sm font-medium text-destructive">{errText[error]}</p>}
            {supported && phase === "idle" && (
              <Segmented
                value={speechLang}
                onChange={setSpeechLang}
                options={[
                  { value: "ur-PK", label: "اردو" },
                  { value: "en-IN", label: "English" },
                ]}
              />
            )}
          </div>
        )}

        {/* Typing works everywhere (and fixes a misheard word). */}
        {(phase !== "listening" || !supported) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (heard.trim()) understand(heard);
            }}
          >
            <label htmlFor="voice-text" className="mb-1.5 block text-sm font-medium text-muted-foreground">
              {phase === "review" ? tr("voice_heard") : tr("voice_or_type")}
            </label>
            <div className="flex gap-2">
              <input
                id="voice-text"
                value={heard}
                onChange={(e) => {
                  setHeard(e.target.value);
                  if (phase === "review") understand(e.target.value);
                }}
                placeholder={tr("voice_example")}
                dir="auto"
                className={cn(inputClass, "min-w-0 flex-1")}
              />
              {phase !== "review" && (
                <Button type="submit" className="h-12 shrink-0" disabled={!heard.trim()}>
                  {tr("voice_go")}
                </Button>
              )}
            </div>
            {phase === "review" && others.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">{tr("voice_or_said")}</span>
                {others.map((o) => (
                  <button
                    key={o}
                    type="button"
                    dir="auto"
                    onClick={() => {
                      setOthers([heard, ...others.filter((x) => x !== o)].filter(Boolean).slice(0, 3));
                      setHeard(o);
                      understand(o);
                    }}
                    className="max-w-full truncate rounded-full border border-border bg-card px-2.5 py-1 text-sm hover:bg-muted"
                  >
                    {o}
                  </button>
                ))}
              </div>
            )}
          </form>
        )}

        {phase === "review" && (
          <div className="space-y-4">
            {queue.length > 1 && (
              <p className="rounded-lg bg-muted px-3 py-2 text-sm" dir="auto">
                {current}
              </p>
            )}
            <div>
              <p className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("voice_who")}</p>
              <div className="space-y-2">
                {matches.map(({ person }) => {
                  const key = `${person.side}:${person.id}`;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPick(key)}
                      aria-pressed={pick === key}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-start",
                        pick === key ? "border-primary bg-accent/60 ring-1 ring-primary" : "border-border bg-card hover:bg-muted/50",
                      )}
                    >
                      <Avatar name={person.name} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5 font-medium">
                          <span className="truncate">{person.name}</span>
                          {person.side === "s" && (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                              <Truck className="h-3 w-3" /> {tr("supplier")}
                            </span>
                          )}
                        </span>
                        <span className="block text-sm text-muted-foreground">{person.side === "c" ? balanceText(person.balance, tr) : formatCurrency(Math.abs(person.balance))}</span>
                      </span>
                    </button>
                  );
                })}
                {parsed.name && !(matches[0]?.score >= 1) && (
                  <button
                    type="button"
                    onClick={() => setPick("new")}
                    aria-pressed={pick === "new"}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-start",
                      pick === "new" ? "border-primary bg-accent/60 ring-1 ring-primary" : "border-dashed border-border hover:bg-muted/50",
                    )}
                  >
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-muted">
                      <UserPlus className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{tr("voice_new_customer", { name: titleCase(parsed.name) })}</span>
                  </button>
                )}
                {!parsed.name && !matches.length && <p className="text-sm text-destructive">{tr("voice_no_name")}</p>}
              </div>
            </div>
            <MoneyInput id="voice-amount" label={tr("amount")} value={amount} onChange={setAmount} strong />
            <Segmented
              value={kind}
              onChange={setKind}
              options={
                isSupplier
                  ? [
                      { value: "payment", label: tr("took_goods") },
                      { value: "credit", label: tr("paid_supplier") },
                    ]
                  : [
                      { value: "credit", label: tr("gave_udhar") },
                      { value: "payment", label: tr("got_payment") },
                    ]
              }
            />
            <div>
              <label htmlFor="voice-note" className="mb-1.5 block text-sm font-medium text-muted-foreground">
                {tr("voice_note")}
              </label>
              <input id="voice-note" value={note} onChange={(e) => setNote(e.target.value)} dir="auto" className={inputClass} placeholder={tr("voice_note_hint")} />
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
