/**
 * nativeBack.ts — the Android back button inside the app (Capacitor only).
 *
 * Order: close the open sheet (keeps what was typed on the screen below) →
 * go back a screen → on a main tab, send the app to the background instead of
 * closing it (so an unlocked shop doesn't restart from the splash).
 */
import { Capacitor } from "@capacitor/core";
import { closeTopSheet } from "@/ui/Sheet";

const MAIN_TABS = new Set(["/", "/day", "/items", "/bill", "/more"]);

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
    if (canGoBack && !MAIN_TABS.has(window.location.pathname)) window.history.back();
    else void App.minimizeApp();
  });
}
