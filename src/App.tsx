import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Toaster, toast } from "sonner";
import { lazy, Suspense, useEffect, useState } from "react";
import Layout from "./components/Layout";
import Dashboard from "./pages/Dashboard";
import Customers from "./pages/Customers";
import CustomerLedger from "./pages/CustomerLedger";
import NewTransaction from "./pages/NewTransaction";
import Products from "./pages/Products";
import SettingsPage from "./pages/Settings";
import FirstRun from "./pages/FirstRun";
import PinLock from "./pages/PinLock";
import { initSettings, purgeOldTrash, dailySnapshotIfDue, AccountMismatchError } from "./lib/db";
import { LanguageProvider } from "./contexts/LanguageContext";
import { ModeProvider } from "./contexts/ModeContext";
import { ModeGuard } from "./components/ModeGuard";
import type { Settings } from "./types";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { requestNotificationPermission, checkAndNotifyLowStock } from "./lib/notifications";
import { startSync } from "./lib/syncService";
import { onAuthChange, signOutAccount, accountMaintenance } from "./lib/authService";

// Pro / Advanced screens are loaded on demand so Simple-mode phones start faster
// (Reports pulls in the charting library).
const TransactionHistory = lazy(() => import("./pages/TransactionHistory"));
const Reports = lazy(() => import("./pages/Reports"));
const SaleReceipt = lazy(() => import("./pages/SaleReceipt"));
const DailyClose = lazy(() => import("./pages/DailyClose"));
const Suppliers = lazy(() => import("./pages/Suppliers"));
const SupplierLedger = lazy(() => import("./pages/SupplierLedger"));
const Cheques = lazy(() => import("./pages/Cheques"));

type BootPhase = "splash" | "first_run" | "pin" | "main" | "boot_error";

/** Lock again when the app was in the background longer than this. */
const RELOCK_AFTER_MS = 60_000;

const hasValidPin = (s: Settings | null) => !!s && s.pinEnabled && /^\d{4}$/.test(s.pinCode);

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
        setPhase(!s.shopType ? "first_run" : hasValidPin(s) ? "pin" : "main");
      })
      .catch((err) => {
        console.error("[boot] settings failed", err);
        setPhase("boot_error");
      });

    // Housekeeping — never blocks the UI, never fatal.
    void requestPersistentStorage();
    void dailySnapshotIfDue().catch((e) => console.warn("[boot] snapshot", e));
    void purgeOldTrash().catch((e) => console.warn("[boot] trash purge", e));
  }, []);

  useEffect(() => {
    requestNotificationPermission().then((granted) => {
      if (granted) setTimeout(() => void checkAndNotifyLowStock(), 3000);
    });
  }, []);

  // Cloud sync follows the auth state.
  useEffect(() => {
    const unsubAuth = onAuthChange((user) => {
      if (user) void accountMaintenance().catch(() => {});
      startSync(user).catch(async (err) => {
        if (err instanceof AccountMismatchError) {
          // This device holds another account's shop data. Never mix them.
          await signOutAccount().catch(() => {});
          toast.error(
            "Is phone par kisi aur account ka data hai. Pehle Settings se backup lein, phir data hata kar sign in karein.",
            { id: "account-mismatch", duration: 10_000 },
          );
        } else {
          console.error("[sync] start failed", err);
        }
      });
    });
    return () => unsubAuth();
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
        initSettings()
          .then((s) => {
            latest = s;
          })
          .catch(() => {});
        return;
      }
      const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      if (away < RELOCK_AFTER_MS || !latest) return;
      setSettings(latest);
      if (hasValidPin(latest)) setRelocked(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [phase]);

  const handleFirstRunComplete = () => {
    initSettings().then((s) => {
      setSettings(s);
      setPhase(hasValidPin(s) ? "pin" : "main");
    });
  };

  const handlePinSuccess = () => setPhase("main");

  if (phase === "boot_error") {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="max-w-sm text-center space-y-4">
          <p className="text-lg font-semibold text-foreground">Bahi khul nahi saka</p>
          <p className="text-sm text-muted-foreground">
            Phone ki storage se data nahi parha ja saka. Aapka data mehfooz hai — app band
            kar ke dobara kholein. Agar phir bhi na khule to phone ki storage check karein.
          </p>
          <p className="text-xs text-muted-foreground">
            The app could not open its local database. Your data has not been changed.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="px-5 py-2.5 bg-primary text-primary-foreground rounded-lg text-sm font-medium"
          >
            Dobara koshish karein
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
          <p className="text-white/80 text-sm font-medium">Bahi</p>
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
            <BrowserRouter>
              <FirstRun onComplete={handleFirstRunComplete} />
            </BrowserRouter>
          ) : phase === "pin" && settings && hasValidPin(settings) ? (
            <PinLock
              expectedPin={settings.pinCode}
              onSuccess={handlePinSuccess}
            />
          ) : (
            <BrowserRouter>
              <Suspense fallback={null}>
              <Routes>
                <Route element={<Layout />}>
                  {/* ── Always accessible ─────────────────────────────────── */}
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/customers" element={<Customers />} />
                  <Route path="/customers/:id" element={<CustomerLedger />} />
                  <Route path="/new-transaction" element={<NewTransaction />} />
                  <Route path="/products" element={<Products />} />
                  <Route path="/settings" element={<SettingsPage />} />

                  {/* ── Advanced mode and above ─────────────────────────────── */}
                  <Route
                    path="/suppliers"
                    element={
                      <ModeGuard>
                        <Suppliers />
                      </ModeGuard>
                    }
                  />
                  <Route
                    path="/suppliers/:id"
                    element={
                      <ModeGuard>
                        <SupplierLedger />
                      </ModeGuard>
                    }
                  />
                  <Route
                    path="/sale"
                    element={
                      <ModeGuard>
                        <SaleReceipt />
                      </ModeGuard>
                    }
                  />
                  <Route
                    path="/transactions"
                    element={
                      <ModeGuard>
                        <TransactionHistory />
                      </ModeGuard>
                    }
                  />
                  <Route
                    path="/daily-close"
                    element={
                      <ModeGuard>
                        <DailyClose />
                      </ModeGuard>
                    }
                  />

                  {/* ── Pro mode only (top tier) ────────────────────────────── */}
                  <Route
                    path="/reports"
                    element={
                      <ModeGuard>
                        <Reports />
                      </ModeGuard>
                    }
                  />
                  <Route
                    path="/cheques"
                    element={
                      <ModeGuard>
                        <Cheques />
                      </ModeGuard>
                    }
                  />
                </Route>

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
              </Suspense>
            </BrowserRouter>
          )}
          {relocked && phase === "main" && settings && hasValidPin(settings) && (
            <div className="fixed inset-0 z-[1000] overflow-y-auto bg-background">
              <PinLock expectedPin={settings.pinCode} onSuccess={() => setRelocked(false)} />
            </div>
          )}
        </ModeProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
