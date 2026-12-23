/**
 * Account.tsx — connecting the shop to a cloud account. "Continue with Google"
 * comes first (nothing to remember); phone number + account PIN with its
 * one-time recovery code is the fallback for shops without a Google account.
 * Also: PIN reset with the code, adding Google to a phone account, and the
 * account safety panel shown once signed in. All logic lives in authService; this file
 * only walks the person through it in their language.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Copy, Download, Eye, EyeOff, KeyRound, Phone, RefreshCw, RotateCcw, ShieldAlert, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import type { User } from "firebase/auth";
import {
  accountLabel,
  accountPinLength,
  changeAccountPin,
  currentAccountPhone,
  formatPakistaniPhone,
  getCurrentUser,
  googleEmailOf,
  linkGoogle,
  addPhoneSignIn,
  setPhonePinWithGoogle,
  signInWithGoogle,
  getRecoveryVersion,
  hasLocalAccount,
  isValidNewPin,
  isValidSignInPin,
  NEW_PIN_LENGTH,
  RC_VERSION,
  regenerateRecoveryCode,
  registerWithPhonePin,
  resetPinWithRecoveryCode,
  signInWithPhonePin,
  signOutAccount,
} from "@/lib/authService";
import { getLegacyBackupInfo } from "@/lib/cloudBackup";
import { deleteAccount } from "@/lib/accountDelete";
import { exportData, markExported } from "@/lib/db";
import { saveTextFile, isKept } from "@/lib/fileShare";
import { todayLocal } from "@/lib/utils";
import { startSync } from "@/lib/syncService";
import { AccountMismatchError } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useBusy } from "@/hooks/useBusy";
import { cn } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { inputClass } from "@/ui/Field";
import { GoogleButton, GoogleMark } from "@/ui/GoogleButton";

type Tr = ReturnType<typeof useTr>;
type LegacyInfo = { backedUpAt: string; shopName: string } | null;
type Step = "start" | "phone" | "choose" | "signin" | "signup" | "code" | "reset" | "done";

const errCode = (err: unknown) => (err as { code?: string })?.code ?? "";

/** A readable message for an auth error, in the person's language. */
export function authErrorText(err: unknown, tr: Tr): string {
  return authError(err, tr);
}
function authError(err: unknown, tr: Tr): string {
  const code = errCode(err);
  if (code === "auth/invalid-credential" || code === "auth/wrong-password") return tr("pin_wrong");
  if (code === "auth/too-many-requests") return tr("acc_err_many");
  if (code === "auth/network-request-failed") return tr("acc_err_net");
  if (code === "auth/email-already-in-use") return tr("acc_err_taken");
  if (code === "bahi/no-account" || code === "bahi/no-recovery") return tr("acc_err_noacc");
  if (code === "bahi/wrong-rc") return tr("acc_err_code");
  if (code === "bahi/wrong-pin") return tr("sec_wrong_current");
  if (code === "bahi/bad-pin") return tr("acc_pin_len", { n: NEW_PIN_LENGTH });
  if (code === "auth/credential-already-in-use" || code === "auth/account-exists-with-different-credential") return tr("google_err_taken");
  if (code === "auth/popup-blocked") return tr("google_err_popup");
  if (code === "auth/user-mismatch") return tr("google_err_wrong");
  if (code === "bahi/no-google-account") return tr("google_err_none");
  if (code === "bahi/google-failed" || code === "auth/internal-error") return tr("google_err_failed");
  if (code === "auth/unauthorized-domain" || code === "auth/operation-not-allowed" || code === "bahi/google-not-set-up") return tr("google_err_setup");
  return tr("acc_err_generic", { code: code || "?" });
}

/** The person closed the Google window: not an error worth a message. */
export const googleCancelled = (err: unknown) => ["auth/popup-closed-by-user", "auth/cancelled-popup-request", "auth/user-cancelled"].includes(errCode(err));

