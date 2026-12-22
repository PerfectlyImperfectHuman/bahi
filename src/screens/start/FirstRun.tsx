import { useEffect, useState } from "react";
import { Check, Cloud, FileUp } from "lucide-react";
import { useMode } from "@/contexts/ModeContext";
import { useLanguage } from "@/contexts/LanguageContext";
import { MODE_INFO, type AppMode } from "@/lib/modeConfig";
import { updateSettings } from "@/lib/db";
import { useTr, type TrKey } from "@/lib/tr";
import { cn } from "@/lib/utils";
import { Segmented } from "@/ui/Segmented";
import { Field } from "@/ui/Field";
import { Button } from "@/ui/Button";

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

/**
 * First open: a few questions on one screen, all with sensible answers already
 * chosen — language, the shop's name and phone (for reminders and bills), the
 * kind of shop (which picks how much of the app to show). Everything can be
 * changed later under More. A shopkeeper on a new phone can get their shop
 * back from the online account or a backup file instead.
 */
export default function FirstRun({ onComplete }: { onComplete: () => void }) {
  const tr = useTr();
  const { lang, setLang } = useLanguage();
  const { setMode } = useMode();
  const [level, setLevel] = useState<AppMode>("simple");
  const [shop, setShop] = useState("");
  const [phone, setPhone] = useState("");
  const [kind, setKind] = useState<TrKey | null>(null);
  const [saving, setSaving] = useState(false);
  const L = lang === "ur" ? 1 : 0;

  // A phone set to Urdu starts in Urdu.
  useEffect(() => {
    if (lang === "en" && (navigator.languages ?? [navigator.language]).some((l) => l?.toLowerCase().startsWith("ur"))) setLang("ur");
    // first render only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function start(then?: string) {
    setSaving(true);
    try {
      const details = {
        ...(shop.trim() ? { shopName: shop.trim().slice(0, 80) } : {}),
        ...(phone.trim() ? { phone: phone.trim().slice(0, 20) } : {}),
      };
      if (Object.keys(details).length) await updateSettings(details).catch(() => undefined);
      await setMode(level); // persists and opens the matching screens at once
      // The app's router mounts after this screen, so set the address it will open.
      if (then) window.history.replaceState(null, "", then);
      onComplete();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-[100dvh] bg-background">
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))]">
        <div className="flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="h-11 w-11 rounded-xl" />
          <div>
            <p className="text-xl font-bold leading-tight">{tr("app_name")}</p>
            <p className="text-sm text-muted-foreground">{tr("app_tagline")}</p>
          </div>
        </div>

        <div className="mt-8 space-y-6">
          <section>
            <p className="mb-2 text-sm font-medium">{tr("fr_language")}</p>
            <Segmented
              value={lang}
              onChange={setLang}
              options={[
                { value: "en", label: "English" },
                { value: "ur", label: "اردو" },
              ]}
            />
          </section>

          <Field
            label={
              <>
                {tr("shop_name")} <span className="font-normal text-muted-foreground">· {tr("optional")}</span>
              </>
            }
            hint={tr("fr_shop_hint")}
            value={shop}
            onChange={(e) => setShop(e.target.value)}
            placeholder={tr("fr_shop_ph")}
            autoComplete="organization"
            maxLength={80}
          />

          <Field
            label={
              <>
                {tr("fr_phone")} <span className="font-normal text-muted-foreground">· {tr("optional")}</span>
              </>
            }
            hint={tr("fr_phone_hint")}
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/[^\d+\- ]/g, ""))}
            placeholder="03XX XXXXXXX"
            inputMode="tel"
            autoComplete="tel"
            dir="ltr"
            maxLength={20}
          />

          <section>
            <p className="mb-2 text-sm font-medium">{tr("fr_kind")}</p>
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
          </section>

          <section>
            <p className="text-sm font-medium">{tr("fr_level")}</p>
            <p className="mb-2 text-sm text-muted-foreground">{tr(kind ? "fr_level_picked" : "fr_level_hint")}</p>
            <div role="radiogroup" className="space-y-2">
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
          </section>
        </div>

        <div className="mt-auto pt-8">
          <Button size="lg" block loading={saving} onClick={() => void start()}>
            {tr("fr_start")}
          </Button>
          <div className="mt-3 rounded-2xl border border-border bg-card p-1">
            <p className="px-3 pt-2 text-sm font-medium">{tr("fr_back_title")}</p>
            <button
              type="button"
              disabled={saving}
              onClick={() => void start("/more/account?connect=1")}
              className="flex h-11 w-full items-center gap-2 rounded-xl px-3 text-start text-sm font-medium text-primary hover:bg-muted/60"
            >
              <Cloud className="h-4 w-4 shrink-0" aria-hidden />
              {tr("fr_back_cloud")}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void start("/more/backup")}
              className="flex h-11 w-full items-center gap-2 rounded-xl px-3 text-start text-sm font-medium text-primary hover:bg-muted/60"
            >
              <FileUp className="h-4 w-4 shrink-0" aria-hidden />
              {tr("fr_back_file")}
            </button>
          </div>
          <p className="mt-2 text-center text-xs text-muted-foreground">{tr("fr_footer")}</p>
        </div>
      </div>
    </div>
  );
}
