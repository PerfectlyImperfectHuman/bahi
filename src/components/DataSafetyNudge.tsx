import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ShieldAlert, X } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { onAuthChange } from "@/lib/authService";
import { daysAgo } from "@/lib/utils";
import { useTr } from "@/lib/tr";

const DISMISS_KEY = "bahi_safety_nudge_dismissed_at";
const SNOOZE_DAYS = 3;
const BACKUP_STALE_DAYS = 7;

/**
 * Shown on the Khata home when the shop's records exist ONLY on this phone:
 * no cloud account and no backup file in the last week. A lost or broken
 * phone would otherwise mean the whole khata is gone.
 */
export function DataSafetyNudge() {
  const tr = useTr();
  const [signedIn, setSignedIn] = useState<boolean | null>(null); // null = not known yet
  useEffect(() => onAuthChange((u) => setSignedIn(!!u)), []);

  const info = useLiveQuery(async () => {
    const [s, customers, txns] = await Promise.all([
      db.settings.get("default"),
      db.customers.count(),
      db.transactions.count(),
    ]);
    return { lastExportAt: s?.lastExportAt, hasData: customers + txns > 0 };
  }, []);

  const [dismissedAt, setDismissedAt] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_KEY);
    } catch {
      return null;
    }
  });

  if (signedIn !== false || !info?.hasData) return null;
  if (info.lastExportAt && daysAgo(info.lastExportAt) < BACKUP_STALE_DAYS) return null;
  if (dismissedAt && daysAgo(dismissedAt) < SNOOZE_DAYS) return null;

  const dismiss = () => {
    const now = new Date().toISOString();
    setDismissedAt(now);
    try {
      localStorage.setItem(DISMISS_KEY, now);
    } catch {
      /* ignore */
    }
  };

  return (
    <div role="alert" className="relative flex gap-3 rounded-2xl border border-warning/30 bg-warning/10 p-4">
      <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
      <div className="min-w-0 flex-1 pe-6">
        <p className="font-semibold">{tr("nudge_title")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{tr("nudge_body")}</p>
        <Link
          to="/more/account"
          className="mt-3 inline-flex h-10 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          {tr("nudge_cta")}
        </Link>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label={tr("later")}
        className="absolute end-2 top-2 grid h-9 w-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