/** A PIN box: digits only, hidden by default, with a show/hide eye. */
function PinField({
  label,
  value,
  onChange,
  onEnter,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  autoFocus?: boolean;
}) {
  const tr = useTr();
  const [show, setShow] = useState(false);
  return (
    <label className="block space-y-1.5">
      <span className="block text-sm font-medium">{label}</span>
      <span className="relative block">
        <input
          type={show ? "text" : "password"}
          inputMode="numeric"
          autoComplete="off"
          autoFocus={autoFocus}
          maxLength={6}
          dir="ltr"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
          onKeyDown={(e) => e.key === "Enter" && onEnter?.()}
          className={cn(inputClass, "num pe-12 text-center text-xl tracking-[0.5em]")}
        />
        <button
          type="button"
          aria-label={tr(show ? "hide_pin" : "show_pin")}
          onClick={() => setShow((v) => !v)}
          className="absolute inset-y-0 end-0 grid w-12 place-items-center text-muted-foreground"
        >
          {show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
        </button>
      </span>
    </label>
  );
}

/** The recovery code, big and copyable, with the "I saved it" tick. */
function CodeCard({ code, saved, onSaved, extra }: { code: string; saved: boolean; onSaved: (v: boolean) => void; extra?: string }) {
  const tr = useTr();
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard
      .writeText(code)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => toast.error(tr("copy_failed")));
  return (
    <div className="space-y-3">
      <div className="rounded-2xl border-2 border-dashed border-primary/40 bg-primary/5 p-4 text-center">
        <p className="text-sm text-muted-foreground">{tr("acc_code_label")}</p>
        <p dir="ltr" className="num mt-1 select-all break-all text-xl font-bold tracking-wider text-primary">
          {code}
        </p>
        <Button size="sm" variant="ghost" className="mt-2" icon={copied ? <CheckCircle2 className="h-4 w-4" /> : <Copy className="h-4 w-4" />} onClick={copy}>
          {tr(copied ? "copied" : "copy")}
        </Button>
      </div>
      <p className="flex gap-2 rounded-2xl bg-warning/10 p-3 text-sm">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        <span>
          {tr("acc_code_body")} {tr("acc_code_tips")} {extra}
        </span>
      </p>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
        <input type="checkbox" checked={saved} onChange={(e) => onSaved(e.target.checked)} className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" />
        {tr("acc_code_saved")}
      </label>
    </div>
  );
}

// ── Connect sheet ────────────────────────────────────────────────────────────

