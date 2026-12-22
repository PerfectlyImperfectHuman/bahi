import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Clock, Delete, KeyRound, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { useTr } from "@/lib/tr";
import { cn } from "@/lib/utils";
import { useSettings } from "@/hooks/useData";
import { initSettings, requestLockReset, cancelLockReset, lockResetRemainingMs, removeAppLock, setActor, staffByPin, OWNER } from "@/lib/db";
import { isValidSignInPin, loadCloud } from "@/lib/cloud";
import { Button } from "@/ui/Button";
import { inputClass } from "@/ui/Field";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

/** The four PIN circles. `error` turns them red for a moment after a wrong PIN. */
export function PinDots({ filled, max = 4, error }: { filled: number; max?: number; error?: boolean }) {
  return (
    <div className="flex justify-center gap-4" aria-hidden>
      {Array.from({ length: max }, (_, i) => (
        <span
          key={i}
          className={cn(
            "h-4 w-4 rounded-full border-2 transition-colors duration-150",
            error ? "border-destructive bg-destructive" : i < filled ? "border-primary bg-primary" : "border-muted-foreground/40",
          )}
        />
      ))}
    </div>
  );
}

/**
 * Phone-style number pad. Digits stay in 1-2-3 order in Urdu too, as on every
 * phone keypad. A hardware keyboard works as well (digits and Backspace).
 */
export function PinNumpad({ disabled, onDigit, onBackspace }: { disabled?: boolean; onDigit: (digit: string) => void; onBackspace: () => void }) {
  const tr = useTr();
  useEffect(() => {
    if (disabled) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (/^\d$/.test(e.key)) onDigit(e.key);
      else if (e.key === "Backspace") onBackspace();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [disabled, onDigit, onBackspace]);

  const key =
    "flex h-16 items-center justify-center rounded-2xl text-2xl font-medium transition-colors select-none disabled:opacity-40 " +
    "bg-card border border-border text-foreground hover:bg-muted active:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50";
  return (
    <div dir="ltr" className="mx-auto grid w-full max-w-[18rem] grid-cols-3 gap-3">
      {KEYS.map((d) => (
        <button key={d} type="button" disabled={disabled} onClick={() => onDigit(d)} className={cn(key, "num")}>
          {d}
        </button>
      ))}
      <span aria-hidden />
      <button type="button" disabled={disabled} onClick={() => onDigit("0")} className={cn(key, "num")}>
        0
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={onBackspace}
        aria-label={tr("backspace")}
        className="flex h-16 items-center justify-center rounded-2xl text-muted-foreground transition-colors hover:bg-muted active:bg-secondary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <Delete className="h-6 w-6" />
      </button>
    </div>
  );
}

// Brute-force protection: after 5 wrong PINs, wait 30 s, doubling per extra
// miss (max 15 min). Stored so a reload does not reset the counter.
const ATTEMPTS_KEY = "bahi_pin_attempts";
const FREE_ATTEMPTS = 5;
function readAttempts(): { fails: number; lockedUntil: number } {
  try {
    const v = JSON.parse(localStorage.getItem(ATTEMPTS_KEY) || "{}");
    return { fails: Number(v.fails) || 0, lockedUntil: Number(v.lockedUntil) || 0 };
  } catch {
    return { fails: 0, lockedUntil: 0 };
  }
}
function writeAttempts(a: { fails: number; lockedUntil: number }) {
  try {
    if (a.fails === 0) localStorage.removeItem(ATTEMPTS_KEY);
    else localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(a));
  } catch {
    /* ignore */
  }
}
const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;

/**
 * The lock screen. Shows whose shop it is, takes the PIN, and if it is
 * forgotten offers two ways back in — none of which deletes any records.
 */
