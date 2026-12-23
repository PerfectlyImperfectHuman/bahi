/**
 * reminders.ts — cheque reminders before the date on the cheque (Pro), and on
 * the morning a customer promised to pay, a supplier is to be paid, or a kist
 * falls due.
 *
 * Android app: real phone notifications are scheduled ahead of time with the
 * local-notifications plugin, so they arrive even when Bahi is closed:
 *   - N days before the date (the shop picks N: 0–7, default 1), and
 *   - on the morning of the date itself.
 * The whole set is rebuilt whenever a cheque changes and when the app opens,
 * so a cleared or deleted cheque never rings.
 *
 * Browser: a web page cannot wake itself up, so when Bahi is opened (once a
 * day) one notification lists the cheques that are due within N days.
 *
 * In both, the Cheques row in More and the Khata home show the same list.
 */
import type { Cheque, Settings } from "@/types";
import { db } from "@/data/schema";
import { customerBalanceOf, supplierBalanceOf } from "@/data/ledger";
import { onLocalChange } from "@/data/core";
import { normaliseMode, hasFeature } from "./modeConfig";
import { translate } from "./tr";

type Lang = "en" | "ur";
import { addDaysLocal, formatCurrency, toLocalDateInput, todayLocal } from "./utils";

export const DEFAULT_REMIND_DAYS = 1;
export const DEFAULT_REMIND_HOUR = 9;

/** The days ahead a shop is reminded (0 = only on the day). */
export function remindDaysOf(s: Pick<Settings, "chequeRemindDays"> | undefined | null): number {
  const n = Number(s?.chequeRemindDays);
  return Number.isInteger(n) && n >= 0 && n <= 7 ? n : DEFAULT_REMIND_DAYS;
}

export function remindHourOf(s: Pick<Settings, "remindHour"> | undefined | null): number {
  const n = Number(s?.remindHour);
  return Number.isInteger(n) && n >= 5 && n <= 22 ? n : DEFAULT_REMIND_HOUR;
}

export interface ChequeAlert {
  cheque: Cheque;
  /** Days from today to the cheque date (negative = date has passed). */
  days: number;
}

const ymdOf = (c: Cheque) => toLocalDateInput(c.chequeDate);

/**
 * Open cheques that need a thought now: a received cheque that can go to the
 * bank (date reached, or within `days`), an issued one whose money must be in
 * the bank by then. Late ones first, then by date.
 */
export function chequesNeedingAction(cheques: Cheque[], today: string, days: number): ChequeAlert[] {
  const until = addDaysLocal(today, days);
  return cheques
    .filter((c) => c.status === "pending" && ymdOf(c) <= until)
    .map((c) => ({ cheque: c, days: dayDiff(today, ymdOf(c)) }))
    .sort((a, b) => a.days - b.days || b.cheque.amount - a.cheque.amount);
}

function dayDiff(a: string, b: string): number {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

/** One line of a reminder, in the shop's language. */
export function alertLine(lang: Lang, a: ChequeAlert): string {
  const c = a.cheque;
  const when =
    a.days === 0 ? translate(lang, "today") : a.days > 0 ? translate(lang, "in_days", { n: a.days }) : translate(lang, "chq_days_past", { n: -a.days });
  return `${c.partyName} · ${formatCurrency(c.amount)} · ${when}`;
}

// ── Native scheduling ────────────────────────────────────────────────────────

const isNative = () => !!(globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

/** Notification ids 700000–799999 belong to cheques; nothing else uses them. */
const ID_BASE = 700_000;
const SCHEDULED_KEY = "bahi:chequeNotifIds";

function stableId(chequeId: string, slot: 0 | 1): number {
  let h = 0;
  for (let i = 0; i < chequeId.length; i++) h = (h * 31 + chequeId.charCodeAt(i)) | 0;
  return ID_BASE + ((Math.abs(h) % 49_999) * 2 + slot);
}

/** At `hour` on local day `ymd`. */
function atLocal(ymd: string, hour: number): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d, hour, 0, 0, 0);
}

export interface PlannedNotice {
  id: number;
  at: Date;
  title: string;
  body: string;
  /** Screen a tap opens. */
  route: string;
  chequeId?: string;
}

export interface DueDate {
  kind: "c" | "s";
  id: string;
  name: string;
  /** YYYY-MM-DD */
  date: string;
  /** What is owed now (customer → shop, or shop → supplier). */
  owed: number;
}
export interface KistDue {
  id: string;
  customerId: string;
  name: string;
  dueDate: string;
  amount: number;
  no: number;
}

/** Ids 800000–899999: promises and kists. */
function dueId(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return 800_000 + (Math.abs(h) % 99_999);
}

/**
 * On the morning of each promise date and kist due date still ahead: who, and
 * how much. A promise with nothing owed any more doesn't ring.
 */
