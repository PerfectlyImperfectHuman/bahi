/**
 * shareCloud.ts — publish, refresh, stop and read customer balance pages
 * (Firestore shared/{token}). Loaded lazily through cloud.ts.
 */
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, firestore } from "./firebase";
import { TOKEN_RE, type SharedPage } from "@/data/share";

export async function publishSharedPage(token: string, page: SharedPage): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("not signed in");
  if (!TOKEN_RE.test(token)) throw new Error("bad token");
  await setDoc(doc(firestore, "shared", token), { ...page, owner: uid, updatedAt: serverTimestamp() });
}

export async function deleteSharedPage(token: string): Promise<void> {
  if (!TOKEN_RE.test(token) || !auth.currentUser) return;
  await deleteDoc(doc(firestore, "shared", token));
}

export const isSignedIn = () => !!auth.currentUser;

/** For the public page: no sign-in needed. null = no such link (or stopped). */
export async function readSharedPage(token: string): Promise<(SharedPage & { updatedAtMs: number }) | null> {
  if (!TOKEN_RE.test(token)) return null;
  const snap = await getDoc(doc(firestore, "shared", token));
  if (!snap.exists()) return null;
  const x = snap.data() as Record<string, unknown>;
  const ts = x.updatedAt as { toMillis?: () => number } | undefined;
  const entries = Array.isArray(x.entries) ? x.entries : [];
  return {
    v: 1,
    shop: String(x.shop ?? ""),
    shopPhone: String(x.shopPhone ?? ""),
    name: String(x.name ?? ""),
    balance: Number(x.balance) || 0,
    lang: x.lang === "ur" ? "ur" : "en",
    payInfo: String(x.payInfo ?? ""),
    entries: entries
      .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
      .map((e) => ({ d: String(e.d ?? ""), t: (["u", "p", "r", "o"].includes(String(e.t)) ? e.t : "u") as SharedPage["entries"][number]["t"], a: Number(e.a) || 0, n: String(e.n ?? "") })),
    updatedAtMs: ts?.toMillis?.() ?? 0,
  };
}
