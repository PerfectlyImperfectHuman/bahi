import { useState, useCallback, useEffect } from "react";
import { Lock, Delete, KeyRound, Clock, RefreshCw } from "lucide-react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import {
  initSettings,
  requestLockReset,
  cancelLockReset,
  lockResetRemainingMs,
  removeAppLock,
} from "@/lib/db";
import {
  waitForAuthReady,
  currentAccountPhone,
  verifyAccountPin,
  isValidSignInPin,
} from "@/lib/authService";

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

export function PinDots({ filled, max = 4 }: { filled: number; max?: number }) {
  return (
    <div className="flex justify-center gap-3" aria-hidden>
      {Array.from({ length: max }, (_, i) => (
        <div
          key={i}
          className={cn(
            "h-3.5 w-3.5 rounded-full border-2 transition-colors",
            i < filled
              ? "border-primary bg-primary"
              : "border-muted-foreground/35 bg-transparent",
          )}
        />
      ))}
    </div>
  );
}

export function PinNumpad({
  disabled,
  onDigit,
  onBackspace,
}: {
  disabled?: boolean;
  onDigit: (digit: string) => void;
  onBackspace: () => void;
}) {
  return (
    <div className="grid max-w-[280px] grid-cols-3 gap-2 mx-auto">
      {DIGITS.map((d) => (
        <button
          key={d}
          type="button"
          disabled={disabled}
          onClick={() => onDigit(d)}
          className="flex h-14 items-center justify-center rounded-xl border border-border bg-card text-xl font-semibold text-card-foreground shadow-sm transition hover:bg-muted active:scale-95 disabled:opacity-50"
        >
          {d}
        </button>
      ))}
      <div className="h-14" />
      <button
        type="button"
        disabled={disabled}
        onClick={() => onDigit("0")}
        className="flex h-14 items-center justify-center rounded-xl border border-border bg-card text-xl font-semibold text-card-foreground shadow-sm transition hover:bg-muted active:scale-95 disabled:opacity-50"
      >
        0
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={onBackspace}
        className="flex h-14 items-center justify-center rounded-xl border border-border bg-muted/60 text-muted-foreground transition hover:bg-muted active:scale-95 disabled:opacity-50"
        aria-label="Backspace"
      >
        <Delete className="w-6 h-6" />
      </button>
    </div>
  );
}