export function AccountSheet({
  open,
  onClose,
  onSuccess,
  initialStep = "start",
  existing = false,
  intro,
  onLater,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: (user: User, legacy: LegacyInfo) => void;
  /** "phone" opens straight at the phone number (when Google is offered next to it already). */
  initialStep?: "start" | "phone";
  /** Getting a khata back: the account already exists, so skip "new or existing?". */
  existing?: boolean;
  /** A different first screen (title + text), e.g. "Your khata is only on this phone". */
  intro?: { title: string; body: React.ReactNode };
  /** Shows a "Not now" button on the first screen. */
  onLater?: () => void;
}) {
  const tr = useTr();
  const [step, setStep] = useState<Step>(initialStep);
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [code, setCode] = useState("");
  const [newCode, setNewCode] = useState("");
  const [saved, setSaved] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [busy, run] = useBusy();
  const phoneOk = phone.replace(/\D/g, "").length === 11;

  useEffect(() => {
    if (!open) return;
    setStep(initialStep);
    setPin("");
    setPin2("");
    setCode("");
  }, [open, initialStep]);

  const go = (s: Step) => {
    setPin("");
    setPin2("");
    setStep(s);
  };

  /** Link this phone to the account and start syncing. Never overwrites local data. */
  async function link(u: User): Promise<boolean> {
    try {
      await startSync(u);
      return true;
    } catch (err) {
      if (err instanceof AccountMismatchError) {
        await signOutAccount().catch(() => {});
        toast.error(tr("acc_err_mismatch"), {
          id: "account-mismatch",
          duration: 10_000,
        });
        go("start");
        return false;
      }
      // Offline and the like: sign-in worked, sync retries by itself.
      return true;
    }
  }

  async function finish(u: User) {
    if (!(await link(u))) return;
    setUser(u);
    const info = await getLegacyBackupInfo().catch(() => null);
    setStep("done");
    setTimeout(() => onSuccess(u, info), 900);
  }

  const google = () =>
    run(async () => {
      try {
        await finish(await signInWithGoogle());
      } catch (err) {
        if (!googleCancelled(err)) toast.error(authError(err, tr), { duration: 8000 });
      }
    });

  const next = () => {
    if (!phoneOk) return void toast.error(tr("acc_phone_bad"));
    go(existing || hasLocalAccount(phone) ? "signin" : "choose");
  };

  const signIn = () =>
    run(async () => {
      if (!isValidSignInPin(pin)) return void toast.error(tr("acc_enter_pin"));
      try {
        await finish(await signInWithPhonePin(phone, pin));
      } catch (err) {
        toast.error(authError(err, tr), { duration: 6000 });
        setPin("");
      }
    });

  const signUp = () =>
    run(async () => {
      if (!isValidNewPin(pin)) return void toast.error(tr("acc_pin_len", { n: NEW_PIN_LENGTH }));
      if (pin !== pin2) {
        setPin2("");
        return void toast.error(tr("pin_mismatch"));
      }
      try {
        const r = await registerWithPhonePin(phone, pin);
        if (!r.recoverySaved) toast.warning(tr("acc_code_pending"), { duration: 8000 });
        setUser(r.user);
        setNewCode(r.recoveryCode);
        setSaved(false);
        setStep("code");
      } catch (err) {
        toast.error(authError(err, tr), { duration: 6000 });
        if (errCode(err) === "auth/email-already-in-use") go("choose");
      }
    });

  const reset = () =>
    run(async () => {
      if (!code.trim()) return void toast.error(tr("acc_enter_code"));
      if (!isValidNewPin(pin)) return void toast.error(tr("acc_pin_len", { n: NEW_PIN_LENGTH }));
      if (pin !== pin2) {
        setPin2("");
        return void toast.error(tr("pin_mismatch"));
      }
      try {
        const r = await resetPinWithRecoveryCode(phone, code, pin);
        setUser(r.user);
        setNewCode(r.newRecoveryCode);
        setSaved(false);
        setStep("code");
      } catch (err) {
        toast.error(authError(err, tr), { duration: 6000 });
      }
    });

  const title: Record<Step, string> = {
    start: intro?.title ?? tr("acc_start_title"),
    phone: tr("acc_phone_title"),
    choose: tr("acc_choose_title"),
    signin: tr("acc_signin_title"),
    signup: tr("acc_new_title"),
    code: tr("acc_code_title"),
    reset: tr("acc_reset_title"),
    done: tr("acc_done_title"),
  };
  const shownPhone = <bdi dir="ltr">{phone}</bdi>;
  const subtitle: Partial<Record<Step, React.ReactNode>> = {
    start: intro?.body ?? tr("acc_start_body"),
    phone: tr("acc_phone_body"),
    choose: shownPhone,
    signin: shownPhone,
    signup: tr("acc_new_body", { n: NEW_PIN_LENGTH }),
    reset: tr("acc_reset_body"),
  };

  const footer =
    step === "phone" ? (
      <Button size="lg" block disabled={!phoneOk} onClick={next}>
        {tr("next")}
      </Button>
    ) : step === "signin" ? (
      <Button size="lg" block loading={busy} disabled={!isValidSignInPin(pin)} onClick={signIn}>
        {tr("acc_signin")}
      </Button>
    ) : step === "signup" ? (
      <Button size="lg" block loading={busy} disabled={!isValidNewPin(pin) || pin2.length !== NEW_PIN_LENGTH} onClick={signUp}>
        {tr("acc_create")}
      </Button>
    ) : step === "reset" ? (
      <Button size="lg" block loading={busy} disabled={!code.trim() || !isValidNewPin(pin) || pin2.length !== NEW_PIN_LENGTH} onClick={reset}>
        {tr("acc_reset")}
      </Button>
    ) : step === "code" ? (
      <Button size="lg" block loading={busy} disabled={!saved || !user} onClick={() => user && run(() => finish(user))}>
        {tr("continue")}
      </Button>
    ) : undefined;

  const textLink = "flex min-h-11 w-full items-center justify-center text-sm font-medium text-muted-foreground hover:text-foreground";

  return (
    <Sheet
      open={open}
      onClose={() => !busy && step !== "code" && onClose()}
      title={title[step]}
      subtitle={subtitle[step]}
      footer={footer}
      focusField={step !== "start" && step !== "choose" && step !== "code"}
    >
      {step === "start" && (
        <div className="space-y-3 pb-1">
          <GoogleButton label={tr("google_continue")} loading={busy} onClick={google} />
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <ShieldCheck className="h-4 w-4 shrink-0 text-success" />
            {tr("google_no_remember")}
          </p>
          <div className="flex items-center gap-3 pt-2 text-xs text-muted-foreground" aria-hidden>
            <span className="h-px flex-1 bg-border" />
            {tr("acc_or")}
            <span className="h-px flex-1 bg-border" />
          </div>
          <button type="button" disabled={busy} className={textLink} onClick={() => go("phone")}>
            <Phone className="me-2 h-4 w-4" />
            {tr("acc_use_phone")}
          </button>
          {onLater && (
            <Button variant="ghost" size="lg" block disabled={busy} onClick={onLater}>
              {tr("fr_not_now")}
            </Button>
          )}
        </div>
      )}

      {step === "phone" && (
        <div className="space-y-4">
          <div className="relative">
            <span dir="ltr" className="pointer-events-none absolute inset-y-0 start-0 flex items-center gap-2 ps-4 text-muted-foreground">
              <Phone className="h-4 w-4" />
            </span>
            <input
              type="tel"
              inputMode="numeric"
              dir="ltr"
              autoComplete="tel-national"
              aria-label={tr("phone")}
              placeholder="03XX-XXXXXXX"
              value={phone}
              onChange={(e) => setPhone(formatPakistaniPhone(e.target.value.replace(/\D/g, "")))}
              onKeyDown={(e) => e.key === "Enter" && phoneOk && next()}
              className={cn(inputClass, "num ps-11 text-lg tracking-wider")}
            />
          </div>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <ShieldCheck className="h-4 w-4 shrink-0 text-success" />
            {tr("acc_trust")}
          </p>
          <button type="button" className={textLink} onClick={() => go("start")}>
            <GoogleMark className="me-2 h-4 w-4" />
            {tr("acc_use_google")}
          </button>
        </div>
      )}

      {step === "choose" && (
        <div className="space-y-2">
          {(
            [
              ["signup", <UserPlus key="i" className="h-5 w-5" />, "acc_new", "acc_new_sub"],
              ["signin", <RotateCcw key="i" className="h-5 w-5" />, "acc_have", "acc_have_sub"],
            ] as const
          ).map(([to, icon, t, sub]) => (
            <button
              key={to}
              type="button"
              onClick={() => go(to)}
              className="flex w-full items-center gap-4 rounded-2xl border border-border bg-card p-4 text-start transition-colors hover:border-primary/50 hover:bg-primary/5"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">{icon}</span>
              <span>
                <span className="block font-semibold">{tr(t)}</span>
                <span className="block text-sm text-muted-foreground">{tr(sub)}</span>
              </span>
            </button>
          ))}
          <button type="button" className={textLink} onClick={() => go("phone")}>
            {tr("acc_change_number")}
          </button>
        </div>
      )}

      {step === "signin" && (
        <div className="space-y-2">
          <PinField label={tr("acc_pin_label")} value={pin} onChange={setPin} onEnter={signIn} autoFocus />
          <button type="button" className={cn(textLink, "text-primary hover:text-primary")} onClick={() => go("reset")}>
            <KeyRound className="me-2 h-4 w-4" />
            {tr("acc_forgot")}
          </button>
          <button type="button" className={textLink} onClick={() => go("phone")}>
            {tr("acc_change_number")}
          </button>
        </div>
      )}

      {step === "signup" && (
        <div className="space-y-4">
          <PinField label={tr("acc_new_pin", { n: NEW_PIN_LENGTH })} value={pin} onChange={setPin} autoFocus />
          <PinField label={tr("pin_confirm")} value={pin2} onChange={setPin2} onEnter={signUp} />
          <button type="button" className={textLink} onClick={() => go("choose")}>
            {tr("back")}
          </button>
        </div>
      )}

      {step === "reset" && (
        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="block text-sm font-medium">{tr("acc_code_label")}</span>
            <input
              type="text"
              dir="ltr"
              autoFocus
              autoCapitalize="characters"
              placeholder="BAHI-XXXX-XXXX-XXXX-XXXX"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              className={cn(inputClass, "num text-center tracking-widest")}
            />
          </label>
          <PinField label={tr("acc_new_pin", { n: NEW_PIN_LENGTH })} value={pin} onChange={setPin} />
          <PinField label={tr("pin_confirm")} value={pin2} onChange={setPin2} onEnter={reset} />
          <p className="text-center text-sm text-muted-foreground">{tr("acc_no_code")}</p>
          <button type="button" className={textLink} onClick={() => go(hasLocalAccount(phone) ? "signin" : "choose")}>
            {tr("back")}
          </button>
        </div>
      )}

      {step === "code" && <CodeCard code={newCode} saved={saved} onSaved={setSaved} />}

      {step === "done" && (
        <div className="flex flex-col items-center py-6 text-center">
          <span className="grid h-16 w-16 place-items-center rounded-2xl bg-success/10 text-success">
            <CheckCircle2 className="h-8 w-8" />
          </span>
          <p className="mt-3 max-w-full truncate font-semibold" dir="ltr">
            {user ? accountLabel(user) : phone}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">{tr("acc_done_body")}</p>
        </div>
      )}
    </Sheet>
  );
}

