/**
 * Text the shop sends to people: reminders, entry receipts, statements.
 * Written to read naturally on WhatsApp / SMS. Besides English and Urdu the
 * shop can send Roman Urdu, which is how most people in Pakistan write on
 * WhatsApp.
 */
import { useState } from "react";
import { translate, type TrKey } from "@/lib/tr";
import { formatCurrency, toIntlPhone } from "@/lib/utils";
import type { Settings, Transaction } from "@/types";

export type MsgLang = "en" | "ur" | "roman";
type Vars = Record<string, string | number>;

const ROMAN: Partial<Record<TrKey, string>> = {
  msg_reminder: "Assalam o Alaikum {name},\n{shop} par aap ka baqaya {amount} hai. Meharbani kar ke jaldi ada kar dein. Shukriya!",
  msg_reminder_firm: "Assalam o Alaikum {name},\n{shop} par aap ka baqaya {amount} kaafi din se baqi hai. Guzarish hai ke is hafte ada kar dein. Shukriya!",
  msg_reminder_late: "Assalam o Alaikum {name},\n{shop} par aap ka baqaya {amount} bohat arse se baqi hai. Barah-e-karam jald az jald ada karein, ya hum se baat kar ke koi tareekh tay kar lein. Shukriya!",
  msg_our_shop: "hamari dukaan",
  msg_pay_to: "Aap yahan ada kar sakte hain:",
  msg_entry_udhar: "{date} ko {amount} udhar likha gaya.",
  msg_entry_payment: "{date} ko {amount} wusool huay. Shukriya!",
  msg_entry_return: "{date} ko maal wapas hua: {amount} aap ke khate se kam kiye gaye.",
  msg_total_due: "Kul baqaya: {amount}",
  msg_advance: "Aap ka advance: {amount}",
  msg_all_clear: "Aap ka khata saaf hai.",
  msg_owed_since: "{date} se baqaya hai",
  msg_last_paid: "Aakhri adaigi: {date} ko {amount}",
  msg_recent: "Haal ki entries:",
};

/** A message string in English, Urdu or Roman Urdu. */
export function msg(lang: MsgLang, key: TrKey, vars?: Vars): string {
  if (lang !== "roman") return translate(lang, key, vars);
  const s = ROMAN[key];
  if (!s) return translate("en", key, vars);
  return s.replace(/\{(\w+)\}/g, (_, k: string) => (vars && k in vars ? String(vars[k]) : `{${k}}`));
}

/** Short date the way the message language writes it. */
export function msgDate(lang: MsgLang, iso: string): string {
  return new Date(iso).toLocaleDateString(lang === "ur" ? "ur-PK" : "en-PK", { day: "numeric", month: "short" });
}

const KEY = "bahi:msgLang";
/** The language messages go out in (remembered; starts as the app language). */
export function useMsgLang(appLang: "en" | "ur"): [MsgLang, (l: MsgLang) => void] {
  const [v, setV] = useState<MsgLang>(() => {
    const s = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    return s === "en" || s === "ur" || s === "roman" ? s : appLang;
  });
  return [
    v,
    (l) => {
      setV(l);
      try {
        localStorage.setItem(KEY, l);
      } catch {
        /* private mode */
      }
    },
  ];
}
/** For code outside React (the entry sheet's "send on WhatsApp"). */
export function savedMsgLang(appLang: "en" | "ur"): MsgLang {
  try {
    const s = localStorage.getItem(KEY);
    return s === "en" || s === "ur" || s === "roman" ? s : appLang;
  } catch {
    return appLang;
  }
}

function shopLine(settings: Settings | undefined): string {
  return settings?.shopName?.trim() || "";
}
function payLine(settings: Settings | undefined, lang: MsgLang): string {
  const info = settings?.paymentInfo?.trim();
  return info ? `\n\n${msg(lang, "msg_pay_to")}\n${info}` : "";
}

export interface ReminderDetails {
  owedSince?: string | null;
  lastPayment?: { date: string; amount: number } | null;
  /** Latest entries, newest first: + udhar, − payment. */
  recent?: { date: string; amount: number }[];
}

/**
 * How firm a reminder is: polite for fresh dues, "this week please" once dues
 * are a month old or a promised date has passed, and "please settle or fix a
 * date with us" past three months. Always courteous.
 */
export type ReminderTone = 0 | 1 | 2;
export function reminderTone(owedDays: number, promiseBroken: boolean): ReminderTone {
  if (owedDays > 90) return 2;
  if (owedDays > 30 || promiseBroken) return 1;
  return 0;
}

export function reminderText(lang: MsgLang, settings: Settings | undefined, name: string, balance: number, details?: ReminderDetails, tone: ReminderTone = 0): string {
  const shop = shopLine(settings);
  const key: TrKey = tone === 2 ? "msg_reminder_late" : tone === 1 ? "msg_reminder_firm" : "msg_reminder";
  const lines = [msg(lang, key, { name, amount: formatCurrency(balance), shop: shop || msg(lang, "msg_our_shop") })];
  if (details) {
    const extra: string[] = [];
    if (details.owedSince) extra.push(msg(lang, "msg_owed_since", { date: msgDate(lang, details.owedSince) }));
    if (details.lastPayment) extra.push(msg(lang, "msg_last_paid", { date: msgDate(lang, details.lastPayment.date), amount: formatCurrency(details.lastPayment.amount) }));
    if (details.recent?.length) {
      extra.push(msg(lang, "msg_recent"));
      for (const r of details.recent) extra.push(`${msgDate(lang, r.date)}  ${r.amount > 0 ? "+" : "−"}${formatCurrency(Math.abs(r.amount))}`);
    }
    if (extra.length) lines.push("", ...extra);
  }
  return lines.join("\n") + payLine(settings, lang);
}

export function entryText(lang: MsgLang, settings: Settings | undefined, t: Pick<Transaction, "type" | "amount" | "date">, balanceAfter: number): string {
  const key: TrKey = t.type === "credit" ? "msg_entry_udhar" : t.type === "return" ? "msg_entry_return" : "msg_entry_payment";
  const date = msgDate(lang, t.date);
  const bal =
    balanceAfter > 0
      ? msg(lang, "msg_total_due", { amount: formatCurrency(balanceAfter) })
      : balanceAfter < 0
        ? msg(lang, "msg_advance", { amount: formatCurrency(-balanceAfter) })
        : msg(lang, "msg_all_clear");
  const shop = shopLine(settings);
  return `${shop ? shop + "\n" : ""}${msg(lang, key, { amount: formatCurrency(t.amount), date })}\n${bal}${balanceAfter > 0 ? payLine(settings, lang) : ""}`;
}

export function smsHref(phone: string, text: string): string {
  const intl = toIntlPhone(phone);
  return `sms:${intl ? "+" + intl : ""}?body=${encodeURIComponent(text)}`;
}

const DETAILS_KEY = "bahi:msgDetails";
/** Whether reminders carry dates and recent entries (remembered). */
export function useMsgDetails(): [boolean, (on: boolean) => void] {
  const [v, setV] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DETAILS_KEY) === "1";
    } catch {
      return false;
    }
  });
  return [
    v,
    (on) => {
      setV(on);
      try {
        localStorage.setItem(DETAILS_KEY, on ? "1" : "0");
      } catch {
        /* private mode */
      }
    },
  ];
}
