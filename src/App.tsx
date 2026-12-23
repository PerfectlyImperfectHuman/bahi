import { useBranchSync } from "./hooks/useBranch";
import { normaliseMode } from "./lib/modeConfig";
import { BrowserRouter, Routes, Route, Navigate, useParams } from "react-router-dom";
import { Toaster, toast } from "sonner";
import { lazy, Suspense, useEffect, useState } from "react";
import FirstRun from "./screens/start/FirstRun";
import PinLock from "./screens/lock/PinLock";
import { initSettings, purgeOldTrash, dailySnapshotIfDue, migrateLegacyDayCash, AccountMismatchError } from "./lib/db";
import { writeBackupFile } from "./lib/backupFile";
import { LanguageProvider } from "./contexts/LanguageContext";
import { ModeProvider } from "./contexts/ModeContext";
import type { Settings } from "./types";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { requestNotificationPermission, checkAndNotifyDues, checkAndNotifyLowStock, showNotice } from "./lib/notifications";
import { notifyChequesOnOpen, startChequeReminders } from "./lib/reminders";
import { startShareUpdates } from "./lib/shareSync";
import { loadCloud } from "./lib/cloud";
import { translate } from "./lib/tr";
import AppShell from "./shell/AppShell";
import { Need } from "./shell/Need";
import KhataHome from "./screens/khata/KhataHome";
import PartyPage from "./screens/khata/PartyPage";
import DayScreen from "./screens/day/DayScreen";
import { deviceUnlockOn, systemPromptActive } from "@/lib/deviceUnlock";

// Screens beyond Simple are loaded on demand so Simple phones start faster
// (the scanner, charts and settings pages are not in the first download).
const ItemsHome = lazy(() => retryImport(() => import("./screens/items/ItemsHome")));
const BillScreen = lazy(() => retryImport(() => import("./screens/bill/BillScreen")));
const MoreRoutes = lazy(() => retryImport(() => import("./screens/more/MoreRoutes")));
const Reports = lazy(() => retryImport(() => import("./screens/reports/ReportsScreen")));
const Cheques = lazy(() => retryImport(() => import("./screens/cheques/ChequesScreen")));
const Reorder = lazy(() => retryImport(() => import("./screens/items/ReorderScreen")));
const StockWatch = lazy(() => retryImport(() => import("./screens/items/StockWatch")));

/**
 * A tab left open across an update may ask for a screen file that no longer
 * exists. Retry once, then reload into the new version (at most once a minute,
 * so a real outage can't cause a reload loop).
 */
async function retryImport<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch {
    await new Promise((r) => setTimeout(r, 400));
    try {
      return await load();
    } catch (err) {
      const last = Number(sessionStorage.getItem("bahi_chunk_reload") || 0);
      if (Date.now() - last > 60_000) {
        sessionStorage.setItem("bahi_chunk_reload", String(Date.now()));
        window.location.reload();
        return new Promise<T>(() => {});
      }
      throw err;
    }
  }
}

/** Old links (bookmarks, notifications, the previous app) land on the new screens. */
function OldParty({ kind }: { kind: "c" | "s" }) {
  const { id } = useParams();
  return <Navigate to={`/khata/${kind}/${id}`} replace />;
}

type BootPhase = "splash" | "first_run" | "pin" | "main" | "boot_error";

/** Lock again when the app was in the background longer than this. */
const RELOCK_AFTER_MS = 60_000;

const hasValidPin = (s: Settings | null) => !!s && s.pinEnabled && /^\d{4}$/.test(s.pinCode);
/** Locked when opened: a Bahi PIN, or this phone's own fingerprint / screen lock (set per phone). */
const lockOn = (s: Settings | null) => hasValidPin(s) || (!!s && deviceUnlockOn());
const pinOf = (s: Settings) => (hasValidPin(s) ? s.pinCode : "");
/** Pro staff mode on this phone: the lock screen also takes staff PINs. Needs the owner's PIN lock. */
const staffOn = (s: Settings | null) => !!s && !!s.staffMode && normaliseMode(s.shopType) === "pro" && hasValidPin(s);

/** Ask the browser not to evict our IndexedDB under storage pressure. */
async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persisted && !(await navigator.storage.persisted())) {
      await navigator.storage.persist?.();
    }
  } catch {
    /* not supported */
  }
}

/** Pro branches: which branch this phone is at (renders nothing). */
function BranchSync() {
  useBranchSync();
  return null;
}