// ── Account safety (signed in) ───────────────────────────────────────────────

export function AccountSafety() {
  const tr = useTr();
  const phone = currentAccountPhone();
  // Read on every render: adding Google changes the same user object.
  const gmail = googleEmailOf(getCurrentUser());
  const [, bump] = useState(0);
  const [pinLen, setPinLen] = useState<number | null>(() => (phone ? accountPinLength(phone) : null));
  const [rcVersion, setRcVersion] = useState<number | null>(null);
  const [mode, setMode] = useState<null | "pin" | "code">(null);
  const [current, setCurrent] = useState("");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [newCode, setNewCode] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, run] = useBusy();

  useEffect(() => {
    let alive = true;
    getRecoveryVersion()
      .then((v) => alive && setRcVersion(v))
      .catch(() => {
        /* offline: the warning is simply not shown */
      });
    return () => {
      alive = false;
    };
  }, [newCode]);

  if (!phone && !gmail) return null;

  const addGoogle = () =>
    run(async () => {
      try {
        await linkGoogle();
        bump((n) => n + 1);
        toast.success(tr("google_linked_ok"), { duration: 8000 });
      } catch (err) {
        if (!googleCancelled(err)) toast.error(authError(err, tr), { duration: 8000 });
      }
    });

  const close = () => {
    setMode(null);
    setCurrent("");
    setPin("");
    setPin2("");
  };

  const submit = () =>
    run(async () => {
      if (!isValidSignInPin(current)) return void toast.error(tr("acc_enter_pin"));
      if (mode === "pin") {
        if (!isValidNewPin(pin)) return void toast.error(tr("acc_pin_len", { n: NEW_PIN_LENGTH }));
        if (pin !== pin2) return void toast.error(tr("pin_mismatch"));
      }
      try {
        const { newRecoveryCode } = mode === "pin" ? await changeAccountPin(current, pin) : await regenerateRecoveryCode(current);
        if (mode === "pin") setPinLen(pin.length);
        setSaved(false);
        setNewCode(newRecoveryCode);
        close();
      } catch (err) {
        toast.error(authError(err, tr), { duration: 8000 });
      }
    });

  const weakPin = pinLen !== null && pinLen < NEW_PIN_LENGTH;
  const oldCode = rcVersion !== null && rcVersion < RC_VERSION;

  return (
    <section className="space-y-3">
      <h2 className="px-1 text-sm font-semibold text-muted-foreground">{tr("sec_title")}</h2>
      {gmail ? (
        <div className="flex gap-3 rounded-2xl border border-success/30 bg-success/5 p-4">
          <GoogleMark className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="min-w-0">
            <p className="font-semibold">{tr("google_linked_title")}</p>
            <p className="truncate text-sm text-muted-foreground" dir="ltr">
              {gmail}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{tr("google_linked_body")}</p>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4">
          <p className="font-semibold">{tr("google_link_title")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{tr("google_link_body")}</p>
          <div className="mt-3">
            <GoogleButton label={tr("google_link")} loading={busy && !mode} onClick={addGoogle} />
          </div>
        </div>
      )}
      {phone && gmail && <h3 className="px-1 pt-1 text-xs font-semibold text-muted-foreground">{tr("acc_phone_also")}</h3>}
      {phone && !gmail && (weakPin || oldCode) && (
        <div className="flex gap-3 rounded-2xl border border-warning/40 bg-warning/10 p-4 text-sm">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          <div className="space-y-1">
            {weakPin && <p>{tr("sec_weak_pin", { n: NEW_PIN_LENGTH })}</p>}
            {oldCode && <p>{tr(rcVersion === 0 ? "sec_no_code" : "sec_old_code")}</p>}
          </div>
        </div>
      )}
      {phone && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Button variant="secondary" icon={<KeyRound className="h-4 w-4" />} onClick={() => setMode("pin")}>
            {tr("sec_change_pin")}
          </Button>
          <Button variant="secondary" icon={<RefreshCw className="h-4 w-4" />} onClick={() => setMode("code")}>
            {tr("sec_new_code")}
          </Button>
        </div>
      )}

      <Sheet
        open={!!mode}
        onClose={() => !busy && close()}
        title={tr(mode === "pin" ? "sec_change_pin" : "sec_new_code")}
        subtitle={tr("sec_note")}
        footer={
          <Button size="lg" block loading={busy} onClick={submit}>
            {tr("confirm")}
          </Button>
        }
      >
        <div className="space-y-4">
          <PinField label={tr("sec_current")} value={current} onChange={setCurrent} autoFocus />
          {mode === "pin" && (
            <>
              <PinField label={tr("acc_new_pin", { n: NEW_PIN_LENGTH })} value={pin} onChange={setPin} />
              <PinField label={tr("pin_confirm")} value={pin2} onChange={setPin2} onEnter={submit} />
            </>
          )}
        </div>
      </Sheet>

      <Sheet
        open={!!newCode}
        onClose={() => saved && setNewCode("")}
        title={tr("acc_code_title")}
        focusField={false}
        footer={
          <Button size="lg" block disabled={!saved} onClick={() => setNewCode("")}>
            {tr("done")}
          </Button>
        }
      >
        <CodeCard code={newCode} saved={saved} onSaved={setSaved} extra={tr("sec_old_dead")} />
      </Sheet>
    </section>
  );
}

