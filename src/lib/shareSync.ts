/**
 * Keeps customers' balance pages up to date (Pro). After any change in the
 * shop, the page of each customer who has a link is rebuilt; only pages whose
 * content changed are sent. Needs the shop to be signed in; otherwise the
 * pages simply wait for the next change after sign-in.
 */
import { db, onLocalChange } from "@/lib/db";
import { buildSharedPage, pageSignature } from "@/data/share";
import { loadCloud } from "./cloud";

const SIG_KEY = "bahi:sharedSig";
const readSigs = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(SIG_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
};

let running: Promise<void> | null = null;
let again = false;

/** Rebuild and send changed pages. Safe to call often. */
export async function refreshSharedPages(force?: string): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    const customers = (await db.customers.toArray()).filter((c) => c.shareToken);
    const live = new Set(customers.map((c) => c.shareToken!));
    // Pages of customers that were deleted (or whose link was stopped elsewhere).
    const orphans = Object.keys(readSigs()).filter((t) => !live.has(t));
    if (!customers.length && !orphans.length) return;
    const cloud = await loadCloud();
    await cloud.waitForAuthReady();
    if (!cloud.isSignedIn()) return;
    const settings = await db.settings.get("default");
    const lang = settings?.language === "ur" ? "ur" : "en";
    const sigs = readSigs();
    for (const t of orphans) {
      try {
        await cloud.deleteSharedPage(t);
        delete sigs[t];
      } catch (e) {
        console.warn("[share] old page not removed", e);
      }
    }
    for (const c of customers) {
      const txns = await db.transactions.where("customerId").equals(c.id).toArray();
      const page = buildSharedPage(c, txns, settings, lang);
      const sig = pageSignature(page);
      if (sigs[c.shareToken!] === sig && force !== c.shareToken) continue;
      try {
        await cloud.publishSharedPage(c.shareToken!, page);
        sigs[c.shareToken!] = sig;
      } catch (e) {
        console.warn("[share] page not sent", e);
      }
    }
    localStorage.setItem(SIG_KEY, JSON.stringify(sigs));
  })().finally(() => {
    running = null;
    if (again) {
      again = false;
      void refreshSharedPages();
    }
  });
  return running;
}

/** Send one customer's page now (throws when it cannot be sent). */
export async function publishCustomerPage(customerId: string): Promise<void> {
  const c = await db.customers.get(customerId);
  if (!c?.shareToken) return;
  const cloud = await loadCloud();
  await cloud.waitForAuthReady();
  const settings = await db.settings.get("default");
  const page = buildSharedPage(c, await db.transactions.where("customerId").equals(c.id).toArray(), settings, settings?.language === "ur" ? "ur" : "en");
  await cloud.publishSharedPage(c.shareToken, page);
  const sigs = readSigs();
  sigs[c.shareToken] = pageSignature(page);
  localStorage.setItem(SIG_KEY, JSON.stringify(sigs));
}

export function forgetSignature(token: string) {
  const s = readSigs();
  delete s[token];
  localStorage.setItem(SIG_KEY, JSON.stringify(s));
}

/** Start watching for changes. Returns a stop function. */
export function startShareUpdates(): () => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  const kick = () => {
    clearTimeout(t);
    t = setTimeout(() => void refreshSharedPages(), 3000);
  };
  kick();
  const off = onLocalChange(kick);
  return () => {
    clearTimeout(t);
    off();
  };
}
