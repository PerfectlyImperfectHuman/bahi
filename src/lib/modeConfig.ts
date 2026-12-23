/**
 * modeConfig.ts — the three app levels and what each one shows.
 *
 *   Simple   : Khata (customers + suppliers), Roznamcha, reminders
 *   Advanced : + Maal (items, stock, barcode) and Bill (itemised receipts)
 *   Pro      : + Reports, Cheques, Kist (installments), sales tax on bills,
 *              and every tool in PRO_FEATURES below
 *
 * Every gated screen is listed ONCE in ROUTE_LEVEL; navigation and the route
 * guard both read it, so a screen can never be reachable but hidden (or the
 * other way round).
 */
import { BookOpenText, CalendarDays, Package, Menu, ScanLine } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { TrKey } from "@/lib/tr";

export const MODE_RANK = {
  simple: 0,
  advanced: 1,
  pro: 2,
} as const;

export type AppMode = keyof typeof MODE_RANK;

/** True when `mode` includes features that need at least `minMode`. */
export function modeIncludes(mode: AppMode, minMode: AppMode): boolean {
  return MODE_RANK[mode] >= MODE_RANK[minMode];
}

/**
 * Tools that only Pro shows. Every new tool is ONE entry here; screens ask
 * `hasFeature(mode, "…")` (or the useFeature hook), never compare levels
 * themselves, so Simple and Advanced stay exactly as they are.
 */
export const PRO_FEATURES = [
  "reports",
  "cheques",
  "kist",
  "tax",
  "chequeReminders",
  "voice",
  "customerLink",
  "btPrint",
  "staff",
  "branches",
  "reorder",
  "wholesale",
  "packs",
  "batches",
  "serials",
  "fbr",
] as const;
export type ProFeature = (typeof PRO_FEATURES)[number];

/** Tools that Advanced already shows (and so Pro too). */
export const ADVANCED_FEATURES = ["committee"] as const;
export type Feature = ProFeature | (typeof ADVANCED_FEATURES)[number];

/** True when this level shows the given tool. */
export function hasFeature(mode: AppMode, feature: Feature): boolean {
  return modeIncludes(mode, (ADVANCED_FEATURES as readonly string[]).includes(feature) ? "advanced" : "pro");
}

/** The least level each gated screen needs (first path segment). */
export const ROUTE_LEVEL: Record<string, AppMode> = {
  items: "advanced",
  bill: "advanced",
  reports: "pro",
  cheques: "pro",
  reorder: "pro",
  "stock-watch": "pro",
  staff: "pro",
};

/** True if the given pathname may be opened at this level. */
export function isRouteAllowed(pathname: string, mode: AppMode): boolean {
  const first = pathname.replace(/^\//, "").split("/")[0];
  const need = ROUTE_LEVEL[first];
  return !need || modeIncludes(mode, need);
}

export interface NavItem {
  key: string;
  to: string;
  icon: LucideIcon;
  label: TrKey;
  minMode: AppMode;
  /** The one action-first place (Bill): drawn as the raised centre button on phones. */
  primary?: boolean;
}

/**
 * The places. Simple shows three (no Bill, no Maal). From Advanced the Bill
 * sits in the middle of the bar: billing is what a counter does all day.
 */
export const NAV: NavItem[] = [
  { key: "khata", to: "/", icon: BookOpenText, label: "nav_khata", minMode: "simple" },
  { key: "day", to: "/day", icon: CalendarDays, label: "nav_day", minMode: "simple" },
  { key: "bill", to: "/bill", icon: ScanLine, label: "nav_bill", minMode: "advanced", primary: true },
  { key: "items", to: "/items", icon: Package, label: "nav_items", minMode: "advanced" },
  { key: "more", to: "/more", icon: Menu, label: "nav_more", minMode: "simple" },
];

export function navFor(mode: AppMode): NavItem[] {
  return NAV.filter((n) => modeIncludes(mode, n.minMode));
}

/** Copy for the level picker (first run and More → App level). [en, ur]. */
export const MODE_INFO: Record<AppMode, { label: [string, string]; who: [string, string]; adds: [string, string][] }> = {
  simple: {
    label: ["Simple", "سادہ"],
    who: ["Chai stall · fruit vendor · small kiryana", "چائے کا ہوٹل · پھل فروش · چھوٹی کریانہ"],
    adds: [
      ["Customer and supplier khata", "گاہک اور سپلائر کا کھاتہ"],
      ["Roznamcha: daily cash and expenses", "روزنامچہ: روز کا نقد اور خرچے"],
      ["WhatsApp reminders", "واٹس ایپ یاد دہانی"],
    ],
  },
  advanced: {
    label: ["Advanced", "ایڈوانس"],
    who: ["Kiryana · general store · bakery", "کریانہ · جنرل اسٹور · بیکری"],
    adds: [
      ["Everything in Simple", "سادہ کی ہر چیز"],
      ["Items and stock, barcode scan", "مال اور اسٹاک، بارکوڈ"],
      ["Bills with receipts and printing", "رسید والے بل اور پرنٹ"],
    ],
  },
  pro: {
    label: ["Pro", "پرو"],
    who: ["Pharmacy · electronics · wholesale", "فارمیسی · الیکٹرانکس · ہول سیل"],
    adds: [
      ["Everything in Advanced", "ایڈوانس کی ہر چیز"],
      ["Profit reports", "منافع کی رپورٹ"],
      ["Cheques with reminders, kist, sales tax, FBR", "چیک اور یاد دہانی، قسطیں، سیلز ٹیکس، FBR"],
      ["Wholesale prices, cartons, expiry, IMEI", "ہول سیل ریٹ، کارٹن، ایکسپائری، IMEI"],
      ["Staff, branches, Bluetooth printer, voice entry", "اسٹاف، برانچیں، بلوٹوتھ پرنٹر، بول کر اندراج"],
    ],
  },
};

/**
 * Normalises legacy / raw shopType values to an AppMode.
 * "kiryana" → "simple" (v1), "" → "simple" (fresh install).
 */
export function normaliseMode(raw: string | undefined | null): AppMode {
  if (raw === "pro" || raw === "advanced") return raw;
  return "simple";
}
