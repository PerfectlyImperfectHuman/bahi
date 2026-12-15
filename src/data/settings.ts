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
  modeScheme: 2,
};

/** Current meaning of `shopType`: simple < advanced < pro. */
export const MODE_SCHEME = 2;

/**
 * Convert a settings row written under the old tier order (simple < pro <
 * advanced) to the current one (simple < advanced < pro) so each shop keeps
 * exactly the features it had: old "pro" (middle) → "advanced", old
 * "advanced" (top) → "pro". Rows already on scheme 2 are returned unchanged,
 * so running this twice never swaps back.
 */
export function migrateModeScheme<T extends Partial<Settings>>(s: T): T {
  if (s.modeScheme === MODE_SCHEME) return s;
  let shopType = s.shopType === "kiryana" ? "simple" : s.shopType;
  if (shopType === "pro") shopType = "advanced";
  else if (shopType === "advanced") shopType = "pro";
  return { ...s, shopType, modeScheme: MODE_SCHEME };
}

/** Load settings, creating or repairing the row if needed. Never throws away data. */
export async function initSettings(): Promise<Settings> {
  const existing = await db.settings.get("default");
  if (!existing) {
    await db.settings.put(DEFAULT_SETTINGS);
    return { ...DEFAULT_SETTINGS };
  }
  const ex = migrateModeScheme(existing as Partial<Settings>);
  const pinCode = typeof ex.pinCode === "string" && /^\d{4}$/.test(ex.pinCode) ? ex.pinCode : "";
  const patched: Settings = {
    ...DEFAULT_SETTINGS,
    ...(ex as Settings),
    language: existing.language === "ur" ? "ur" : "en",
    printerWidth: existing.printerWidth === "80mm" ? "80mm" : "58mm",
    pinCode,
    // A PIN lock without a valid PIN would lock the user out — disable it.
    pinEnabled: ex.pinEnabled === true && pinCode !== "",
    taxRate: Number.isFinite(Number(existing.taxRate)) ? Math.min(100, Math.max(0, Number(existing.taxRate))) : 0,
    shopType: ex.shopType === "kiryana" ? "simple" : ex.shopType ?? "",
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

