/**
 * shopProfile.ts — the shop's name, kind and contact details shared by every
 * phone signed in to the shop's account. Without it, a new phone gets the
 * khata back but has to type the shop's name again.
 *
 * One small document, shops/{uid}/profile/main. The newer side wins, by the
 * time each side last changed (`profileAt` here, `at` in the cloud). A phone
 * that never had the profile takes the cloud's (getting a shop back).
 * Best-effort: offline or not-yet-deployed rules just mean "try next time".
 */
import { doc, getDoc, setDoc } from "firebase/firestore";
import { firestore } from "./firebase";
import { initSettings, PROFILE_KEYS, updateSettings, type ShopProfile } from "@/data/settings";
import { sanitizeImportedSettings } from "@/data/sanitize";
import type { Settings } from "@/types";

export type CloudProfile = ShopProfile & { at: string; v: 1 };
const ref = (uid: string) => doc(firestore, "shops", uid, "profile", "main");

/** The shared details of these settings, ready to upload. */
export function profileOf(s: Settings): ShopProfile {
  const out: ShopProfile = {};
  for (const k of PROFILE_KEYS) if (s[k] !== undefined) (out as Record<string, unknown>)[k] = s[k];
  // Same limits as a backup file (and the rules).
  return { ...out, ...sanitizeImportedSettings(out) };
}

/** Whether a phone has anything of its own worth sharing yet. */
const hasOwnDetails = (s: Pick<Settings, "shopName" | "shopType" | "profileAt">) => !!s.profileAt || !!s.shopType || (!!s.shopName && s.shopName !== "My Shop");

/**
 * What to do, given this phone's settings and the cloud copy:
 * pull = take the cloud's, push = upload ours, none = same.
 */
export function decideProfile(
  local: Pick<Settings, "shopName" | "shopType" | "profileAt">,
  cloud: { at?: string } | null,
  /** This phone has synced the shop's details with this account before. */
  joined = true,
): "pull" | "push" | "none" {
  if (!cloud?.at) return hasOwnDetails(local) ? "push" : "none";
  // A phone joining an account that already has a shop takes the shop's
  // details, even if something was typed on this phone a minute ago: the
  // main phone's name and level must never be overwritten by a new phone.
  if (!joined || !local.profileAt) return "pull";
  if (cloud.at > local.profileAt) return "pull";
  if (local.profileAt > cloud.at) return "push";
  return "none";
}

async function push(uid: string): Promise<void> {
  const s = await initSettings();
  const at = s.profileAt ?? new Date().toISOString();
  const data: CloudProfile = { ...profileOf(s), at, v: 1 };
  await setDoc(ref(uid), data);
  if (!s.profileAt) await updateSettings({ profileAt: at }, { fromCloud: true });
}

async function pull(uid: string, cloud: CloudProfile): Promise<void> {
  const clean = sanitizeImportedSettings(cloud);
  const patch: Partial<Settings> = { profileAt: cloud.at };
  for (const k of PROFILE_KEYS) if (k in clean) (patch as Record<string, unknown>)[k] = (clean as Record<string, unknown>)[k];
  await updateSettings(patch, { fromCloud: true });
  void uid;
  if (typeof window !== "undefined") window.dispatchEvent(new Event("bahi:profile-pulled"));
}

// The account whose shop details this phone has in step with (see decideProfile).
const JOINED_KEY = "bahi_profile_uid";
const joinedTo = (uid: string) => {
  try {
    return localStorage.getItem(JOINED_KEY) === uid;
  } catch {
    return true;
  }
};
const markJoined = (uid: string) => {
  try {
    localStorage.setItem(JOINED_KEY, uid);
  } catch {
    /* private mode: no harm, it pulls again next time */
  }
};

let running: { uid: string; promise: Promise<"pull" | "push" | "none" | "failed"> } | null = null;

/** Bring this phone and the cloud copy in line. Never throws. */
export function syncShopProfile(uid: string): Promise<"pull" | "push" | "none" | "failed"> {
  if (running?.uid === uid) return running.promise;
  const promise = (async () => {
    try {
      const snap = await getDoc(ref(uid));
      const cloud = snap.exists() ? (snap.data() as CloudProfile) : null;
      const s = await initSettings();
      const what = decideProfile(s, cloud, joinedTo(uid));
      if (what === "pull" && cloud) await pull(uid, cloud);
      else if (what === "push") await push(uid);
      markJoined(uid);
      return what;
    } catch (err) {
      console.warn("[profile] sync failed", err);
      return "failed" as const;
    }
  })().finally(() => {
    if (running?.promise === promise) running = null;
  });
  running = { uid, promise };
  return promise;
}

let stopWatch: (() => void) | null = null;

/** While signed in: upload the shop's details shortly after they change here. */
export function watchShopProfile(uid: string): () => void {
  stopWatch?.();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onChange = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void syncShopProfile(uid), 1500);
  };
  window.addEventListener("bahi:profile", onChange);
  const stop = () => {
    window.removeEventListener("bahi:profile", onChange);
    if (timer) clearTimeout(timer);
    if (stopWatch === stop) stopWatch = null;
  };
  stopWatch = stop;
  return stop;
}

export function stopShopProfile(): void {
  stopWatch?.();
}