// ── Another phone (two people, one shop) ─────────────────────────────────────

/**
 * How a second person gets the same khata on their own phone. With Google:
 * the same Google account, or (keeping the owner's Google private) a phone
 * number + PIN added to the same account. Each phone keeps its own lock.
 */
export function OtherPhones({ pro }: { pro?: boolean }) {
  const tr = useTr();
  const [, bump] = useState(0);
  const user = getCurrentUser();
  const gmail = googleEmailOf(user);
  const phone = currentAccountPhone();
  const [sheet, setSheet] = useState<null | "add" | "pin">(null);
  const [num, setNum] = useState("");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [busy, run] = useBusy();
  if (!user || (!gmail && !phone)) return null;

  const close = () => {
    setSheet(null);
    setPin("");
    setPin2("");
  };
  const numOk = num.replace(/\D/g, "").length === 11;
  const pinsOk = isValidNewPin(pin) && pin === pin2;

  const save = () =>
    run(async () => {
      if (!isValidNewPin(pin)) return void toast.error(tr("acc_pin_len", { n: NEW_PIN_LENGTH }));
      if (pin !== pin2) {
        setPin2("");
        return void toast.error(tr("pin_mismatch"));
      }
      try {
        if (sheet === "add") {
          if (!numOk) return void toast.error(tr("acc_phone_bad"));
          await addPhoneSignIn(num, pin);
          toast.success(tr("two_done"), { duration: 8000 });
        } else {
          await setPhonePinWithGoogle(pin);
          toast.success(tr("two_pin_changed"), { duration: 8000 });
        }
        close();
        bump((n) => n + 1);
      } catch (err) {
        if (googleCancelled(err)) return;
        const code = errCode(err);
        toast.error(code === "auth/email-already-in-use" || code === "auth/credential-already-in-use" ? tr("phone_err_taken") : authError(err, tr), { duration: 8000 });
      }
    });

  const shownPhone = phone ? formatPakistaniPhone(phone) : "";
  return (
    <section className="space-y-3">
      <h2 className="px-1 text-sm font-semibold text-muted-foreground">{tr("two_title")}</h2>
      <div className="space-y-3 rounded-2xl border border-border bg-card p-4 text-sm">
        <p className="text-muted-foreground">{tr("two_body")}</p>
        <ol className="list-decimal space-y-2 ps-5">
          {gmail && (
            <li>
              {tr("two_google", { email: "\u0000" })
                .split("\u0000")
                .map((part, i) => (
                  <span key={i}>
                    {i > 0 && (
                      <bdi dir="ltr" className="break-all font-medium">
                        {gmail}
                      </bdi>
                    )}
                    {part}
                  </span>
                ))}
            </li>
          )}
          {phone ? (
            <li>
              {tr("two_phone_steps", { phone: "\u0000" })
                .split("\u0000")
                .map((part, i) => (
                  <span key={i}>
                    {i > 0 && (
                      <bdi dir="ltr" className="num font-medium">
                        {shownPhone}
                      </bdi>
                    )}
                    {part}
                  </span>
                ))}
            </li>
          ) : (
            <li>
              {tr("two_not_my_google")}
              <Button className="mt-2" size="sm" variant="secondary" icon={<Phone className="h-4 w-4" />} onClick={() => setSheet("add")}>
                {tr("two_set_phone")}
              </Button>
            </li>
          )}
        </ol>
        {phone && gmail && (
          <button type="button" className="text-sm font-medium text-primary" onClick={() => setSheet("pin")}>
            {tr("two_new_pin")}
          </button>
        )}
        <p className="flex gap-2 border-t border-border pt-3 text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" />
          <span>
            {tr("two_lock")}
            {pro && <> {tr("two_staff")}</>}
          </span>
        </p>
      </div>

      <Sheet
        open={!!sheet}
        onClose={() => !busy && close()}
        title={tr(sheet === "add" ? "two_sheet_title" : "two_new_pin")}
        subtitle={sheet === "add" ? tr("two_sheet_body", { n: NEW_PIN_LENGTH }) : undefined}
        footer={
          <Button size="lg" block loading={busy} disabled={!pinsOk || (sheet === "add" && !numOk)} onClick={save}>
            {tr("confirm")}
          </Button>
        }
      >
        <div className="space-y-4">
          {sheet === "add" && (
            <input
              type="tel"
              inputMode="numeric"
              dir="ltr"
              autoComplete="off"
              aria-label={tr("phone")}
              placeholder="03XX-XXXXXXX"
              value={num}
              onChange={(e) => setNum(formatPakistaniPhone(e.target.value.replace(/\D/g, "")))}
              className={cn(inputClass, "num text-lg tracking-wider")}
            />
          )}
          <PinField label={tr("acc_new_pin", { n: NEW_PIN_LENGTH })} value={pin} onChange={setPin} autoFocus={sheet === "pin"} />
          <PinField label={tr("pin_confirm")} value={pin2} onChange={setPin2} onEnter={save} />
        </div>
      </Sheet>
    </section>
  );
}

