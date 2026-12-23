/**
 * Local error log for support. Keeps the last 50 errors on this phone only
 * (localStorage), so when a shopkeeper reports "something went wrong" they
 * can send a diagnostics text. Holds error messages and app details — never
 * shop data (no names, amounts or phone numbers are logged on purpose).
 */
import { SYNC_PROTOCOL } from "./appVersion";

const KEY = "bahi_error_log";
const MAX_ENTRIES = 50;
const MAX_LEN = 600;

export interface ErrorEntry {
  at: string;
  where: string;
  message: string;
}

function read(): ErrorEntry[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function logError(where: string, err: unknown): void {
  try {
    const message =
      err instanceof Error ? `${err.name}: ${err.message}\n${err.stack ?? ""}` : typeof err === "string" ? err : JSON.stringify(err);
    const list = read();
    list.push({ at: new Date().toISOString(), where, message: String(message).slice(0, MAX_LEN) });
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX_ENTRIES)));
  } catch {
    /* storage full / private mode — logging must never break the app */
  }
}

export function getErrorLog(): ErrorEntry[] {
  return read();
}

export function clearErrorLog(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

let installed = false;
/** Records uncaught errors and unhandled promise rejections. Call once at start. */
export function installErrorLog(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (e) => logError("window", e.error ?? e.message));
  window.addEventListener("unhandledrejection", (e) => logError("promise", e.reason));
}

/** Plain-text report for WhatsApp/email to support. */
export function diagnosticsText(extra: Record<string, string | number | boolean | null> = {}): string {
  const lines = [
    "Munshi diagnostics",
    `time: ${new Date().toISOString()}`,
    `build: ${import.meta.env.MODE} · protocol ${SYNC_PROTOCOL}`,
    `device: ${typeof navigator !== "undefined" ? navigator.userAgent : "?"}`,
    `online: ${typeof navigator !== "undefined" ? navigator.onLine : "?"}`,
    ...Object.entries(extra).map(([k, v]) => `${k}: ${v}`),
    "",
    "recent errors:",
    ...read()
      .slice(-20)
      .reverse()
      .map((e) => `- ${e.at} [${e.where}] ${e.message.split("\n")[0]}`),
  ];
  return lines.join("\n");
}