export function planDueNotices(promises: DueDate[], kists: KistDue[], now: Date, hour: number, lang: Lang): PlannedNotice[] {
  const out: PlannedNotice[] = [];
  for (const p of promises) {
    if (!(p.owed > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(p.date)) continue;
    const at = atLocal(p.date, hour);
    if (at.getTime() <= now.getTime()) continue;
    const vars = { name: p.name, amount: formatCurrency(p.owed) };
    out.push({
      id: dueId(`${p.kind}:${p.id}`),
      at,
      route: `/khata/${p.kind}/${p.id}`,
      title: translate(lang, p.kind === "c" ? "rem_promise_title" : "rem_payby_title", vars),
      body: translate(lang, p.kind === "c" ? "rem_promise_body" : "rem_payby_body", vars),
    });
  }
  for (const k of kists) {
    const ymd = toLocalDateInput(k.dueDate);
    const at = atLocal(ymd, hour);
    if (at.getTime() <= now.getTime()) continue;
    const vars = { name: k.name, amount: formatCurrency(k.amount), n: k.no };
    out.push({
      id: dueId(`k:${k.id}`),
      at,
      route: `/khata/c/${k.customerId}`,
      title: translate(lang, "rem_kist_title", vars),
      body: translate(lang, "rem_kist_body", vars),
    });
  }
  return out;
}

/** Every reminder that should ring in the future, for the given open cheques. */
export function planChequeNotices(cheques: Cheque[], now: Date, days: number, hour: number, lang: Lang): PlannedNotice[] {
  const out: PlannedNotice[] = [];
  for (const c of cheques) {
    if (c.status !== "pending") continue;
    const ymd = ymdOf(c);
    const received = c.type === "received";
    const slots: [0 | 1, string, number][] = [[0, ymd, 0]];
    if (days > 0) slots.push([1, addDaysLocal(ymd, -days), days]);
    for (const [slot, day, before] of slots) {
      const at = atLocal(day, hour);
      if (at.getTime() <= now.getTime()) continue;
      const vars = { name: c.partyName, amount: formatCurrency(c.amount), no: c.chequeNo, n: before };
      out.push({
        id: stableId(c.id, slot),
        at,
        route: "/cheques",
        chequeId: c.id,
        title: translate(lang, received ? (before ? "rem_r_soon_title" : "rem_r_today_title") : before ? "rem_i_soon_title" : "rem_i_today_title", vars),
        body: translate(lang, received ? "rem_r_body" : "rem_i_body", vars),
      });
    }
  }
  return out;
}

async function settingsNow(): Promise<Settings | undefined> {
  return db.settings.get("default").catch(() => undefined);
}

let scheduling: Promise<void> | null = null;
let again = false;

/** Rebuild the phone's cheque notifications (Android app only; no-op elsewhere). */
export function rescheduleChequeReminders(): Promise<void> {
  if (!isNative()) return Promise.resolve();
  if (scheduling) {
    again = true;
    return scheduling;
  }
  scheduling = (async () => {
    try {
      do {
        again = false;
        await scheduleOnce();
      } while (again);
    } catch (e) {
      console.warn("[reminders] schedule failed", e);
    } finally {
      scheduling = null;
    }
  })();
  return scheduling;
}

async function scheduleOnce(): Promise<void> {
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  const s = await settingsNow();
  const on = !!s && hasFeature(normaliseMode(s.shopType), "chequeReminders") && s.chequeReminders !== false;
  let previous: number[] = [];
  try {
    previous = JSON.parse(localStorage.getItem(SCHEDULED_KEY) || "[]");
  } catch {
    previous = [];
  }
  if (previous.length) await LocalNotifications.cancel({ notifications: previous.map((id) => ({ id })) }).catch(() => {});
  localStorage.setItem(SCHEDULED_KEY, "[]");
  if (!on) return;

  const perm = await LocalNotifications.checkPermissions();
  if (perm.display !== "granted") {
    const asked = await LocalNotifications.requestPermissions();
    if (asked.display !== "granted") return;
  }
  const lang: Lang = s?.language === "ur" ? "ur" : "en";
  const cheques = await db.cheques.where("status").equals("pending").toArray();
  const now = new Date();
  const { promises, kists } = await duesAhead(todayLocal());
  // Android keeps at most a few hundred alarms per app; the nearest 150 are plenty.
  const plan = [
    ...planChequeNotices(cheques, now, remindDaysOf(s), remindHourOf(s), lang),
    ...planDueNotices(promises, kists, now, remindHourOf(s), lang),
  ]
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, 150);
  if (!plan.length) return;
  await LocalNotifications.schedule({
    notifications: plan.map((p) => ({
      id: p.id,
      title: p.title,
      body: p.body,
      schedule: { at: p.at, allowWhileIdle: true },
      // A reminder a few minutes late is fine. Exact alarms would need a
      // special permission (Play allows it only for alarm/calendar apps) and
      // the plugin would open the phone's "Alarms & reminders" screen.
      isExactNotification: false,
      extra: { route: p.route, chequeId: p.chequeId },
      smallIcon: "ic_stat_bahi",
    })),
  });
  localStorage.setItem(SCHEDULED_KEY, JSON.stringify(plan.map((p) => p.id)));
}