// ── Delete the account (Google Play requires it) ─────────────────────────────

/**
 * Deletes everything Bahi keeps online for this shop and the sign-in itself.
 * The khata on this phone stays unless the person ticks "erase this phone too".
 */
export function DeleteAccount() {
  const tr = useTr();
  const user = getCurrentUser();
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [erase, setErase] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, run] = useBusy();
  if (!user) return null;
  const google = !!googleEmailOf(user);
  const phone = currentAccountPhone();
  const needPin = !google && !!phone;

  const close = () => {
    if (busy) return;
    setOpen(false);
    setPin("");
    setErase(false);
  };
  const backup = () =>
    run(async () => {
      const res = await saveTextFile(`bahi-backup-${todayLocal()}.json`, await exportData());
      if (isKept(res)) {
        await markExported();
        toast.success(tr("backup_saved"));
      }
    });
  const go = () =>
    run(async () => {
      if (needPin && !isValidSignInPin(pin)) return void toast.error(tr("acc_enter_pin"));
      setProgress(0);
      try {
        await deleteAccount({ pin: needPin ? pin : undefined, eraseThisPhone: erase, onProgress: setProgress });
        toast.success(tr("del_done"), { duration: 8000 });
        setOpen(false);
        setTimeout(() => window.location.replace("/"), 1500);
      } catch (err) {
        setProgress(null);
        if (googleCancelled(err)) return;
        const code = errCode(err);
        if (code === "bahi/wrong-pin") {
          setPin("");
          return void toast.error(tr("pin_wrong"));
        }
        toast.error(code === "auth/user-mismatch" ? tr("google_err_wrong") : `${authError(err, tr)} ${tr("del_try_again")}`, { duration: 10_000 });
      }
    });

  return (
    <section className="pt-4">
      <button type="button" onClick={() => setOpen(true)} className="flex min-h-11 items-center gap-2 px-1 text-sm font-medium text-destructive hover:underline">
        <Trash2 className="h-4 w-4" />
        {tr("del_open")}
      </button>
      <Sheet
        open={open}
        onClose={close}
        title={tr("del_title")}
        footer={
          <Button size="lg" block variant="gave" loading={busy && progress !== null} disabled={busy || (needPin && !isValidSignInPin(pin))} onClick={go}>
            {progress !== null ? tr("del_progress", { n: progress }) : tr("del_confirm")}
          </Button>
        }
      >
        <div className="space-y-4 text-sm">
          <ul className="list-disc space-y-1.5 ps-5">
            <li>{tr("del_what1")}</li>
            <li>{tr("del_what2")}</li>
            <li>{tr("del_what3")}</li>
          </ul>
          <Button variant="secondary" size="sm" icon={<Download className="h-4 w-4" />} disabled={busy} onClick={backup}>
            {tr("del_backup_first")}
          </Button>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border p-3">
            <input type="checkbox" checked={erase} onChange={(e) => setErase(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--destructive))]" />
            <span>
              <span className="block font-medium">{tr("del_erase_phone")}</span>
              <span className="block text-muted-foreground">{tr(erase ? "del_erase_yes" : "del_erase_no")}</span>
            </span>
          </label>
          {needPin ? (
            <PinField label={tr("acc_pin_label")} value={pin} onChange={setPin} onEnter={go} />
          ) : (
            <p className="text-muted-foreground">{tr("del_google_confirm")}</p>
          )}
        </div>
      </Sheet>
    </section>
  );
}
