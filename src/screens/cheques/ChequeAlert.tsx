import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { Bell, ChevronRight } from "lucide-react";
import { db } from "@/lib/db";
import { useTr } from "@/lib/tr";
import { useFeature } from "@/contexts/ModeContext";
import { useSettings } from "@/hooks/useData";
import { useToday } from "@/hooks/useToday";
import { chequesNeedingAction, remindDaysOf } from "@/lib/reminders";
import { formatCurrency, sumMoney } from "@/lib/utils";

/**
 * Pro: a line on the Khata home when cheques need the shop soon — received
 * ones to take to the bank, given ones whose money must be in the bank.
 * Shows nothing at other levels or when reminders are off.
 */
export function ChequeAlert() {
  const tr = useTr();
  const pro = useFeature("chequeReminders");
  const settings = useSettings();
  const today = useToday();
  const on = pro && settings?.chequeReminders !== false;
  const due = useLiveQuery(
    async () => (on ? chequesNeedingAction(await db.cheques.where("status").equals("pending").toArray(), today, remindDaysOf(settings)) : []),
    [on, today, settings?.chequeRemindDays],
  );
  if (!due?.length) return null;
  const late = due.filter((a) => a.days <= 0).length;
  return (
    <Link
      to="/cheques"
      className="flex w-full items-center gap-3 rounded-2xl border border-primary/40 bg-accent/50 px-4 py-3 text-start ring-1 ring-primary/15 hover:bg-accent"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
        <Bell className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{tr("chq_alert", { n: due.length })}</span>
        <span className="block truncate text-sm text-muted-foreground">
          {formatCurrency(sumMoney(due.map((a) => a.cheque.amount)))}
          {late > 0 && <span className="font-medium text-primary"> · {tr("chq_alert_today", { n: late })}</span>}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
    </Link>
  );
}
