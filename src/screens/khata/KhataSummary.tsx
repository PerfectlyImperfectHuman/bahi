import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn, formatCurrency } from "@/lib/utils";
import { daysSince, type KhataStats } from "@/data/khata";
import { Money } from "@/ui/Money";
import { relativeDay } from "../shared";

const KEY = "bahi:khataSummaryOpen";

/** Totals for the whole khata and this month, how old the dues are, and the last payment. Folds away. */
export function KhataSummary({ kind, stats, today }: { kind: "c" | "s"; stats: KhataStats; today: string }) {
  const tr = useTr();
  const { lang } = useLanguage();
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(KEY) !== "0";
    } catch {
      return true;
    }
  });
  const isC = kind === "c";
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(KEY, open ? "0" : "1");
    } catch {
      /* private mode */
    }
  };
  const days = stats.owedSince ? daysSince(stats.owedSince, today) : 0;
  const longDate = (iso: string) => new Date(iso).toLocaleDateString(lang === "ur" ? "ur-PK" : "en-PK", { day: "numeric", month: "short", year: "numeric" });

  return (
    <section className="mt-4 rounded-2xl border border-border bg-card">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-3 text-start">
        <span className="flex-1 text-sm font-semibold">{tr("khata_summary")}</span>
        <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="border-t border-border px-4 pb-4 pt-3 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <Total label={tr(isC ? "total_given" : "total_took")} all={stats.plus} month={stats.monthPlus} tone={isC ? "gave" : "plain"} sign="+" />
            <Total label={tr(isC ? "total_received" : "total_paid_s")} all={stats.minus} month={stats.monthMinus} tone="got" sign="−" />
          </div>
          <ul className="mt-3 space-y-1.5 text-muted-foreground">
            {stats.owedSince && stats.balance > 0 && (
              <li className={cn(days > 60 && "font-medium text-destructive")}>
                {days > 0
                  ? tr(isC ? "owed_since_line" : "owed_since_line_s", { date: longDate(stats.owedSince), n: days })
                  : tr(isC ? "owed_since_date" : "owed_since_date_s", { date: longDate(stats.owedSince) })}
              </li>
            )}
            <li>
              {stats.lastPayment
                ? tr("last_payment_line", { amount: formatCurrency(stats.lastPaymentAmount), when: relativeDay(stats.lastPayment, tr, lang) })
                : tr("no_payment_yet")}
            </li>
          </ul>
        </div>
      )}
    </section>
  );
}

function Total({ label, all, month, tone, sign }: { label: string; all: number; month: number; tone: "gave" | "got" | "plain"; sign: string }) {
  const tr = useTr();
  return (
    <div className="rounded-xl bg-muted/60 px-3 py-2.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <Money value={all} tone={tone} className="block text-base font-semibold" />
      <p className="mt-0.5 text-xs text-muted-foreground">
        {tr("this_month")}:{" "}
        <bdi className="num whitespace-nowrap" dir="ltr">
          {month ? sign : ""}
          {formatCurrency(month)}
        </bdi>
      </p>
    </div>
  );
}
