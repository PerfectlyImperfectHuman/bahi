/**
 * settings.ts — the single "default" settings row (device-local, not synced).
 */
import type { Settings } from "@/types";
import { db } from "./schema";

// ── Settings ─────────────────────────────────────────────────────────────────

export const DEFAULT_SETTINGS: Settings = {
  id: "default",
  currency: "Rs.",
  shopName: "My Shop",
  ownerName: "",
  phone: "",
  address: "",
  autoBackup: true,
  darkMode: false,
  language: "en",
  taxRate: 0,
  receiptFooter: "Thank you for your business!",
  shopType: "",
  printerWidth: "58mm",
  pinEnabled: false,
  pinCode: "",
};

/** Load settings, creating or repairing the row if needed. Never throws away data. */
export async function initSettings(): Promise<Settings> {
  const existing = await db.settings.get("default");
  if (!existing) {
    await db.settings.put(DEFAULT_SETTINGS);
    return { ...DEFAULT_SETTINGS };
  }
  const ex = existing as Partial<Settings>;
  const pinCode = typeof ex.pinCode === "string" && /^\d{4}$/.test(ex.pinCode) ? ex.pinCode : "";
  const patched: Settings = {
    ...DEFAULT_SETTINGS,
    ...existing,
    language: existing.language === "ur" ? "ur" : "en",
    printerWidth: existing.printerWidth === "80mm" ? "80mm" : "58mm",
    pinCode,
    // A PIN lock without a valid PIN would lock the user out — disable it.
    pinEnabled: ex.pinEnabled === true && pinCode !== "",
    taxRate: Number.isFinite(Number(existing.taxRate)) ? Math.min(100, Math.max(0, Number(existing.taxRate))) : 0,
    shopType: existing.shopType === "kiryana" ? "simple" : existing.shopType ?? "",
  };
  if (JSON.stringify(patched) !== JSON.stringify(existing)) {
    await db.settings.put(patched);
  }
  return patched;
}

export async function updateSettings(updates: Partial<Settings>): Promise<Settings> {
  const current = await initSettings();
  const next: Settings = { ...current, ...updates, id: "default" };
  await db.settings.put(next);
  return next;
}

