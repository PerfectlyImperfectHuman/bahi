import { lazy, Suspense, useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { db } from "@/lib/db";
import { watchAuth } from "@/lib/cloud";
import { useTr } from "@/lib/tr";

// Loads Firebase only when it is actually shown.
const AccountSheet = lazy(() => import("@/screens/more/Account").then((m) => ({ default: m.AccountSheet })));

/** Entries (customers + khata entries) at which a shop that is not signed in is asked again. */
export const ASK_AT = [15, 75, 300] as const;
const ASKED_KEY = "bahi_safety_ask";

/** The step to ask at now, or null. `asked` is the last step already asked at. */
export function askStep(count: number, asked: number): number | null {
  let due: number | null = null;
  for (const n of ASK_AT) if (count >= n && n > asked) due = n;
  return due;
}

/**
 * For shops that tapped "Later" at setup: once the khata has real records in
 * it (15, then 75, then 300 entries), a sheet says plainly that everything is
 * only on this phone and offers the one-tap Google sign-in right there.
 * "Not now" is always there; the small banner keeps reminding in between.
 */
export function SafetyAsk() {
  const tr = useTr();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<number | null>(null);
  useEffect(() => watchAuth((u) => setSignedIn(!!u)), []);

  const info = useLiveQuery(async () => {
    const [s, customers, entries] = await Promise.all([db.settings.get("default"), db.customers.count(), db.transactions.count()]);
    return { staff: !!s?.staffMode, customers, entries };
  }, []);

  useEffect(() => {
    if (signedIn !== false || !info || info.staff || open) return;
    let asked = 0;
    try {
      asked = Number(localStorage.getItem(ASKED_KEY)) || 0;
    } catch {
      return;
    }
    const due = askStep(info.customers + info.entries, asked);
    if (due === null) return;
    // Not in the middle of something: a moment after the home screen settles.
    const t = setTimeout(() => {
      setStep(due);
      setOpen(true);
    }, 1500);
    return () => clearTimeout(t);
  }, [signedIn, info, open]);

  const done = () => {
    try {
      if (step) localStorage.setItem(ASKED_KEY, String(step));
    } catch {
      /* private mode */
    }
    setOpen(false);
  };

  if (!open || !info) return null;
  return (
    <Suspense fallback={null}>
      <AccountSheet
        open={open}
        onClose={done}
        onLater={done}
        intro={{
          title: tr("ask_title"),
          body: tr("ask_body", { c: info.customers, n: info.entries }),
        }}
        onSuccess={() => {
          done();
          toast.success(tr("fr_cloud_done"));
        }}
      />
    </Suspense>
  );
}
