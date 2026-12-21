/**
 * Text the shop sends to people: reminders, entry receipts, statements.
 * Written to read naturally on WhatsApp / SMS in the shop's language.
 */
import { translate, type TrKey } from "@/lib/tr";
import { formatCurrency, toIntlPhone } from "@/lib/utils";
import type { Settings, Transaction } from "@/types";

type Lang = "en" | "ur";

function shopLine(settings: Settings | undefined): string {
  return settings?.shopName?.trim() || "";
}
function payLine(settings: Settings | undefined, lang: Lang): string {
  const info = settings?.paymentInfo?.trim();
  return info ? `\n\n${translate(lang, "msg_pay_to")}\n${info}` : "";
}

export function reminderText(lang: Lang, settings: Settings | undefined, name: string, balance: number): string {
  const shop = shopLine(settings);
  return (
    translate(lang, "msg_reminder", { name, amount: formatCurrency(balance), shop: shop || translate(lang, "msg_our_shop") }) +
    payLine(settings, lang)
  );
}

export function entryText(
  lang: Lang,
  settings: Settings | undefined,
  t: Pick<Transaction, "type" | "amount" | "date">,
  balanceAfter: number,
): string {
  const key: TrKey = t.type === "credit" ? "msg_entry_udhar" : t.type === "return" ? "msg_entry_return" : "msg_entry_payment";
  const date = new Date(t.date).toLocaleDateString(lang === "ur" ? "ur-PK" : "en-PK", { day: "numeric", month: "short" });
  const bal =
    balanceAfter > 0
      ? translate(lang, "msg_total_due", { amount: formatCurrency(balanceAfter) })
      : balanceAfter < 0
        ? translate(lang, "msg_advance", { amount: formatCurrency(-balanceAfter) })
        : translate(lang, "msg_all_clear");
  const shop = shopLine(settings);
  return `${shop ? shop + "\n" : ""}${translate(lang, key, { amount: formatCurrency(t.amount), date })}\n${bal}${
    balanceAfter > 0 ? payLine(settings, lang) : ""
  }`;
}

export function smsHref(phone: string, text: string): string {
  return `sms:+${toIntlPhone(phone)}?body=${encodeURIComponent(text)}`;
}
