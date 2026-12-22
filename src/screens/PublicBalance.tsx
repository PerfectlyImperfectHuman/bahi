/**
 * The page a customer opens from the shop's link: their balance with the shop
 * and their recent entries. Read-only, no sign-in, nothing stored on their
 * phone. Rendered on its own (no PIN, no first-run, no shop data).
 */
import { useEffect, useState } from "react";
import { Phone, RefreshCw } from "lucide-react";
import { translate, type TrKey } from "@/lib/tr";
import { formatCurrency, formatDate, toIntlPhone } from "@/lib/utils";
import type { SharedPage } from "@/data/share";

type Loaded = SharedPage & { updatedAtMs: number };

export default function PublicBalance({ token }: { token: string }) {
  const [state, setState] = useState<"loading" | "missing" | "error" | Loaded>("loading");
  const [lang, setLang] = useState<"en" | "ur">("en");
  const t = (k: TrKey, v?: Record<string, string | number>) => translate(lang, k, v);

  async function load() {
    setState("loading");
    try {
      const { readSharedPage } = await import("@/lib/shareCloud");
      const p = await readSharedPage(token);
      if (!p) return setState("missing");
      setLang((l) => (state === "loading" && l === "en" ? p.lang : l));
      setState(p);
    } catch {
      setState("error");
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ur" ? "rtl" : "ltr";
    if (typeof state === "object") document.title = `${state.shop || "Bahi"} · ${state.name}`;
  }, [lang, state]);

  const p = typeof state === "object" ? state : null;
  const owes = p ? p.balance > 0.004 : false;
  const advance = p ? p.balance < -0.004 : false;

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto w-full max-w-md px-4 pb-10 pt-6">
        <div className="mb-5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-xl font-bold">{p?.shop || t("app_name")}</p>
            {p?.shopPhone && (
              <a href={`tel:${p.shopPhone}`} className="mt-0.5 inline-flex items-center gap-1 text-sm text-primary" dir="ltr">
                <Phone className="h-3.5 w-3.5" /> {p.shopPhone}
              </a>
            )}
          </div>
          <button
            type="button"
            onClick={() => setLang((l) => (l === "en" ? "ur" : "en"))}
            className="h-10 shrink-0 rounded-full border border-border bg-card px-4 text-sm font-medium"
          >
            {lang === "en" ? "اردو" : "English"}
          </button>
        </div>

        {state === "loading" && <div className="h-40 animate-pulse rounded-3xl bg-muted" aria-label={t("loading")} />}
        {(state === "missing" || state === "error") && (
          <div className="rounded-3xl border border-border bg-card p-6 text-center">
            <p className="font-semibold">{t(state === "missing" ? "pub_missing" : "pub_error")}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t(state === "missing" ? "pub_missing_hint" : "pub_error_hint")}</p>
            {state === "error" && (
              <button type="button" onClick={() => void load()} className="mt-4 inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground">
                <RefreshCw className="h-4 w-4" /> {t("try_again")}
              </button>
            )}
          </div>
        )}

        {p && (
          <>
            <section className={`rounded-3xl p-6 ${owes ? "bg-destructive/10" : advance ? "bg-success/10" : "bg-muted"}`}>
              <p className="text-sm text-muted-foreground">{t("pub_hello", { name: p.name })}</p>
              <p className={`num mt-2 text-4xl font-bold ${owes ? "text-destructive" : advance ? "text-success" : ""}`} dir="ltr">
                {formatCurrency(Math.abs(p.balance))}
              </p>
              <p className="mt-1 font-medium">{owes ? t("pub_you_owe") : advance ? t("pub_advance") : t("pub_settled")}</p>
              {p.updatedAtMs > 0 && (
                <p className="mt-3 text-xs text-muted-foreground">
                  {t("pub_updated", { date: new Date(p.updatedAtMs).toLocaleString(lang === "ur" ? "ur-PK" : "en-PK", { dateStyle: "medium", timeStyle: "short" }) })}
                </p>
              )}
            </section>

            {owes && p.payInfo && (
              <section className="mt-4 rounded-2xl border border-border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">{t("msg_pay_to")}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm" dir="auto">
                  {p.payInfo}
                </p>
              </section>
            )}

            {p.shopPhone && (
              <a
                href={`https://wa.me/${toIntlPhone(p.shopPhone) ?? ""}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 flex h-12 items-center justify-center rounded-xl bg-success text-sm font-semibold text-success-foreground"
              >
                {t("pub_message_shop")}
              </a>
            )}

            <section className="mt-6">
              <h2 className="mb-2 font-semibold">{t("pub_entries")}</h2>
              {p.entries.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("pub_no_entries")}</p>
              ) : (
                <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                  {[...p.entries].reverse().map((e, i) => {
                    const plus = e.t === "u" || e.t === "o";
                    return (
                      <li key={i} className="flex items-center gap-3 px-4 py-3">
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">
                            {t(e.t === "u" ? "pub_k_udhar" : e.t === "p" ? "pub_k_paid" : e.t === "r" ? "pub_k_return" : "pub_k_old")}
                          </span>
                          <span className="block truncate text-sm text-muted-foreground" dir="auto">
                            {formatDate(e.d)}
                            {e.n ? ` · ${e.n}` : ""}
                          </span>
                        </span>
                        <span className={`num shrink-0 font-semibold ${plus ? "text-destructive" : "text-success"}`} dir="ltr">
                          {plus ? "+" : "−"} {formatCurrency(e.a)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
            <p className="mt-8 text-center text-xs text-muted-foreground">{t("pub_footer")}</p>
          </>
        )}
      </div>
    </div>
  );
}
