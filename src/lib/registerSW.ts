/**
 * registerSW.ts — Service worker registration
 *
 * Skips SW registration when running inside Capacitor WebView.
 * In Capacitor, there is no network layer to intercept — the WebView
 * loads files directly from the app bundle. A SW in Capacitor can
 * actually BREAK Firebase by intercepting its internal fetch calls.
 *
 * Call this once from main.tsx BEFORE rendering the app.
 */

import { toast } from "sonner";
import { translate } from "./tr";

function isCapacitor(): boolean {
  return (
    typeof window !== "undefined" &&
    // Capacitor sets this on the window object
    !!(window as any).Capacitor?.isNativePlatform?.()
  );
}

export function registerServiceWorker(): void {
  // Never register SW inside Capacitor — it breaks Firebase networking
  if (isCapacitor()) {
    // Unregister any previously installed SWs (cleanup)
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        registrations.forEach((reg) => reg.unregister());
      });
    }
    return;
  }

  if (!("serviceWorker" in navigator)) return;

  // A new version was downloaded in the background: offer to switch now.
  navigator.serviceWorker.addEventListener("message", (e) => {
    if ((e.data as { type?: string } | null)?.type !== "bahi-update-ready") return;
    const lang = document.documentElement.lang === "ur" ? "ur" : "en";
    toast(translate(lang, "update_ready"), {
      id: "bahi-update",
      duration: Infinity,
      action: { label: translate(lang, "reload"), onClick: () => window.location.reload() },
    });
  });

  // Register only in production (not dev hot-reload)
  if (import.meta.env.PROD) {
    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register("/sw-firebase-passthrough.js", { scope: "/" })
        .catch((err) => {
          console.warn("[SW] Registration failed:", err);
        });
    });
  }
}
