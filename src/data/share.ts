/**
 * share.ts — Pro: a link a customer opens to see their own balance.
 *
 * The shop publishes ONE small, read-only page per customer to the cloud
 * (shared/{token}): shop name and phone, the customer's name, the balance and
 * the last 30 entries of their khata. Nothing else of the shop goes there.
 * The token is 128 random bits, so links cannot be guessed, and the shop can
 * stop a link at any time (the page is deleted).
 *
 * This file only builds the page's content (pure, tested). Sending it is in
 * lib/shareCloud.ts (needs Firebase).
 */
import type { Customer, Settings, Transaction } from "@/types";
import { customerDelta } from "./ledger";
import { toLocalDateInput } from "@/lib/utils";

export interface SharedEntry {
  /** YYYY-MM-DD */
  d: string;
  /** u = udhar (they owe more), p = paid, r = goods returned to khata, o = old balance */
  t: "u" | "p" | "r" | "o";
  a: number;
  /** Short note (bill number, items) */
  n: string;
}

export interface SharedPage {
  v: 1;
  shop: string;
  shopPhone: string;
  name: string;
  /** + customer owes the shop, − shop owes them (advance) */
  balance: number;
  lang: "en" | "ur";
  payInfo: string;
  entries: SharedEntry[];
}

export const SHARE_MAX_ENTRIES = 30;
export const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** 128 random bits, URL-safe. */
export function newShareToken(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const cut = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export function buildSharedPage(customer: Pick<Customer, "name">, txns: Transaction[], settings: Pick<Settings, "shopName" | "phone" | "paymentInfo"> | undefined, lang: "en" | "ur"): SharedPage {
  const mine = txns.filter((t) => customerDelta(t) !== 0).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  let cents = 0;
  for (const t of mine) cents += Math.round(customerDelta(t) * 100);
  const entries: SharedEntry[] = mine.slice(-SHARE_MAX_ENTRIES).map((t) => {
    const kind: SharedEntry["t"] = t.opening ? "o" : t.type === "credit" ? "u" : t.type === "payment" ? "p" : "r";
    const items = t.items?.length ? t.items.map((i) => i.name).join(", ") : "";
    const note = [t.receiptNo, items || t.description].filter(Boolean).join(" · ");
    return { d: toLocalDateInput(t.date), t: kind, a: Math.abs(customerDelta(t)), n: cut(note, 60) };
  });
  return {
    v: 1,
    shop: cut(settings?.shopName, 80),
    shopPhone: cut(settings?.phone, 20),
    name: cut(customer.name, 80),
    balance: cents / 100,
    lang,
    payInfo: cut(settings?.paymentInfo, 300),
    entries,
  };
}

/** A short fingerprint, so the page is only re-sent when something on it changed. */
export function pageSignature(p: SharedPage): string {
  const s = JSON.stringify(p);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return `${s.length}:${h >>> 0}`;
}

/** Where links point. On the web: this site; in the phone app: the public site. */
export function shareBaseUrl(): string {
  const env = (import.meta.env.VITE_PUBLIC_URL as string | undefined)?.replace(/\/+$/, "");
  if (env) return env;
  const native = !!(globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();
  const origin = typeof location !== "undefined" ? location.origin : "";
  if (!native && /^https:\/\//.test(origin) && !/localhost|127\.0\.0\.1/.test(origin)) return origin;
  return "https://shop-management-software.vercel.app";
}

export const shareUrl = (token: string) => `${shareBaseUrl()}/s/${token}`;
