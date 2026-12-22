/**
 * Pro: say a khata line — "Ali ko 500 udhar" — and save it after one look.
 * Nothing is saved without the shopkeeper's tap: the sheet shows who, how
 * much and which way, each changeable, then Save.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Mic, MicOff, Square, UserPlus } from "lucide-react";
import { addCustomer, addTransaction } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useBusy } from "@/hooks/useBusy";
import { useCustomersWithBalance } from "@/hooks/useData";
import { canListen, listen, type ListenError, type Listening } from "@/lib/voice/listen";
import { matchNames, parseVoice, type VoiceKind } from "@/lib/voice/parse";
import { cn, formatCurrency } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { MoneyInput } from "@/ui/MoneyInput";
import { inputClass } from "@/ui/Field";
import { Avatar } from "@/ui/Avatar";
import { balanceText } from "../shared";

type Phase = "idle" | "listening" | "review";

export function VoiceSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tr = useTr();
  const { lang } = useLanguage();
  const navigate = useNavigate();
  const customers = useCustomersWithBalance();
  const [busy, run] = useBusy();
  const [phase, setPhase] = useState<Phase>("idle");
  const [speechLang, setSpeechLang] = useState<"ur-PK" | "en-IN">("ur-PK");
  const [heard, setHeard] = useState("");
  const [error, setError] = useState<ListenError | null>(null);
  const [pick, setPick] = useState<string>(""); // customer id, or "new"
  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState<VoiceKind>("credit");
  const session = useRef<Listening | null>(null);
  const supported = canListen();

  const active = useMemo(() => (customers ?? []).filter((c) => c.isActive !== false), [customers]);
  const parsed = useMemo(() => parseVoice(heard), [heard]);
  const matches = useMemo(() => matchNames(parsed.name, active, 3), [parsed.name, active]);

  useEffect(() => {
    if (!open) {
      session.current?.stop();
      return;
    }
    setPhase("idle");
    setHeard("");
    setError(null);
    if (supported) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // When the words change, refill the answers (the shopkeeper can still change them).
  function understand(text: string) {
    const p = parseVoice(text);
    const m = matchNames(p.name, active, 3);
    setPick(m[0]?.person.id ?? (p.name ? "new" : ""));
    setAmount(p.amount ? String(p.amount) : "");
    setKind(p.kind ?? "credit");
    setPhase("review");
  }

  function start() {
    setError(null);
    setHeard("");
    setPhase("listening");
    const s = listen(speechLang, setHeard);
    session.current = s;
    s.done.then(
      (text) => {
        if (session.current !== s) return;
        if (!text.trim()) {
          setError("no_speech");
          setPhase("idle");
          return;
        }
        setHeard(text);
        understand(text);
      },
      (e: ListenError) => {
        if (session.current !== s) return;
        setError(e);
        setPhase("idle");
      },
    );
  }

  const chosen = pick && pick !== "new" ? active.find((c) => c.id === pick) : undefined;
  const value = Number(amount) || 0;
  const canSave = value > 0 && (!!chosen || (pick === "new" && parsed.name.trim().length > 0));

  async function save() {
    await run(async () => {
      let id = chosen?.id;
      let name = chosen?.name ?? "";
      if (!id) {
        name = parsed.name.replace(/\b\w/g, (c) => c.toUpperCase());
        const c = await addCustomer({ name, phone: "", address: "", notes: "", isActive: true, creditLimit: 0, cnic: "", email: "" });
        id = c.id;
      }
      await addTransaction({ type: kind, customerId: id, amount: value, description: "" });
      toast.success(tr(kind === "credit" ? "voice_saved_udhar" : "voice_saved_paid", { name, amount: formatCurrency(value) }), {
        action: { label: tr("open"), onClick: () => navigate(`/khata/c/${id}`) },
      });
      onClose();
    });
  }

  const errText: Record<ListenError, string> = {
    denied: tr("voice_err_denied"),
    no_speech: tr("voice_err_nothing"),
    unavailable: tr("voice_err_unavailable"),
    network: tr("voice_err_network"),
    other: tr("voice_err_other"),
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("voice_title")}
      focusField={false}
      footer={
        phase === "review" ? (
          <div className="flex gap-2">
            <Button variant="secondary" size="lg" icon={<Mic className="h-5 w-5" />} onClick={start} disabled={!supported} aria-label={tr("voice_again")}>
              <span className="hidden sm:inline">{tr("voice_again")}</span>
            </Button>
            <Button size="lg" block variant={kind === "credit" ? "gave" : "got"} loading={busy} disabled={!canSave} onClick={() => void save()}>
              {value > 0 ? tr(kind === "credit" ? "voice_save_udhar" : "voice_save_paid", { amount: formatCurrency(value) }) : tr("save")}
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
          </form>
        )}

        {phase === "review" && (
          <div className="space-y-4">
            <div>
              <p className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("voice_who")}</p>
              <div className="space-y-2">
                {matches.map(({ person }) => (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => setPick(person.id)}
                    aria-pressed={pick === person.id}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-start",
                      pick === person.id ? "border-primary bg-accent/60 ring-1 ring-primary" : "border-border bg-card hover:bg-muted/50",
                    )}
                  >
                    <Avatar name={person.name} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{person.name}</span>
                      <span className="block text-sm text-muted-foreground">{balanceText(person.balance, tr)}</span>
                    </span>
                  </button>
                ))}
                {parsed.name && (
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
                    <span className="min-w-0 flex-1 truncate font-medium">{tr("voice_new_customer", { name: parsed.name })}</span>
                  </button>
                )}
                {!parsed.name && !matches.length && <p className="text-sm text-destructive">{tr("voice_no_name")}</p>}
              </div>
            </div>
            <MoneyInput id="voice-amount" label={tr("amount")} value={amount} onChange={setAmount} strong />
            <Segmented
              value={kind}
              onChange={setKind}
              options={[
                { value: "credit", label: tr("gave_udhar") },
                { value: "payment", label: tr("got_payment") },
              ]}
            />
          </div>
        )}
      </div>
    </Sheet>
  );
}
