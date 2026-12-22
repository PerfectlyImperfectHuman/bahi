/**
 * settings.ts — the single "default" settings row (device-local, not synced).
 */
import type { Settings } from "@/types";
import { db } from "./schema";
import { setDefaultCurrency } from "@/lib/utils";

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
  setDefaultCurrency(patched.currency);
  return patched;
}

/**
 * The shop's details that every phone of the shop shares through the cloud
 * account (see lib/shopProfile.ts). Everything else in settings belongs to
 * this phone only (lock, printer, language, dark mode, staff mode...).
 */
export const PROFILE_KEYS = ["shopName", "ownerName", "phone", "address", "shopType", "paymentInfo", "receiptFooter", "currency"] as const;
export type ProfileKey = (typeof PROFILE_KEYS)[number];
export type ShopProfile = Partial<Pick<Settings, ProfileKey>>;

/**
 * Save settings. When the shop's shared details change, `profileAt` records
 * when, and the cloud side is told (it uploads them for the shop's other
 * phones). `fromCloud` is for details that came from the cloud: saved as is.
 */
export async function updateSettings(updates: Partial<Settings>, opts: { fromCloud?: boolean } = {}): Promise<Settings> {
  const current = await initSettings();
  const next: Settings = { ...current, ...updates, id: "default" };
  const profileChanged = PROFILE_KEYS.some((k) => k in updates && updates[k] !== current[k]);
  if (profileChanged && !opts.fromCloud) next.profileAt = new Date().toISOString();
  await db.settings.put(next);
  setDefaultCurrency(next.currency);
  if (profileChanged && !opts.fromCloud && typeof window !== "undefined") window.dispatchEvent(new Event("bahi:profile"));
  return next;
}


// ── Forgotten app-lock PIN ────────────────────────────────────────────────────
// The lock protects against casual snooping; forgetting its PIN must never
// cost the shop its data. Without a cloud account to prove ownership, the
// lock can be removed after a waiting period. Unlocking with the right PIN
// in the meantime cancels the request, so the owner notices misuse.

export const LOCK_RESET_DELAY_MS = 48 * 60 * 60 * 1000;

export async function requestLockReset(): Promise<Settings> {
  const s = await initSettings();
  if (s.lockResetRequestedAt) return s;
  return updateSettings({ lockResetRequestedAt: new Date().toISOString() });
}

/** Cancel a pending reset. Returns true if one was pending. */
export async function cancelLockReset(): Promise<boolean> {
  const s = await initSettings();
  if (!s.lockResetRequestedAt) return false;
  await updateSettings({ lockResetRequestedAt: undefined });
  return true;
}

/** Milliseconds until the lock may be removed (0 = now), or null if no request. */
export function lockResetRemainingMs(s: Pick<Settings, "lockResetRequestedAt">, now = Date.now()): number | null {
  if (!s.lockResetRequestedAt) return null;
  const at = Date.parse(s.lockResetRequestedAt);
  if (!Number.isFinite(at)) return 0;
  // A request "from the future" means the clock was moved back — restart it.
  if (at > now + 60_000) return LOCK_RESET_DELAY_MS;
  return Math.max(0, at + LOCK_RESET_DELAY_MS - now);
}

/** Turn the app lock off (after the waiting period or an account-PIN check). */
export async function removeAppLock(): Promise<Settings> {
  return updateSettings({ pinEnabled: false, pinCode: "", lockResetRequestedAt: undefined });
}