/** Promise / pay-by dates and unpaid kists from today on, with names and what is owed. */
async function duesAhead(today: string): Promise<{ promises: DueDate[]; kists: KistDue[] }> {
  const [customers, suppliers, inst] = await Promise.all([
    db.customers.filter((c) => !!c.promiseDate && c.promiseDate >= today).toArray(),
    db.suppliers.filter((c) => !!c.promiseDate && c.promiseDate >= today).toArray(),
    db.kistInstallments.where("dueDate").aboveOrEqual(today).filter((k) => !k.isPaid).limit(300).toArray(),
  ]);
  const promises: DueDate[] = [];
  for (const c of customers) {
    const list = await db.transactions.where("customerId").equals(c.id).toArray();
    promises.push({ kind: "c", id: c.id, name: c.name, date: c.promiseDate!, owed: customerBalanceOf(list) });
  }
  for (const sp of suppliers) {
    const list = await db.transactions.where("supplierId").equals(sp.id).toArray();
    promises.push({ kind: "s", id: sp.id, name: sp.name, date: sp.promiseDate!, owed: supplierBalanceOf(sp.openingBalance ?? 0, list) });
  }
  const names = new Map((await db.customers.bulkGet([...new Set(inst.map((k) => k.customerId))])).filter(Boolean).map((c) => [c!.id, c!.name]));
  const kists = inst
    .filter((k) => names.has(k.customerId))
    .map((k) => ({ id: k.id, customerId: k.customerId, name: names.get(k.customerId)!, dueDate: k.dueDate, amount: k.amount, no: k.installmentNumber }));
  return { promises, kists };
}

// ── Browser: once a day on open ──────────────────────────────────────────────

const WEB_KEY = "bahi:chequesNotified";

/** Browser only: one notification a day listing cheques due soon. */
export async function notifyChequesOnOpen(show: (title: string, body: string, tag: string) => void): Promise<void> {
  if (isNative()) return;
  const s = await settingsNow();
  if (!s || !hasFeature(normaliseMode(s.shopType), "chequeReminders") || s.chequeReminders === false) return;
  const today = todayLocal();
  try {
    if (localStorage.getItem(WEB_KEY) === today) return;
  } catch {
    /* private mode */
  }
  const cheques = await db.cheques.where("status").equals("pending").toArray();
  const due = chequesNeedingAction(cheques, today, remindDaysOf(s));
  try {
    localStorage.setItem(WEB_KEY, today);
  } catch {
    /* ignore */
  }
  if (!due.length) return;
  const lang: Lang = s.language === "ur" ? "ur" : "en";
  const body = due
    .slice(0, 4)
    .map((a) => `• ${alertLine(lang, a)}`)
    .join("\n") + (due.length > 4 ? `\n+${due.length - 4}` : "");
  show(translate(lang, "rem_web_title", { n: due.length }), body, "bahi-cheques");
}

/** Keep the phone's reminders in step with the cheques (call once at start). */
export function startChequeReminders(): () => void {
  if (!isNative()) return () => {};
  void rescheduleChequeReminders();
  let last = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  const off = onLocalChange(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      // Only rebuild when a cheque (or the reminder settings) really changed.
      const [cheques, s, dues] = await Promise.all([db.cheques.toArray(), settingsNow(), duesAhead(todayLocal())]);
      const sig = JSON.stringify([
        cheques.map((c) => [c.id, c.status, c.chequeDate, c.amount, c.partyName]),
        dues.promises.map((p) => [p.id, p.date, p.owed]),
        dues.kists.map((k) => [k.id, k.dueDate, k.amount]),
        s?.chequeReminders,
        s?.chequeRemindDays,
        s?.remindHour,
        s?.shopType,
        s?.language,
      ]);
      if (sig === last) return;
      last = sig;
      void rescheduleChequeReminders();
    }, 1500);
  });
  // A tap on a reminder opens the Cheques screen.
  void import("@capacitor/local-notifications").then(({ LocalNotifications }) =>
    LocalNotifications.addListener("localNotificationActionPerformed", (e) => {
      const route = (e.notification.extra as { route?: string } | undefined)?.route;
      if (!route || !/^\/(cheques|khata\/[cs]\/[\w-]+)$/.test(route)) return;
      // Move inside the running app (a full reload would ask for the PIN again).
      window.history.pushState({}, "", route);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }),
  );
  return () => {
    off();
    if (timer) clearTimeout(timer);
  };
}
