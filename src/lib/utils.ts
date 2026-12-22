import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// ─── Money ────────────────────────────────────────────────────────────────────
//
// Amounts are stored as plain numbers (rupees). Every amount that is computed
// (tax, discounts, installments, totals) is rounded to 2 decimals with
// roundMoney() so floating-point noise (0.1 + 0.2 = 0.30000000000000004) never
// reaches the database or a printed receipt.

/** Largest amount a single entry may have. Guards against typos like 10000000000. */
export const MAX_AMOUNT = 1_000_000_000;

export function roundMoney(n: number): number {
  if (!Number.isFinite(n)) return 0;
  // Number.EPSILON nudges values like 1.005 to round correctly.
  return Math.round((n + Math.sign(n) * Number.EPSILON) * 100) / 100;
}

/** Sum a list of amounts without accumulating floating-point error. */
export function sumMoney(values: Iterable<number>): number {
  let cents = 0;
  for (const v of values) cents += Math.round((Number(v) || 0) * 100);
  return cents / 100;
}

/**
 * Parse a user-typed amount. Returns null when the input is not a valid,
 * positive, finite amount (or exceeds MAX_AMOUNT). Accepts "1,500" and " 200 ".
 */
/**
 * Urdu (۰-۹) and Arabic (٠-٩) digits and separators as plain 0-9 . , —
 * an Urdu keyboard types these, and a number should mean the same either way.
 */
export function latinDigits(s: string): string {
  return s
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/٫/g, ".")
    .replace(/[٬،]/g, ",");
}

/** What a number box keeps of what was typed: digits (Urdu ones too) and one dot. */
export function digitsOnly(v: string): string {
  return latinDigits(v).replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");
}

/**
 * A number from a spreadsheet cell, the way Pakistani files write them:
 * "Rs. 1,200", "1200/-", "PKR 1200", "۱۲۰۰", "(500)" for minus 500.
 * null when the cell holds no clear number (so it is never read as 0 by mistake).
 */