interface PinLockProps {
  expectedPin: string;
  onSuccess: () => void;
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

export default function PinLock({ expectedPin, onSuccess }: PinLockProps) {
  const { t } = useLanguage();
  const [pin, setPin] = useState("");
  const [shake, setShake] = useState(false);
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
    void waitForAuthReady().then(() => alive && setAccountPhone(currentAccountPhone()));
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

  const unlockAfterRemoval = async (message: string) => {
    await removeAppLock();
    writeAttempts({ fails: 0, lockedUntil: 0 });
    toast.success(message, { duration: 8000 });
    onSuccess();
  };

  const handleAccountUnlock = async () => {
    if (checking || !isValidSignInPin(accountPin)) return;
    setChecking(true);
    try {
      if (await verifyAccountPin(accountPin)) {
        await unlockAfterRemoval("Lock hata diya gaya. Settings mein naya lock PIN set kar lein.");
      } else {
        toast.error("Account PIN galat hai");
        setAccountPin("");
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? "";
      toast.error(
        code === "auth/network-request-failed"
          ? "Internet chahiye — connection check karein"
          : code === "auth/too-many-requests"
            ? "Bohat zyada koshishen — thori dair baad try karein"
            : "Check nahi ho saka — dobara try karein",
      );
    } finally {
      setChecking(false);
    }
  };

  const handleRequestReset = async () => {
    const s = await requestLockReset();
    setResetRemaining(lockResetRemainingMs(s));
    toast.success("Request darj ho gayi. 48 ghante baad yahan se lock hata sakenge.");
  };

  const tryComplete = useCallback(
    (next: string) => {
      if (next.length < 4) return;
      if (next === expectedPin) {
        writeAttempts({ fails: 0, lockedUntil: 0 });
        void cancelLockReset().then((wasPending) => {
          if (wasPending)
            toast.warning("Kisi ne is phone par lock reset ki request ki thi — woh cancel kar di gayi.", {
              duration: 10_000,
            });
        });
        onSuccess();
        return;
      }
      const prev = readAttempts();
      const fails = prev.fails + 1;
      const until =
        fails >= FREE_ATTEMPTS
          ? Date.now() + Math.min(15 * 60_000, 30_000 * 2 ** (fails - FREE_ATTEMPTS))
          : 0;
      writeAttempts({ fails, lockedUntil: until });
      setLockedUntil(until);
      setNow(Date.now());
      toast.error(t("pin_wrong"));
      setPin("");
      setShake(true);
      window.setTimeout(() => setShake(false), 450);
    },
    [expectedPin, onSuccess, t],
  );

  const onDigit = (d: string) => {
    if (waitSecs > 0 || pin.length >= 4) return;
    const next = pin + d;
    setPin(next);
    if (next.length === 4) tryComplete(next);
  };

  const onBackspace = () => setPin((s) => s.slice(0, -1));

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background px-6 py-12">
      <motion.div
        animate={shake ? { x: [0, -10, 10, -8, 8, -4, 4, 0] } : {}}
        transition={{ duration: 0.45 }}
        className="w-full max-w-sm flex flex-col items-center gap-8"
      >
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/15 border border-primary/20">
            <Lock className="w-8 h-8 text-primary" />
          </div>
          <h1 className="font-display text-xl font-bold text-foreground">
            {t("pin_lock_title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {waitSecs > 0
              ? `Bohat zyada ghalat koshishen — ${waitSecs}s baad dobara try karein`
              : t("pin_enter")}
          </p>
        </div>

        {!forgot ? (
          <>
            <PinDots filled={pin.length} />
            <PinNumpad onDigit={onDigit} onBackspace={onBackspace} />
            <button
              type="button"
              onClick={() => setForgot(true)}
              className="text-xs text-muted-foreground hover:text-primary transition"
            >
              PIN bhool gaye?
            </button>
          </>
        ) : (
          <div className="w-full space-y-4">
            <p className="text-xs text-center text-muted-foreground">
              Fikr na karein — aapka data delete nahi hoga.
            </p>

            {accountPhone && (
              <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-card-foreground">
                  <KeyRound className="w-4 h-4 text-primary" /> Cloud account PIN se kholein
                </div>
                <p className="text-xs text-muted-foreground">
                  {accountPhone} ka account PIN darj karein (internet chahiye).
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
                  className="w-full px-4 py-3 rounded-xl border border-input bg-background text-foreground text-lg font-mono tracking-[0.4em] text-center focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
                <button
                  type="button"
                  disabled={checking || !isValidSignInPin(accountPin)}
                  onClick={() => void handleAccountUnlock()}
                  className="w-full flex items-center justify-center gap-2 py-3 bg-primary text-primary-foreground rounded-xl font-semibold text-sm disabled:opacity-50"
                >
                  {checking ? <RefreshCw className="w-4 h-4 animate-spin" /> : "Kholein"}
                </button>
              </div>
            )}

            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-card-foreground">
                <Clock className="w-4 h-4 text-primary" /> 48 ghante baad lock hatayein
              </div>
              {resetRemaining === null ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    Request ke 48 ghante baad yahan &quot;Lock hatayein&quot; ka button aa jayega. Agar is
                    dauran sahi PIN daala gaya toh request khud cancel ho jayegi.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleRequestReset()}
                    className="w-full py-3 rounded-xl border border-border text-sm font-semibold hover:bg-muted"
                  >
                    Request karein
                  </button>
                </>
              ) : resetRemaining > 0 ? (
                <p className="text-xs text-muted-foreground">
                  Request darj hai. Lock {Math.ceil(resetRemaining / 3_600_000)} ghante baad hataya ja
                  sakega.
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    void unlockAfterRemoval("Lock hata diya gaya. Settings mein naya lock PIN set kar lein.")
                  }
                  className="w-full py-3 rounded-xl bg-primary text-primary-foreground text-sm font-semibold"
                >
                  Lock hatayein
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setForgot(false)}
              className="w-full text-xs text-muted-foreground hover:text-foreground transition"
            >
              ← PIN darj karein
            </button>
          </div>
        )}
      </motion.div>
    </div>
  );
}
