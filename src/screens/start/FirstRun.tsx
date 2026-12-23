import { lazy, Suspense, useEffect, useState } from "react";
import { ArrowLeft, Check, ChevronDown, CloudUpload, FileUp, Fingerprint, Phone, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import type { User } from "firebase/auth";
import { useMode } from "@/contexts/ModeContext";
import { useLanguage } from "@/contexts/LanguageContext";
import { MODE_INFO, normaliseMode, type AppMode } from "@/lib/modeConfig";
import { AccountMismatchError, initSettings, updateSettings } from "@/lib/db";
import { loadCloud } from "@/lib/cloud";
import { deviceUnlockAvailable, turnOnDeviceUnlock } from "@/lib/deviceUnlock";
import { useTr, type TrKey } from "@/lib/tr";
import { cn } from "@/lib/utils";
import { Segmented } from "@/ui/Segmented";
import { Field } from "@/ui/Field";
import { Button } from "@/ui/Button";
import { GoogleButton } from "@/ui/GoogleButton";
import { shareBaseUrl } from "@/data/share";

// The phone-number sign-in sheet loads Firebase: only when asked for.
const AccountSheet = lazy(() => import("@/screens/more/Account").then((m) => ({ default: m.AccountSheet })));

/** Shop types a shopkeeper recognises, each opening the level that suits it. */
const KINDS: { key: TrKey; level: AppMode }[] = [
  { key: "fr_kind_stall", level: "simple" },
  { key: "fr_kind_kiryana", level: "advanced" },
  { key: "fr_kind_bakery", level: "advanced" },
  { key: "fr_kind_cloth", level: "advanced" },
  { key: "fr_kind_pharmacy", level: "pro" },
  { key: "fr_kind_mobile", level: "pro" },
  { key: "fr_kind_wholesale", level: "pro" },
  { key: "fr_kind_other", level: "simple" },
];

type Step = "shop" | "safe" | "lock" | "restore";

const googleCancelled = (err: unknown) =>
  ["auth/popup-closed-by-user", "auth/cancelled-popup-request", "auth/user-cancelled"].includes((err as { code?: string })?.code ?? "");

/**
 * First open. Asks only what is needed, one short screen at a time, and every
 * step after the first can be skipped:
 *  1. the shop's name (and, with one tap, what it sells, which picks how much
 *     of the app to show);
 *  2. keep the khata safe online: Continue with Google (phone number + PIN
 *     for shops without Google);
 *  3. lock Bahi with the fingerprint / screen lock already on the phone (only
 *     offered when the phone has one).
 * "Get my khata back" signs in first and takes the shop's name and kind from
 * the account, so nothing is typed twice.
 */
export default function FirstRun({ onComplete }: { onComplete: () => void }) {
  const tr = useTr();
  const { lang, setLang } = useLanguage();
  const { setMode } = useMode();
  const [step, setStep] = useState<Step>("shop");
  const [level, setLevel] = useState<AppMode>("simple");
  const [showLevels, setShowLevels] = useState(false);
  const [shop, setShop] = useState("");
  const [kind, setKind] = useState<TrKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [phoneSheet, setPhoneSheet] = useState(false);
  const [canLock, setCanLock] = useState(false);
  const L = lang === "ur" ? 1 : 0;

  // A phone set to Urdu starts in Urdu.
  useEffect(() => {
    if (lang === "en" && (navigator.languages ?? [navigator.language]).some((l) => l?.toLowerCase().startsWith("ur"))) setLang("ur");
    void deviceUnlockAvailable().then(setCanLock);
    // first render only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = () => onComplete();
  const afterSafe = () => (canLock ? setStep("lock") : finish());

  /** Save the name and kind. The kind of shop decides how much of the app shows. */
  async function saveShop() {
    const name = shop.trim().slice(0, 80);
    if (name) await updateSettings({ shopName: name }).catch(() => undefined);
    await setMode(level);
  }

  async function next() {
    setBusy(true);
    try {
      await saveShop();
      // Signed in already (got the khata back): the shop is safe, go on.
      if (signedIn) afterSafe();
      else setStep("safe");
    } finally {
      setBusy(false);
    }
  }

  /** Start keeping this phone's khata in the signed-in account. */
  async function connect(u: User): Promise<boolean> {
    const m = await loadCloud();
    try {
      await m.startSync(u);
    } catch (err) {
      if (err instanceof AccountMismatchError) {
        await m.signOutAccount().catch(() => {});
        toast.error(tr("acc_err_mismatch"), { duration: 10_000 });
        return false;
      }
      // Offline and the like: signed in; sync retries by itself.
    }
    return true;
  }

  /** After signing in to get a khata back: take the shop's details from the account. */
  async function restored(u: User) {
    setSignedIn(true);
    const m = await loadCloud();
    await m.syncShopProfile(u.uid);
    const s = await initSettings();
    toast.success(tr("fr_signed_in"));
    if (s.shopType) {
      await setMode(normaliseMode(s.shopType));
      afterSafe();
    } else {
      // The account has no saved shop details yet (made by an older version).
      if (s.shopName && s.shopName !== "My Shop") setShop(s.shopName);
      setStep("shop");
    }
  }

  async function google(then: (u: User) => Promise<void>) {
    setBusy(true);
    try {
      const m = await loadCloud();
      const u = await m.signInWithGoogle();
      if (await connect(u)) await then(u);
    } catch (err) {
      if (!googleCancelled(err)) {
        const { authErrorText } = await import("@/screens/more/Account");
        toast.error(authErrorText(err, tr), { duration: 8000 });
      }
    } finally {
      setBusy(false);
    }
  }

  const savedOnline = async (u: User) => {
    setSignedIn(true);
    // This shop's name and kind go up for its other phones; or, if the
    // account already has a shop (its other phone), this phone takes that.
    const what = await (await loadCloud()).syncShopProfile(u.uid);
    if (what === "pull") {
      const s = await initSettings();
      if (s.shopType) await setMode(normaliseMode(s.shopType));
      toast.success(tr("fr_signed_in"));
    } else toast.success(tr("fr_cloud_done"));
    afterSafe();
  };

  async function lockNow() {
    setBusy(true);
    try {
      const s = await initSettings();
      const r = await turnOnDeviceUnlock({ title: tr("lock_device_row"), subtitle: tr("unlock_prompt_sub"), shop: s.shopName || "Bahi" });
      if (r === "ok") {
        toast.success(tr("lock_device_on"));
        finish();
      } else if (r === "unavailable") {
        toast.error(tr("lock_device_none"), { duration: 8000 });
        finish();
      } else if (r === "failed") toast.error(tr("lock_device_fail"));
    } finally {
      setBusy(false);
    }
  }

  /** A backup file: open the app at the Backup page to pick it. */
  async function fromFile() {
    setBusy(true);
    try {
      await saveShop();
      window.history.replaceState(null, "", "/more/backup");
      finish();
    } finally {
      setBusy(false);
    }
  }

  const back = (to: Step) => (
    <button type="button" onClick={() => setStep(to)} className="-ms-2 inline-flex h-11 items-center gap-2 self-start rounded-xl px-2 text-sm font-medium hover:bg-muted">
      <ArrowLeft className="h-5 w-5 rtl:rotate-180" />
      {tr("back")}
    </button>
  );
  const quiet = "flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground disabled:opacity-50";
  const bigIcon = (icon: React.ReactNode) => <span className="grid h-16 w-16 place-items-center rounded-2xl bg-primary/10 text-primary">{icon}</span>;

  return (
    <div className="min-h-[100dvh] bg-background">
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))]">
        {step === "shop" && (
          <>
            <div className="flex items-center gap-3">
              <img src="/favicon.svg" alt="" className="h-11 w-11 rounded-xl" />
              <div className="min-w-0 flex-1">
                <p className="text-xl font-bold leading-tight">{tr("app_name")}</p>
                <p className="truncate text-sm text-muted-foreground">{tr("app_tagline")}</p>
              </div>
            </div>
            <div className="mt-5">
              <Segmented
                value={lang}
                onChange={setLang}
                options={[
                  { value: "en", label: "English" },
                  { value: "ur", label: "اردو" },
                ]}
              />
            </div>

            <h1 className="mt-7 text-2xl font-bold leading-snug">{tr(signedIn ? "fr_name_again" : "fr_welcome")}</h1>
            <div className="mt-4">
              <Field
                label={tr("shop_name")}
                hint={tr("fr_shop_hint")}
                value={shop}
                onChange={(e) => setShop(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !busy && void next()}
                placeholder={tr("fr_shop_ph")}
                autoComplete="organization"
                maxLength={80}
              />
            </div>

            <section className="mt-6">
              <p className="mb-2 text-sm font-medium">
                {tr("fr_kind")} <span className="font-normal text-muted-foreground">· {tr("optional")}</span>
              </p>
              <div className="flex flex-wrap gap-2">
                {KINDS.map((k) => (
                  <button
                    key={k.key}
                    type="button"
                    aria-pressed={kind === k.key}
                    onClick={() => {
                      setKind(k.key);
                      setLevel(k.level);
                    }}
                    className={cn(
                      "h-10 rounded-full border px-4 text-sm font-medium transition-colors",
                      kind === k.key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted/60",
                    )}
                  >
                    {tr(k.key)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                aria-expanded={showLevels}
                onClick={() => setShowLevels((v) => !v)}
                className="mt-3 flex min-h-11 w-full items-center gap-2 rounded-xl px-1 text-start text-sm text-muted-foreground hover:text-foreground"
              >
                <span className="flex-1">
                  {tr("fr_mode_line", { mode: MODE_INFO[level].label[L] })} <span className="font-medium text-primary">{tr("change")}</span>
                </span>
                <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", showLevels && "rotate-180")} aria-hidden />
              </button>
              {showLevels && (
                <div role="radiogroup" aria-label={tr("fr_level")} className="mt-1 space-y-2">
                  {(Object.keys(MODE_INFO) as AppMode[]).map((m) => {
                    const info = MODE_INFO[m];
                    const on = level === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => setLevel(m)}
                        className={cn(
                          "flex w-full items-start gap-3 rounded-2xl border bg-card p-4 text-start transition-colors",
                          on ? "border-primary ring-2 ring-primary/25" : "border-border hover:bg-muted/50",
                        )}
                      >
                        <span
                          className={cn(
                            "mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border-2",
                            on ? "border-primary bg-primary text-primary-foreground" : "border-input",
                          )}
                          aria-hidden
                        >
                          {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold">{info.label[L]}</span>
                          <span className="block text-sm text-muted-foreground">{info.who[L]}</span>
                          {on && (
                            <span className="mt-2 block space-y-1">
                              {info.adds.map((a) => (
                                <span key={a[0]} className="flex items-start gap-2 text-sm">
                                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                                  {a[L]}
                                </span>
                              ))}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Kept in view on small phones: the one button that matters. */}
            <div className="sticky bottom-0 -mx-5 mt-auto bg-background/95 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-4 backdrop-blur supports-[backdrop-filter]:bg-background/80">
              <Button size="lg" block loading={busy} onClick={() => void next()}>
                {tr("next")}
              </Button>
              {!signedIn && (
                <button type="button" disabled={busy} onClick={() => setStep("restore")} className={cn(quiet, "mt-2 text-primary hover:text-primary")}>
                  <CloudUpload className="h-4 w-4 shrink-0 rotate-180" aria-hidden />
                  {tr("fr_back_title")}
                </button>
              )}
              <p className="mt-1 text-center text-xs text-muted-foreground">{tr("fr_footer")}</p>
            </div>
          </>
        )}

        {step === "safe" && (
          <>
            {back("shop")}
            <div className="mt-6 flex flex-col items-start">
              {bigIcon(<CloudUpload className="h-8 w-8" />)}
              <h1 className="mt-5 text-2xl font-bold leading-snug">{tr("acc_start_title")}</h1>
              <p className="mt-2 text-muted-foreground">{tr("acc_start_body")}</p>
            </div>
            <div className="mt-auto space-y-3 pt-10">
              <GoogleButton label={tr("google_continue")} loading={busy} onClick={() => void google(savedOnline)} />
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <ShieldCheck className="h-4 w-4 shrink-0 text-success" />
                {tr("google_no_remember")}
              </p>
              <button type="button" disabled={busy} className={quiet} onClick={() => setPhoneSheet(true)}>
                <Phone className="h-4 w-4" />
                {tr("acc_use_phone")}
              </button>
              <Button variant="ghost" size="lg" block disabled={busy} onClick={afterSafe}>
                {tr("later")}
              </Button>
              <a className="mx-auto flex min-h-11 w-fit items-center text-sm text-muted-foreground underline" href={`${shareBaseUrl()}/privacy`} target="_blank" rel="noreferrer">
                {tr("privacy_policy")}
              </a>
            </div>
          </>
        )}

        {step === "lock" && (
          <>
            <div className="mt-14 flex flex-col items-start">
              {bigIcon(<Fingerprint className="h-8 w-8" />)}
              <h1 className="mt-5 text-2xl font-bold leading-snug">{tr("fr_lock_title")}</h1>
              <p className="mt-2 text-muted-foreground">{tr("fr_lock_body")}</p>
            </div>
            <div className="mt-auto space-y-2 pt-10">
              <Button size="lg" block loading={busy} icon={<Fingerprint className="h-5 w-5" />} onClick={() => void lockNow()}>
                {tr("fr_lock_on")}
              </Button>
              <Button variant="ghost" size="lg" block disabled={busy} onClick={finish}>
                {tr("fr_not_now")}
              </Button>
            </div>
          </>
        )}

        {step === "restore" && (
          <>
            {back("shop")}
            <div className="mt-6 flex flex-col items-start">
              {bigIcon(<CloudUpload className="h-8 w-8 rotate-180" />)}
              <h1 className="mt-5 text-2xl font-bold leading-snug">{tr("fr_restore_title")}</h1>
              <p className="mt-2 text-muted-foreground">{tr("fr_restore_body")}</p>
            </div>
            <div className="mt-auto space-y-3 pt-10">
              <GoogleButton label={tr("google_continue")} loading={busy} onClick={() => void google(restored)} />
              <button type="button" disabled={busy} className={quiet} onClick={() => setPhoneSheet(true)}>
                <Phone className="h-4 w-4" />
                {tr("fr_restore_phone")}
              </button>
              <button type="button" disabled={busy} className={quiet} onClick={() => void fromFile()}>
                <FileUp className="h-4 w-4" />
                {tr("fr_back_file")}
              </button>
            </div>
          </>
        )}
      </div>

      {phoneSheet && (
        <Suspense fallback={null}>
          <AccountSheet
            open={phoneSheet}
            initialStep="phone"
            existing={step === "restore"}
            onClose={() => setPhoneSheet(false)}
            onSuccess={(u) => {
              setPhoneSheet(false);
              void (step === "restore" ? restored(u) : savedOnline(u));
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
