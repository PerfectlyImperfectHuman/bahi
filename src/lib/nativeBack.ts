/**
 * nativeBack.ts — the Android back button inside the app (Capacitor only).
 *
 * Order: close the camera / dialog / sheet on top → go back to the screen the
 * person came from (tabs included) → on the Khata home with nowhere to go
 * back to, send the app to the background instead of closing it (so an
 * unlocked shop doesn't restart from the splash).
 */
import { Capacitor } from "@capacitor/core";
import { closeTopSheet } from "@/ui/Sheet";


export async function installNativeBackButton(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const { App } = await import("@capacitor/app");
  await App.addListener("backButton", ({ canGoBack }) => {
    // The camera scanner sits above everything and closes on Escape.
    // (Search boxes marked data-scanner="accept" are not the camera.)
    if (document.querySelector('[data-scanner]:not([data-scanner="accept"])')) {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      return;
    }
    // Radix dialogs (confirmations) handle Escape themselves.
    const dialog = document.querySelector('[role="alertdialog"][data-state="open"], [role="dialog"][data-state="open"]');
    if (dialog) {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return;
    }
    if (closeTopSheet()) return;
    const home = window.location.pathname === "/";
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (canGoBack && idx > 0) window.history.back();
    else if (!home) {
      // Opened straight on a screen (e.g. from a reminder): Back goes to the
      // Khata home inside the app, without reloading it.
      window.history.replaceState({ usr: null, key: "home", idx: 0 }, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
    }
    else void App.minimizeApp();
  });
}
