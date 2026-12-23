import { db, getCustomerBalance, getProductsWithStock, isLowStock } from "./db";
import { translate } from "./tr";
import { formatCurrency, todayLocal } from "./utils";

const ICON = "/icon-192.png";

/** Ask for browser notification permission. */
export async function requestNotificationPermission(): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  try {
    return (await Notification.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

function canNotify(): boolean {
  return typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted";
}

function show(title: string, options: NotificationOptions) {
  try {
    new Notification(title, { icon: ICON, ...options });
  } catch {
    // Android WebView / some browsers only allow notifications via a service worker.
    void navigator.serviceWorker?.ready.then((reg) => reg.showNotification(title, { icon: ICON, ...options })).catch(() => {});
  }
}

/** Show a plain notification (used by cheque reminders). */
export function showNotice(title: string, body: string, tag: string): void {
  if (canNotify()) show(title, { body, tag });
}

/** One notification summarising every low-stock product (uses computed stock). */
export async function checkAndNotifyLowStock(): Promise<void> {
  if (!canNotify()) return;
  const low = (await getProductsWithStock(true)).filter(isLowStock);
  if (low.length === 0) return;

  const body =
    low.length === 1
      ? `${low[0].name}: ${low[0].stock} ${low[0].unit} left (min: ${low[0].minStock})`
      : low
          .slice(0, 4)
          .map((p) => `• ${p.name}: ${p.stock} ${p.unit}`)
          .join("\n") + (low.length > 4 ? `\n+${low.length - 4} more` : "");

  show(`⚠️ Low Stock — Munshi (${low.length} item${low.length > 1 ? "s" : ""})`, {
    body,
    tag: "bahi-low-stock", // replaces the previous one instead of stacking
  });
}

/** Call after a sale/adjustment with the product's new computed stock. */
export function notifyIfNewlyLowStock(productName: string, stock: number, minStock: number, unit: string): void {
  if (!canNotify()) return;
  if (minStock <= 0 || stock > minStock) return;
  show(`⚠️ Low Stock — ${productName}`, {
    body: `${stock} ${unit} remaining (minimum: ${minStock})`,
    tag: `bahi-stock-${productName}`,
    silent: true,
  });
}

const DUE_KEY = "bahi:duesNotified";

/**
 * Once a day: the customers who promised to pay today (or earlier) and still
 * owe. Written in the shop's language.
 */
export async function checkAndNotifyDues(): Promise<void> {
  if (!canNotify()) return;
  const today = todayLocal();
  try {
    if (localStorage.getItem(DUE_KEY) === today) return;
  } catch {
    /* private mode: notify anyway */
  }
  const promised = await db.customers.filter((c) => !!c.promiseDate && c.promiseDate <= today).toArray();
  const due: { name: string; balance: number }[] = [];
  for (const c of promised) {
    const balance = await getCustomerBalance(c.id);
    if (balance > 0) due.push({ name: c.name, balance });
  }
  try {
    localStorage.setItem(DUE_KEY, today);
  } catch {
    /* ignore */
  }
  if (!due.length) return;
  const lang = (await db.settings.get("default").catch(() => undefined))?.language === "ur" ? "ur" : "en";
  due.sort((a, b) => b.balance - a.balance);
  const body = due
    .slice(0, 4)
    .map((d) => `• ${d.name}: ${formatCurrency(d.balance)}`)
    .join("\n") + (due.length > 4 ? `\n+${due.length - 4}` : "");
  show(translate(lang, "notif_due_title", { n: due.length }), { body, tag: "bahi-dues" });
}