export function csvNumber(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  let t = latinDigits(String(raw)).trim().toLowerCase();
  if (!t) return null;
  t = t.replace(/^(rs\.?|pkr|rupees?)\s*/, "").replace(/\s*(rs\.?|pkr|rupees?|روپے|\/-|=\/?-)\s*$/, "").replace(/روپے/g, "");
  const neg = /^\(.*\)$/.test(t);
  t = t.replace(/[()\s,]/g, "");
  if (!/^-?\d+(\.\d+)?$|^-?\.\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

/** A spreadsheet header as a plain key: "Price (Rs)" → "price", "Qty." → "qty". */
export function headerKey(h: string): string {
  return String(h ?? "")
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/^"|"$/g, "")
    .toLowerCase()
    .replace(/\((rs\.?|pkr|kg|pcs|%)\)|\[(rs\.?|pkr)\]/g, "")
    .replace(/[()[\]:.#*]/g, " ")
    .replace(/[_\s]+/g, " ")
    .trim();
}

export function parseAmount(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const s = latinDigits(String(raw)).replace(/,/g, "").trim();
  if (s === "" || !/^\d*\.?\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0 || n > MAX_AMOUNT) return null;
  return roundMoney(n);
}

/** Like parseAmount but allows 0 and returns 0 for empty input. For optional fields. */
export function parseNonNegative(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return 0;
  const s = latinDigits(String(raw)).replace(/,/g, "").trim();
  if (s === "") return 0;
  if (!/^\d*\.?\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > MAX_AMOUNT) return null;
  return roundMoney(n);
}

// The shop's currency symbol (Settings → currency). Set by the settings layer
// whenever settings load or change, so every amount on screen uses it.
let defaultCurrency = "Rs.";
export function setDefaultCurrency(symbol: string | undefined): void {
  defaultCurrency = (symbol ?? "").trim().slice(0, 10) || "Rs.";
}
export function getDefaultCurrency(): string {
  return defaultCurrency;
}

/**
 * Amount WITHOUT sign — callers show direction with words/colours
 * ("baqi" / "advance"). Use formatSignedCurrency where a minus matters.
 */
export function formatCurrency(amount: number, currency = defaultCurrency): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `${currency} ${Math.abs(roundMoney(safe)).toLocaleString("en-PK", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

/** Amount with a leading minus when negative (e.g. closing cash, losses). */
export function formatSignedCurrency(amount: number, currency = defaultCurrency): string {
  const safe = Number.isFinite(amount) ? roundMoney(amount) : 0;
  return `${safe < 0 ? "−" : ""}${formatCurrency(safe, currency)}`;
}

/** Plain number formatting for receipts (no currency, keeps sign). */
export function formatNumber(n: number): string {
  return roundMoney(n).toLocaleString("en-PK", { maximumFractionDigits: 2 });
}

// ─── Dates ────────────────────────────────────────────────────────────────────
//
// IMPORTANT: never use `date.toISOString().split("T")[0]` to get "today".
// toISOString() is UTC; Pakistan is UTC+5, so between 00:00 and 05:00 local
// time it returns *yesterday*. Likewise `new Date("2025-01-31")` is parsed as
// UTC midnight, not local midnight. Always go through these helpers.

const pad = (n: number) => String(n).padStart(2, "0");

/** Local calendar date as YYYY-MM-DD (for <input type="date">). */
export function toLocalDateInput(d: Date | string = new Date()): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function todayLocal(): string {
  return toLocalDateInput(new Date());
}

/** Parse YYYY-MM-DD as LOCAL midnight. Returns Invalid Date on bad input. */
export function parseLocalDate(ymd: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return new Date(NaN);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
}

export function startOfLocalDay(ymd: string): Date {
  return parseLocalDate(ymd);
}

export function endOfLocalDay(ymd: string): Date {
  const d = parseLocalDate(ymd);
  d.setHours(23, 59, 59, 999);
  return d;
}

/**
 * Convert a date picked in a form to the ISO timestamp we store.
 * If the picked day is today, the current time is used (keeps entries in the
 * order they were made). For past days the current time-of-day is kept so that
 * several back-dated entries still sort in entry order.
 */
export function dateInputToISO(ymd: string, now: Date = new Date()): string {
  const d = parseLocalDate(ymd);
  if (Number.isNaN(d.getTime())) return now.toISOString();
  d.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
  return d.toISOString();
}

/** Shift a YYYY-MM-DD string by whole days (local calendar). */
export function addDaysLocal(ymd: string, days: number): string {
  const d = parseLocalDate(ymd);
  d.setDate(d.getDate() + days);
  return toLocalDateInput(d);
}

/**
 * Add calendar months, clamping to the end of the month
 * (Jan 31 + 1 month = Feb 28/29, not Mar 3).
 */
export function addMonthsClamped(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d;
}

export function isWithin(dateIso: string, start: Date, end: Date): boolean {
  const t = new Date(dateIso).getTime();
  return t >= start.getTime() && t <= end.getTime();
}

export function formatDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" });
}

export function formatDateTime(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-PK", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Compare two records chronologically: by `date`, then by `createdAt`. */
export function byDateAsc<T extends { date: string; createdAt?: string }>(a: T, b: T): number {
  const d = new Date(a.date).getTime() - new Date(b.date).getTime();
  if (d !== 0) return d;
  return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
}

export function byDateDesc<T extends { date: string; createdAt?: string }>(a: T, b: T): number {
  return byDateAsc(b, a);
}

export function generateId(): string {
  return crypto.randomUUID();
}

export function getGreetingKey(): "good_morning" | "good_afternoon" | "good_evening" {
  const hour = new Date().getHours();
  if (hour < 12) return "good_morning";
  if (hour < 17) return "good_afternoon";
  return "good_evening";
}

export function isToday(date: string): boolean {
  return new Date(date).toDateString() === new Date().toDateString();
}

export function daysAgo(date: string): number {
  const d = new Date(date);
  const now = new Date();
  return Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
}

// ─── Phone / WhatsApp ─────────────────────────────────────────────────────────

/**
 * A phone number as WhatsApp and SMS need it: country code and number,
 * digits only ("923001234567"). Pakistani numbers in any usual form
 * (0300-1234567, 300 1234567, +92 300…, +92 0300…, 0092…) and foreign
 * numbers written with + or 00 (Gulf relatives: +971 50…). Only the first
 * number is used when a box holds two ("0300… / 0321…"). null when it is
 * not a usable number.
 */
export function toIntlPhone(phone: string): string | null {
  const first = latinDigits(phone ?? "").split(/[/,;\n]|\bor\b|\bya\b/i)[0].trim();
  const intl = /^\s*(\+|00)/.test(first);
  let d = first.replace(/\D/g, "");
  if (first.trim().startsWith("00")) d = d.slice(2);
  if (!d) return null;
  if (intl) {
    if (d.startsWith("920")) d = "92" + d.slice(3); // +92 0300… → 92300…
    return d.length >= 8 && d.length <= 15 ? d : null;
  }
  if (d.startsWith("920") && d.length === 13) return "92" + d.slice(3);
  if (d.startsWith("92") && d.length === 12) return d;
  if (d.startsWith("0") && d.length === 11) return "92" + d.slice(1);
  if (d.startsWith("3") && d.length === 10) return "92" + d;
  // Landlines (042-1234567 …): country code + area code + number.
  if (d.startsWith("0") && d.length >= 9 && d.length <= 11) return "92" + d.slice(1);
  return null;
}

/** Open a WhatsApp share link. No usable phone → WhatsApp asks whom to send it to. */
export function shareOnWhatsApp(text: string, phone?: string) {
  const intl = phone ? toIntlPhone(phone) : null;
  const base = intl ? `https://wa.me/${intl}` : "https://wa.me/";
  window.open(`${base}?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
}

/** Trigger a browser download of a text blob. */
export function downloadText(filename: string, text: string, mime = "application/json") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke later — revoking synchronously can cancel the download on some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Name order for lists: one shared collator is many times faster than
 * localeCompare on every comparison, and sorts "item 2" before "item 10".
 */
const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export const byName = (a: string, b: string) => nameCollator.compare(a, b);
