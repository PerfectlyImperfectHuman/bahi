import { getProductsWithStock, isLowStock } from "./db";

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

  show(`⚠️ Low Stock — Bahi (${low.length} item${low.length > 1 ? "s" : ""})`, {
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