export default function PinLock({ expectedPin, onSuccess, staffMode }: { expectedPin: string; onSuccess: () => void; staffMode?: boolean }) {
  const tr = useTr();
  const settings = useSettings();
  const [pin, setPin] = useState("");
  const [wrong, setWrong] = useState(false);
  const [fails, setFails] = useState(() => readAttempts().fails);
  const [lockedUntil, setLockedUntil] = useState(() => readAttempts().lockedUntil);
  const [now, setNow] = useState(() => Date.now());
  const waitSecs = Math.max(0, Math.ceil((lockedUntil - now) / 1000));

  useEffect(() => {
    if (lockedUntil <= Date.now()) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [lockedUntil]);

  // ── Forgot PIN ────────────────────────────────────────────────────────────
  const [forgot, setForgot] = useState(false);
  const [accountPhone, setAccountPhone] = useState<string | null>(null);
  const [resetRemaining, setResetRemaining] = useState<number | null>(null);
  const [accountPin, setAccountPin] = useState("");
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let alive = true;
    // Firebase is loaded only now, when the shopkeeper has forgotten the PIN.
    void loadCloud().then(async (m) => {
      await m.waitForAuthReady();
      if (alive) setAccountPhone(m.currentAccountPhone());
    });
    void initSettings().then((s) => alive && setResetRemaining(lockResetRemainingMs(s)));
    return () => {
      alive = false;
    };
  }, []);

  // Keep the waiting-period countdown fresh while the screen is open.
  useEffect(() => {
    if (resetRemaining === null || resetRemaining === 0) return;
    const id = window.setInterval(() => {
      void initSettings().then((s) => setResetRemaining(lockResetRemainingMs(s)));
    }, 30_000);
    return () => window.clearInterval(id);
  }, [resetRemaining]);

  const unlockAfterRemoval = async () => {
    await removeAppLock();
    writeAttempts({ fails: 0, lockedUntil: 0 });
    toast.success(tr("lock_removed"), { duration: 8000 });
    onSuccess();
  };

  const handleAccountUnlock = async () => {
    if (checking || !isValidSignInPin(accountPin)) return;
    setChecking(true);
    try {
      if (await (await loadCloud()).verifyAccountPin(accountPin)) {
        await unlockAfterRemoval();
      } else {
        toast.error(tr("lock_acc_wrong"));
        setAccountPin("");
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? "";
      toast.error(
        tr(code === "auth/network-request-failed" ? "lock_net" : code === "auth/too-many-requests" ? "lock_too_many" : "lock_check_fail"),
      );
    } finally {
      setChecking(false);
    }
  };

  const handleRequestReset = async () => {
    const s = await requestLockReset();
    setResetRemaining(lockResetRemainingMs(s));
    toast.success(tr("lock_requested"));
  };

  const tryComplete = useCallback(
    async (next: string) => {
      // Staff mode: a staff PIN opens the app as that person, with their limits.
      const staff = next !== expectedPin && staffMode ? await staffByPin(next).catch(() => null) : null;
      if (staff) {
        writeAttempts({ fails: 0, lockedUntil: 0 });
        setActor(staff);
        toast.success(tr("staff_hello", { name: staff.name }));
        onSuccess();
        return;
      }
      if (next === expectedPin) {
        setActor(OWNER);
        writeAttempts({ fails: 0, lockedUntil: 0 });
        void cancelLockReset().then((wasPending) => {
          if (wasPending) toast.warning(tr("lock_reset_cancelled"), { duration: 10_000 });
        });
        onSuccess();
        return;
      }
      const n = readAttempts().fails + 1;
      const until = n >= FREE_ATTEMPTS ? Date.now() + Math.min(15 * 60_000, 30_000 * 2 ** (n - FREE_ATTEMPTS)) : 0;
      writeAttempts({ fails: n, lockedUntil: until });
      setFails(n);
      setLockedUntil(until);
      setNow(Date.now());
      setWrong(true);
      navigator.vibrate?.(120);
      window.setTimeout(() => {
        setWrong(false);
        setPin("");
      }, 450);
    },
    [expectedPin, onSuccess, tr, staffMode],
  );

  const onDigit = useCallback(
    (d: string) => {
      if (waitSecs > 0 || wrong || pin.length >= 4) return;
      const next = pin + d;
      setPin(next);
      // A short pause so the fourth dot is seen filling before the check.
      if (next.length === 4) window.setTimeout(() => void tryComplete(next), 80);
    },
    [pin, waitSecs, wrong, tryComplete],
  );
  const onBackspace = useCallback(() => !wrong && setPin((s) => s.slice(0, -1)), [wrong]);

  const left = FREE_ATTEMPTS - fails;
  const status =
    waitSecs > 0
      ? { text: tr("lock_wait", { time: clock(waitSecs) }), bad: true }
      : fails > 0
        ? { text: left > 0 ? tr("lock_tries_left", { n: left }) : tr("lock_wrong"), bad: true }
        : { text: tr("lock_enter"), bad: false };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-background px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))]">
      {!forgot ? (
        <div className="m-auto flex w-full max-w-sm flex-col items-center">
          <img src="/favicon.svg" alt="" className="h-14 w-14 rounded-2xl" />
          <h1 className="mt-4 text-center text-xl font-bold">{settings?.shopName || tr("app_name")}</h1>
          <p className={cn("mt-1 min-h-10 text-center text-sm", status.bad ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
            {status.text}
          </p>

          <div className={cn("mt-6", wrong && "animate-shake motion-reduce:animate-none")}>
            <PinDots filled={pin.length} error={wrong} />
          </div>

          <div className="mt-10 w-full">
            <PinNumpad disabled={waitSecs > 0} onDigit={onDigit} onBackspace={onBackspace} />
          </div>

          <button
            type="button"
            onClick={() => setForgot(true)}
            className="mt-6 h-11 rounded-xl px-4 text-sm font-medium text-primary hover:bg-accent"
          >
            {tr("lock_forgot")}
          </button>
        </div>
      ) : (
        <div className="mx-auto w-full max-w-sm">
          <button
            type="button"
            onClick={() => setForgot(false)}
            className="-ms-2 inline-flex h-11 items-center gap-2 rounded-xl px-2 text-sm font-medium hover:bg-muted"
          >
            <ArrowLeft className="h-5 w-5 rtl:rotate-180" />
            {tr("lock_back")}
          </button>

          <h1 className="mt-4 text-xl font-bold">{tr("lock_forgot")}</h1>
          <p className="mt-2 flex items-start gap-2 text-sm text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
            {tr("lock_safe")}
          </p>

          <div className="mt-6 space-y-4">
            {accountPhone && (
              <section className="rounded-2xl border border-border bg-card p-4">
                <h2 className="flex items-center gap-2 font-semibold">
                  <KeyRound className="h-5 w-5 text-primary" aria-hidden />
                  {tr("lock_acc_title")}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {tr("lock_acc_body")} <bdi className="num font-medium text-foreground">{accountPhone}</bdi>
                </p>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={6}
                  value={accountPin}
                  onChange={(e) => setAccountPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  onKeyDown={(e) => e.key === "Enter" && void handleAccountUnlock()}
                  placeholder="••••••"
                  aria-label={tr("lock_acc_title")}
                  dir="ltr"
                  className={cn(inputClass, "mt-3 text-center font-mono text-lg tracking-[0.4em]")}
                />
                <Button
                  className="mt-3"
                  block
                  loading={checking}
                  disabled={!isValidSignInPin(accountPin)}
                  onClick={() => void handleAccountUnlock()}
                >
                  {tr("lock_open")}
                </Button>
              </section>
            )}

            <section className="rounded-2xl border border-border bg-card p-4">
              <h2 className="flex items-center gap-2 font-semibold">
                <Clock className="h-5 w-5 text-primary" aria-hidden />
                {tr("lock_wait_title")}
              </h2>
              {resetRemaining === null ? (
                <>
                  <p className="mt-1 text-sm text-muted-foreground">{tr("lock_wait_body")}</p>
                  <Button className="mt-3" variant="secondary" block onClick={() => void handleRequestReset()}>
                    {tr("lock_request")}
                  </Button>
                </>
              ) : resetRemaining > 0 ? (
                <p className="mt-1 text-sm text-muted-foreground">{tr("lock_pending", { n: Math.ceil(resetRemaining / 3_600_000) })}</p>
              ) : (
                <Button className="mt-3" block onClick={() => void unlockAfterRemoval()}>
                  {tr("lock_remove")}
                </Button>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