export default function App() {
  const [phase, setPhase] = useState<BootPhase>("splash");
  const [settings, setSettings] = useState<Settings | null>(null);
  // Re-lock is drawn over the app (not instead of it) so a half-entered sale
  // or form is still there after unlocking.
  const [relocked, setRelocked] = useState(false);

  // Boot: load settings and decide which screen to show. If the local database
  // cannot be opened we stop on an error screen — never skip the PIN lock.
  useEffect(() => {
    initSettings()
      .then((s) => {
        setSettings(s);
        setPhase(!s.shopType ? "first_run" : lockOn(s) ? "pin" : "main");
      })
      .catch((err) => {
        console.error("[boot] settings failed", err);
        setPhase("boot_error");
      });

    // Housekeeping — never blocks the UI, never fatal.
    void requestPersistentStorage();
    void dailySnapshotIfDue().catch((e) => console.warn("[boot] snapshot", e));
    void purgeOldTrash().catch((e) => console.warn("[boot] trash purge", e));
    void migrateLegacyDayCash().catch((e) => console.warn("[boot] day cash", e));
    // Daily backup file on the phone (Android app). A little later, so
    // opening the app stays fast.
    const t = setTimeout(() => void writeBackupFile(), 8000);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    requestNotificationPermission().then((granted) => {
      if (granted)
        setTimeout(() => {
          void checkAndNotifyLowStock();
          void checkAndNotifyDues().catch(() => {});
          void notifyChequesOnOpen(showNotice).catch(() => {});
        }, 3000);
    });
  }, []);

  // Pro cheque reminders: scheduled on the phone (Android app), kept in step
  // with every cheque change.
  useEffect(() => {
    if (phase !== "main") return;
    return startChequeReminders();
  }, [phase]);

  // Customer balance links (made in Pro): their pages follow every change.
  // Does nothing (and loads nothing) while no customer has a link.
  useEffect(() => {
    if (phase !== "main") return;
    return startShareUpdates();
  }, [phase]);

  // Pro FBR: bills that could not reach FBR are sent again when the phone is
  // back online, and every few minutes while the app is open.
  useEffect(() => {
    if (phase !== "main") return;
    const run = () => {
      void initSettings().then(async (s) => {
        if (normaliseMode(s.shopType) !== "pro" || !s.fbr?.enabled) return;
        const { sendFbrQueue } = await import("./lib/fbr");
        await sendFbrQueue(s.fbr);
      });
    };
    run();
    const id = window.setInterval(run, 5 * 60_000);
    window.addEventListener("online", run);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("online", run);
    };
  }, [phase]);

  // Cloud sync follows the auth state.
  // Firebase is downloaded once the first screen is up (it never delays it).
  useEffect(() => {
    let unsubAuth: (() => void) | null = null;
    let stopped = false;
    const start = () =>
      void loadCloud().then((cloud) => {
        if (stopped) return;
        unsubAuth = cloud.onAuthChange((user) => {
          if (user) void cloud.accountMaintenance().catch(() => {});
          cloud.startSync(user).catch(async (err) => {
            if (err instanceof AccountMismatchError) {
              // This device holds another account's shop data. Never mix them.
              await cloud.signOutAccount().catch(() => {});
              const lang = document.documentElement.lang === "ur" ? "ur" : "en";
              toast.error(translate(lang, "acc_err_mismatch"), { id: "account-mismatch", duration: 10_000 });
            } else {
              console.error("[sync] start failed", err);
            }
          });
        });
      });
    const idle = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (idle) idle(start, { timeout: 2000 });
    else setTimeout(start, 300);
    return () => {
      stopped = true;
      unsubAuth?.();
    };
  }, []);

  // Lock again after the app has been in the background for a while. Settings
  // are re-read so a PIN changed in Settings is the one asked for.
  useEffect(() => {
    if (phase !== "main") return;
    let hiddenAt: number | null = null;
    // Read while going to the background, so on return the lock can be shown
    // at once (no flash of the shop's data before the PIN screen).
    let latest: Settings | null = null;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        // The shop leaves Bahi open all day: also try when it goes to the background.
        void writeBackupFile();
        initSettings()
          .then((s) => {
            latest = s;
          })
          .catch(() => {});
        return;
      }
      const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      // Coming back from the phone's own lock screen or the Google account
      // picker is not "being away".
      if (away < RELOCK_AFTER_MS || !latest || systemPromptActive()) return;
      setSettings(latest);
      if (lockOn(latest)) setRelocked(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [phase]);

  // "Lock / change person" (staff mode) asks for a PIN again at once.
  useEffect(() => {
    const lock = () => {
      void initSettings().then((s) => {
        setSettings(s);
        if (lockOn(s)) setRelocked(true);
      });
    };
    window.addEventListener("bahi:lock", lock);
    return () => window.removeEventListener("bahi:lock", lock);
  }, []);

  const handleFirstRunComplete = () => {
    initSettings().then((s) => {
      setSettings(s);
      // The person setting the shop up is holding the phone: no need to unlock
      // straight after turning the lock on.
      setPhase("main");
    });
  };

  const handlePinSuccess = () => setPhase("main");

  if (phase === "boot_error") {
    // Settings (and so the chosen language) could not be read: show both languages.
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="max-w-sm text-center space-y-4">
          <p className="text-lg font-semibold text-foreground">{translate("en", "boot_fail_title")}</p>
          <p className="text-sm text-muted-foreground">{translate("en", "boot_fail_body")}</p>
          <div dir="rtl" lang="ur" className="space-y-2">
            <p className="text-lg font-semibold text-foreground">{translate("ur", "boot_fail_title")}</p>
            <p className="text-sm text-muted-foreground">{translate("ur", "boot_fail_body")}</p>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-12 px-6 bg-primary text-primary-foreground rounded-xl text-base font-semibold"
          >
            {translate("en", "try_again")} · {translate("ur", "try_again")}
          </button>
        </div>
      </div>
    );
  }

  if (phase === "splash") {
    return (
      <div className="min-h-screen bg-[#0d9668] flex items-center justify-center">
        <div className="text-center space-y-3">
          <svg viewBox="0 0 100 100" className="w-16 h-16 mx-auto">
            <path
              d="M11,31 Q11,27 15,28 L47,34 L47,77 L15,71 Q11,70 11,66 Z"
              fill="white"
              opacity="0.95"
            />
            <path
              d="M89,31 Q89,27 85,28 L53,34 L53,77 L85,71 Q89,70 89,66 Z"
              fill="white"
              opacity="0.95"
            />
            <rect
              x="45"
              y="32"
              width="10"
              height="46"
              rx="3"
              fill="rgba(255,255,255,0.2)"
            />
            <path
              d="M61,53 L68,61 L83,43"
              stroke="white"
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
              opacity="0.7"
            />
          </svg>
          <p className="text-white/80 text-sm font-medium">Munshi</p>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <LanguageProvider>
        {/*
         * ModeProvider wraps everything below LanguageProvider.
         * It reads from the same DB as LanguageProvider so order doesn't matter,
         * but placing it inside LanguageProvider means both contexts are available
         * to any shared consumers (e.g. Layout).
         */}
        <ModeProvider>
          <Toaster position="top-center" richColors />
          {phase === "first_run" ? (
            // Its own key: the main app gets a fresh router that reads the address
            // the first-run screen set (e.g. "Restore a backup file").
            <BrowserRouter key="first-run">
              <FirstRun onComplete={handleFirstRunComplete} />
            </BrowserRouter>
          ) : phase === "pin" && settings && lockOn(settings) ? (
            <PinLock
              expectedPin={pinOf(settings)}
              onSuccess={handlePinSuccess}
              staffMode={staffOn(settings)}
            />
          ) : (
            <BrowserRouter key="main">
              <Suspense fallback={null}>
                <BranchSync />
                <Routes>
                  <Route element={<AppShell />}>
                    <Route path="/" element={<KhataHome />} />
                    <Route path="/khata/:kind/:id" element={<PartyPage />} />
                    <Route path="/day" element={<DayScreen />} />
                    <Route path="/items" element={<Need><ItemsHome /></Need>} />
                    <Route path="/bill" element={<Need><BillScreen /></Need>} />
                    <Route path="/more/*" element={<MoreRoutes />} />
                    <Route path="/reports" element={<Need><Reports /></Need>} />
                    <Route path="/cheques" element={<Need><Cheques /></Need>} />
                    <Route path="/reorder" element={<Need><Reorder /></Need>} />
                    <Route path="/stock-watch" element={<Need><StockWatch /></Need>} />

                    {/* old addresses */}
                    <Route path="/customers" element={<Navigate to="/" replace />} />
                    <Route path="/customers/:id" element={<OldParty kind="c" />} />
                    <Route path="/suppliers" element={<Navigate to="/?tab=suppliers" replace />} />
                    <Route path="/suppliers/:id" element={<OldParty kind="s" />} />
                    <Route path="/sale" element={<Navigate to="/bill" replace />} />
                    <Route path="/daily-close" element={<Navigate to="/day" replace />} />
                    <Route path="/transactions" element={<Navigate to="/day" replace />} />
                    <Route path="/new-transaction" element={<Navigate to="/" replace />} />
                    <Route path="/products" element={<Navigate to="/items" replace />} />
                    <Route path="/settings" element={<Navigate to="/more" replace />} />
                  </Route>
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Suspense>
            </BrowserRouter>
          )}
          {relocked && phase === "main" && settings && lockOn(settings) && (
            <div className="fixed inset-0 z-[1000] overflow-y-auto bg-background">
              <PinLock expectedPin={pinOf(settings)} onSuccess={() => setRelocked(false)} staffMode={staffOn(settings)} />
            </div>
          )}
        </ModeProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
