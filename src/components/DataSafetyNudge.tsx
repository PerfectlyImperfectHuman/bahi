import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ShieldAlert, X } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { onAuthChange } from "@/lib/authService";
import { daysAgo } from "@/lib/utils";

const DISMISS_KEY = "bahi_safety_nudge_dismissed_at";
const SNOOZE_DAYS = 3;
const BACKUP_STALE_DAYS = 7;

/**
 * Shown on the Dashboard when the shop's records exist ONLY on this phone:
 * no cloud account and no backup file in the last week. A lost or broken
 * phone would otherwise mean the whole khata is gone.
 */
export function DataSafetyNudge() {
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
    <div role="alert" className="relative p-4 rounded-xl border border-warning/40 bg-warning/10 flex gap-3">
      <ShieldAlert className="w-5 h-5 text-warning shrink-0 mt-0.5" />
      <div className="flex-1 space-y-2 pr-6">
        <p className="text-sm font-semibold text-foreground">Aapka khata sirf is phone par hai</p>
        <p className="text-xs text-muted-foreground">
          Phone gum ya kharab hua to saara hisaab chala jayega. Muft account banayein (har entry
          khud cloud par save hogi) ya kam az kam backup file WhatsApp/Drive par bhej dein.
        </p>
        <Link
          to="/settings"
          className="inline-block px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium"
        >
          Data mehfooz karein
        </Link>
      </div>
      <button
        onClick={dismiss}
        aria-label="Baad mein"
        className="absolute top-2 right-2 p-1 rounded hover:bg-muted text-muted-foreground"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
