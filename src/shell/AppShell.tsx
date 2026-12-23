import { Capacitor, SystemBars, SystemBarsStyle } from "@capacitor/core";
import { useEffect } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { WifiOff, CloudOff } from "lucide-react";
import { cn } from "@/lib/utils";

/** The Android app opens its store page; the web app reloads to pick up the new version. */
function openUpdate() {
  const native = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();
  if (native) window.open("https://play.google.com/store/apps/details?id=com.bahi.digitalkhata", "_system");
  else window.location.reload();
}
import { useMode } from "@/contexts/ModeContext";
import { navFor } from "@/lib/modeConfig";
import { useTr } from "@/lib/tr";
import { useOnline, useSettings, useSyncStatus } from "@/hooks/useData";

/** The four places get the bottom bar; drill-in screens use their own back arrow. */
const ROOTS = new Set(["/", "/day", "/items", "/more"]);

export default function AppShell() {
  const tr = useTr();
  const { mode } = useMode();
  const { pathname } = useLocation();
  const online = useOnline();
  const sync = useSyncStatus();
  const settings = useSettings();
  const items = navFor(mode);
  const isRoot = ROOTS.has(pathname);

  // Dark mode follows the saved setting live (Settings, backup restore).
  const dark = !!settings?.darkMode;
  useEffect(() => {
    if (!settings) return;
    document.documentElement.classList.toggle("dark", dark);
    // Status bar icons: dark on the light theme, light on the dark theme.
    if (Capacitor.isNativePlatform())
      void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
  }, [settings, dark]);

  // Each screen starts at the top.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="min-h-dvh bg-background lg:flex">
      {/* Desktop rail */}
      <aside className="hidden lg:flex lg:sticky lg:top-0 lg:h-dvh w-60 shrink-0 flex-col border-e border-border bg-card">
        <div className="flex items-center gap-3 px-5 h-16 border-b border-border">
          <img src="/favicon.svg" alt="" className="w-8 h-8 rounded-lg" />
          <div className="min-w-0">
            <p className="font-semibold leading-tight">Munshi</p>
            <p className="truncate text-xs text-muted-foreground">{settings?.shopName || tr("my_shop")}</p>
          </div>
        </div>
        <nav className="flex-1 p-3 space-y-1">
          {items.map((n) => (
            <NavLink
              key={n.key}
              to={n.to}
              end={n.to === "/"}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-3 rounded-xl px-3 h-11 text-sm font-medium transition-colors",
                  isActive ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )
              }
            >
              <n.icon className="w-5 h-5" />
              {tr(n.label)}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="min-w-0 flex-1 flex flex-col">
        {!online && (
          <div role="status" className="flex items-center justify-center gap-2 bg-warning/15 px-4 py-1.5 text-center text-xs font-medium text-warning">
            <WifiOff className="w-3.5 h-3.5" /> {tr("offline_banner")}
          </div>
        )}
        {sync.phase === "update_required" && (
          <div role="alert" className="flex items-center justify-center gap-3 bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground">
            <CloudOff className="w-4 h-4 shrink-0" />
            <span className="min-w-0" dir="auto">{sync.error || tr("update_needed")}</span>
            <button
              type="button"
              onClick={openUpdate}
              className="h-9 shrink-0 rounded-full bg-destructive-foreground px-4 text-sm font-semibold text-destructive"
            >
              {tr("update_now")}
            </button>
          </div>
        )}
        <main className={cn("flex-1", isRoot && "pb-[calc(4.5rem+var(--sab))] lg:pb-0")}>
          <Outlet />
        </main>
      </div>

      {/* Phone bottom bar */}
      {isRoot && (
        <nav className="lg:hidden fixed inset-x-0 bottom-0 z-30 border-t border-border/60 bg-card/95 pb-[var(--sab)] supports-[backdrop-filter]:bg-card/85 supports-[backdrop-filter]:backdrop-blur-md">
          <div className="mx-auto flex max-w-md">
            {items.map((n) =>
              n.primary ? (
                <NavLink key={n.key} to={n.to} className="flex flex-1 flex-col items-center justify-center gap-0.5 h-16 text-xs font-semibold text-primary">
                  <span className="-mt-6 grid h-14 w-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-[0_6px_16px_-4px_hsl(var(--primary)/0.45)] ring-4 ring-card transition-transform active:scale-95">
                    <n.icon className="h-6 w-6" strokeWidth={2.2} />
                  </span>
                  {tr(n.label)}
                </NavLink>
              ) : (
              <NavLink
                key={n.key}
                to={n.to}
                end={n.to === "/"}
                className={({ isActive }) =>
                  cn(
                    "flex min-w-0 flex-1 flex-col items-center justify-center gap-1 h-16 text-[0.6875rem] font-medium transition-colors",
                    isActive ? "text-primary" : "text-muted-foreground",
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <span className={cn("flex h-7 w-12 items-center justify-center rounded-full transition-colors", isActive && "bg-accent")}>
                      <n.icon className="w-5 h-5" strokeWidth={isActive ? 2.4 : 2} />
                    </span>
                    <span className="max-w-full truncate px-0.5">{tr(n.label)}</span>
                  </>
                )}
              </NavLink>
              ),
            )}
          </div>
        </nav>
      )}
    </div>
  );
}
