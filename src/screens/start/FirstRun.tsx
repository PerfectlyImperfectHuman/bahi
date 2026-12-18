import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { useMode } from "@/contexts/ModeContext";
import { useLanguage } from "@/contexts/LanguageContext";
import { MODE_INFO, type AppMode } from "@/lib/modeConfig";
import { updateSettings } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { cn } from "@/lib/utils";
import { Segmented } from "@/ui/Segmented";
import { Field } from "@/ui/Field";
import { Button } from "@/ui/Button";

/**
 * First open: three questions on one screen, all with sensible answers already
 * chosen — language, the shop's name (for reminders) and how much of the app
 * to show. Everything can be changed later under More.
 */
export default function FirstRun({ onComplete }: { onComplete: () => void }) {
  const tr = useTr();
  const { lang, setLang } = useLanguage();
  const { setMode } = useMode();
  const [level, setLevel] = useState<AppMode>("simple");
  const [shop, setShop] = useState("");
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
      if (shop.trim()) await updateSettings({ shopName: shop.trim().slice(0, 80) }).catch(() => undefined);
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

          <section>
            <p className="text-sm font-medium">{tr("fr_level")}</p>
            <p className="mb-2 text-sm text-muted-foreground">{tr("fr_level_hint")}</p>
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
          <button
            type="button"
            disabled={saving}
            onClick={() => void start("/more/backup")}
            className="mt-2 h-11 w-full rounded-xl text-sm font-medium text-primary hover:bg-muted/60"
          >
            {tr("fr_restore")}
          </button>
          <p className="mt-2 text-center text-xs text-muted-foreground">{tr("fr_footer")}</p>
        </div>
      </div>
    </div>
  );
}
