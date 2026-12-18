import { addDaysLocal, formatCurrency, toLocalDateInput, todayLocal } from "@/lib/utils";
import type { TrKey, TrVars } from "@/lib/tr";

type Tr = (k: TrKey, v?: TrVars) => string;

/** "Today", "Yesterday", "3 days ago", or a short date — for list subtitles. */
export function relativeDay(iso: string | null | undefined, tr: Tr, lang: "en" | "ur"): string {
  if (!iso) return "";
  const ymd = toLocalDateInput(iso);
  const today = todayLocal();
  if (ymd === today) return tr("today");
  if (ymd === addDaysLocal(today, -1)) return tr("yesterday");
  for (let n = 2; n <= 6; n++) if (ymd === addDaysLocal(today, -n)) return tr("days_ago", { n });
  return new Date(iso).toLocaleDateString(lang === "ur" ? "ur-PK" : "en-PK", { day: "numeric", month: "short" });
}

/** Date header in the register: "Today", "Yesterday", "Mon, 15 Dec". */
export function dayHeader(ymd: string, tr: Tr, lang: "en" | "ur"): string {
  const today = todayLocal();
  if (ymd === today) return tr("today");
  if (ymd === addDaysLocal(today, -1)) return tr("yesterday");
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString(lang === "ur" ? "ur-PK" : "en-PK", {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(y !== new Date().getFullYear() ? { year: "numeric" } : {}),
  });
}

export function timeOf(iso: string, lang: "en" | "ur"): string {
  return new Date(iso).toLocaleTimeString(lang === "ur" ? "ur-PK" : "en-PK", { hour: "numeric", minute: "2-digit" });
}

/**
 * A khata balance as words: "Rs. 500", or "Rs. 500 advance" when it is below
 * zero (they paid ahead / we paid ahead). Never a bare number that hides the sign.
 */
export function balanceText(n: number, tr: Tr): string {
  return n < 0 ? `${formatCurrency(-n)} ${tr("advance")}` : formatCurrency(n);
}

/** Expense categories the app offers, stored in English, shown in the user's language. */
export const EXPENSE_KEY: Record<string, TrKey> = {
  Rent: "exp_rent",
  Electricity: "exp_electricity",
  Salary: "exp_salary",
  Transport: "exp_transport",
  "Tea / Food": "exp_food",
  Repairs: "exp_repairs",
  Other: "exp_other",
};

/** A category's label: translated when it is one of ours, as typed otherwise. */
export function expenseLabel(category: string, tr: Tr): string {
  const k = EXPENSE_KEY[category];
  return k ? tr(k) : category || tr("exp_other");
}
