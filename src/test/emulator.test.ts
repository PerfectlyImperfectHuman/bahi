/**
 * Real Firebase, locally: runs Bahi's own sign-in and shop-profile code
 * against the Firebase Auth + Firestore emulators with the real
 * firestore.rules. Skipped unless BAHI_EMU=1 (the emulators must be running):
 *
 *   npx firebase-tools@13 emulators:start --only auth,firestore --project demo-bahi
 *   BAHI_EMU=1 npx vitest run src/test/emulator.test.ts
 *
 * The emulator accepts a Google ID token written as plain JSON, so the
 * Android path (plugin gives a token → Firebase signInWithCredential) runs
 * for real here; only Google's own account screen is faked.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

const RUN = process.env.BAHI_EMU === "1";

const h = vi.hoisted(() => ({ token: "" }));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
  registerPlugin: () => ({
    googleSignIn: async () => ({ idToken: h.token }),
    googleSignOut: async () => {},
    unlockAvailable: async () => ({ available: false, biometric: false }),
    unlock: async () => ({ ok: false }),
  }),
}));
vi.mock("@/lib/firebase", async () => {
  const { initializeApp } = await import("firebase/app");
  const { getAuth, connectAuthEmulator } = await import("firebase/auth");
  const { initializeFirestore, connectFirestoreEmulator } = await import("firebase/firestore");
  const app = initializeApp({ apiKey: "demo-key", projectId: "demo-bahi", authDomain: "demo-bahi.firebaseapp.com" }, "emu");
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const firestore = initializeFirestore(app, {});
  connectFirestoreEmulator(firestore, "127.0.0.1", 8085);
  return { app, auth, firestore };
});

// Node has no localStorage; authService keeps a little in it.
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};

const googleToken = (sub: string, email: string) => JSON.stringify({ sub, email, email_verified: true, name: "Test" });
const rnd = () => Math.random().toString(36).slice(2, 8);
const phoneNo = () => "03" + String(Math.floor(1e8 + Math.random() * 9e8)).slice(0, 9);

describe.skipIf(!RUN)("sign-in against real Firebase (emulator)", () => {
  let A: typeof import("@/lib/authService");
  let fb: typeof import("@/lib/firebase");
  let P: typeof import("@/lib/shopProfile");
  let S: typeof import("@/data/settings");
  beforeAll(async () => {
    // Start each run with an empty emulator account list.
    await fetch("http://127.0.0.1:9099/emulator/v1/projects/demo-bahi/accounts", { method: "DELETE" });
    A = await import("@/lib/authService");
    fb = await import("@/lib/firebase");
    P = await import("@/lib/shopProfile");
    S = await import("@/data/settings");
  });

  it("Continue with Google makes an account; signing in again gives the same account", async () => {
    const id = rnd();
    h.token = googleToken("g-" + id, `shop${id}@gmail.com`);
    const u1 = await A.signInWithGoogle();
    expect(A.googleEmailOf(u1)).toBe(`shop${id}@gmail.com`);
    expect(A.currentAccountPhone()).toBeNull();
    await A.signOutAccount();
    const u2 = await A.signInWithGoogle();
    expect(u2.uid).toBe(u1.uid);
    await A.signOutAccount();
  });

  it("a second phone: phone number + PIN added to a Google account signs in to the SAME account", async () => {
    const id = rnd();
    const phone = phoneNo();
    h.token = googleToken("g-" + id, `owner${id}@gmail.com`);
    const owner = await A.signInWithGoogle();
    const after = await A.addPhoneSignIn(phone, "482913");
    expect(after.uid).toBe(owner.uid);
    expect(A.currentAccountPhone()).toBe(phone);
    // Shown as the Google account still.
    expect(A.accountLabel(fb.auth.currentUser)).toBe(`owner${id}@gmail.com`);
    await A.signOutAccount();

    // The other person's phone: number + PIN, no Google.
    const other = await A.signInWithPhonePin(phone, "482913");
    expect(other.uid).toBe(owner.uid);
    await A.signOutAccount();
    await expect(A.signInWithPhonePin(phone, "000000")).rejects.toMatchObject({ code: expect.stringMatching(/invalid-credential|wrong-password/) });

    // And Google still works for the owner.
    const back = await A.signInWithGoogle();
    expect(back.uid).toBe(owner.uid);

    // Forgot that PIN: Google again, new PIN; the old one stops working.
    await A.setPhonePinWithGoogle("775533");
    await A.signOutAccount();
    expect((await A.signInWithPhonePin(phone, "775533")).uid).toBe(owner.uid);
    await A.signOutAccount();
    await expect(A.signInWithPhonePin(phone, "482913")).rejects.toBeTruthy();
  });

  it("a number that already has its own Bahi account cannot be added to another", async () => {
    const phone = phoneNo();
    await A.registerWithPhonePin(phone, "123456");
    await A.signOutAccount();
    const id = rnd();
    h.token = googleToken("g-" + id, `x${id}@gmail.com`);
    await A.signInWithGoogle();
    await expect(A.addPhoneSignIn(phone, "654321")).rejects.toMatchObject({ code: expect.stringMatching(/email-already-in-use|credential-already-in-use/) });
    await A.signOutAccount();
  });

  it("an old phone + PIN account adds Google and keeps its uid", async () => {
    const phone = phoneNo();
    const r = await A.registerWithPhonePin(phone, "246810");
    const id = rnd();
    h.token = googleToken("g-" + id, `old${id}@gmail.com`);
    const linked = await A.linkGoogle();
    expect(linked.uid).toBe(r.user.uid);
    await A.signOutAccount();
    expect((await A.signInWithGoogle()).uid).toBe(r.user.uid);
    // Unlocking a forgotten app lock: the same Google account passes, another does not.
    expect(await A.confirmWithGoogle()).toBe(true);
    h.token = googleToken("g-other-" + id, `other${id}@gmail.com`);
    expect(await A.confirmWithGoogle()).toBe(false);
    await A.signOutAccount();
  });

  it("the shop's name and kind follow the account to a new phone (real rules)", async () => {
    const id = rnd();
    h.token = googleToken("g-" + id, `p${id}@gmail.com`);
    const u = await A.signInWithGoogle();
    // Phone 1 set the shop up.
    await S.updateSettings({ shopName: "Madina Karyana", shopType: "advanced", phone: "0300-1112223" });
    expect(await P.syncShopProfile(u.uid)).toBe("push");
    expect(await P.syncShopProfile(u.uid)).toBe("none");

    // Phone 2: a fresh phone (no settings of its own).
    const { db } = await import("@/data/schema");
    await db.settings.clear();
    expect(await P.syncShopProfile(u.uid)).toBe("pull");
    const s = await S.initSettings();
    expect(s.shopName).toBe("Madina Karyana");
    expect(s.shopType).toBe("advanced");
    expect(s.phone).toBe("0300-1112223");

    // A later change on phone 2 goes up; phone-only settings never do.
    await new Promise((r) => setTimeout(r, 5));
    await S.updateSettings({ shopName: "Madina Super Store", darkMode: true, pinCode: "1234" });
    expect(await P.syncShopProfile(u.uid)).toBe("push");
    const { doc, getDoc } = await import("firebase/firestore");
    const cloud = (await getDoc(doc(fb.firestore, "shops", u.uid, "profile", "main"))).data()!;
    expect(cloud.shopName).toBe("Madina Super Store");
    expect(cloud).not.toHaveProperty("pinCode");
    expect(cloud).not.toHaveProperty("darkMode");
    await A.signOutAccount();
  });

  it("rules: another account cannot read or write a shop's profile, and odd fields are refused", async () => {
    const id = rnd();
    h.token = googleToken("g-" + id, `a${id}@gmail.com`);
    const a = await A.signInWithGoogle();
    const { doc, getDoc, setDoc } = await import("firebase/firestore");
    await expect(setDoc(doc(fb.firestore, "shops", a.uid, "profile", "main"), { shopName: "X", at: "2026-12-22T00:00:00Z", v: 1, pinCode: "1234" })).rejects.toMatchObject({
      code: "permission-denied",
    });
    await setDoc(doc(fb.firestore, "shops", a.uid, "profile", "main"), { shopName: "A Shop", at: "2026-12-22T00:00:00Z", v: 1 });
    await A.signOutAccount();
    h.token = googleToken("g-b" + id, `b${id}@gmail.com`);
    await A.signInWithGoogle();
    await expect(getDoc(doc(fb.firestore, "shops", a.uid, "profile", "main"))).rejects.toMatchObject({ code: "permission-denied" });
    await expect(setDoc(doc(fb.firestore, "shops", a.uid, "profile", "main"), { shopName: "Stolen", at: "2026-12-23T00:00:00Z", v: 1 })).rejects.toMatchObject({
      code: "permission-denied",
    });
    await A.signOutAccount();
  });

  // ── Deleting the account (Play Store requirement) ─────────────────────────
  const EMU_DOCS = "http://127.0.0.1:8085/v1/projects/demo-bahi/databases/(default)/documents";
  const ADMIN = { Authorization: "Bearer owner", "Content-Type": "application/json" };
  /** Write as the emulator admin (skips the rules), to set up a shop's cloud data. */
  const adminPut = (path: string, fields: Record<string, string>) =>
    fetch(`${EMU_DOCS}/${path}`, {
      method: "PATCH",
      headers: ADMIN,
      body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { stringValue: v }])) }),
    }).then((r) => expect(r.ok).toBe(true));
  const adminExists = async (path: string) => (await fetch(`${EMU_DOCS}/${path}`, { headers: ADMIN })).ok;
  const adminCount = async (path: string) => ((await (await fetch(`${EMU_DOCS}/${path}?pageSize=1000`, { headers: ADMIN })).json()).documents ?? []).length;
  async function seedShop(uid: string, n = 3) {
    for (let i = 0; i < n; i++) await adminPut(`users/${uid}/customers/c${i}`, { name: `Customer ${i}` });
    await adminPut(`users/${uid}/transactions/t1`, { note: "sale" });
    await adminPut(`shops/${uid}/profile/main`, { shopName: "Delete Me Store" });
    await adminPut(`backups/${uid}/tables/_meta`, { v: "1" });
    // A balance page made on another phone (this phone doesn't know its token).
    await adminPut(`shared/page${uid.slice(0, 12)}`, { owner: uid, shopName: "Delete Me Store" });
  }

  it("rules: records cannot be hard-deleted in normal use, nor by another account while it deletes its own", async () => {
    const id = rnd();
    h.token = googleToken("g-v" + id, `v${id}@gmail.com`);
    const victim = await A.signInWithGoogle();
    await seedShop(victim.uid, 1);
    const { doc, deleteDoc, setDoc, serverTimestamp } = await import("firebase/firestore");
    // The owner, without starting a deletion: refused.
    await expect(deleteDoc(doc(fb.firestore, "users", victim.uid, "customers", "c0"))).rejects.toMatchObject({ code: "permission-denied" });
    await expect(deleteDoc(doc(fb.firestore, "shops", victim.uid, "profile", "main"))).rejects.toMatchObject({ code: "permission-denied" });
    // The closing marker must carry the server's time, nothing else.
    await expect(setDoc(doc(fb.firestore, "shops", victim.uid, "private", "closing"), { at: new Date("2030-01-01"), v: 1 })).rejects.toMatchObject({ code: "permission-denied" });
    await A.signOutAccount();
    // Another account starts deleting ITS shop: still cannot touch the victim's.
    h.token = googleToken("g-x" + id, `x${id}@gmail.com`);
    await A.signInWithGoogle();
    const x = fb.auth.currentUser!;
    await setDoc(doc(fb.firestore, "shops", x.uid, "private", "closing"), { at: serverTimestamp(), v: 1 });
    await expect(setDoc(doc(fb.firestore, "shops", victim.uid, "private", "closing"), { at: serverTimestamp(), v: 1 })).rejects.toMatchObject({ code: "permission-denied" });
    await expect(deleteDoc(doc(fb.firestore, "users", victim.uid, "customers", "c0"))).rejects.toMatchObject({ code: "permission-denied" });
    // Balance pages can be listed only by their owner.
    const { collection, getDocs, query, where } = await import("firebase/firestore");
    await expect(getDocs(query(collection(fb.firestore, "shared"), where("owner", "==", victim.uid)))).rejects.toMatchObject({ code: "permission-denied" });
    await expect(getDocs(collection(fb.firestore, "shared"))).rejects.toMatchObject({ code: "permission-denied" });
    expect((await getDocs(query(collection(fb.firestore, "shared"), where("owner", "==", x.uid)))).size).toBe(0);
    await A.signOutAccount();
    expect(await adminExists(`users/${victim.uid}/customers/c0`)).toBe(true);
  });

  it("Delete my account (phone + PIN): wrong PIN changes nothing; right PIN removes all cloud data and the sign-in", async () => {
    const D = await import("@/lib/accountDelete");
    const phone = phoneNo();
    const { user } = await A.registerWithPhonePin(phone, "135790");
    const uid = user.uid;
    await seedShop(uid);
    expect(await adminExists(`shops/${uid}/private/recovery`)).toBe(true);
    await expect(D.deleteAccount({ pin: "999999", eraseThisPhone: false })).rejects.toMatchObject({ code: "bahi/wrong-pin" });
    expect(await adminCount(`users/${uid}/customers`)).toBe(3);

    // The khata on this phone stays (not ticked).
    const { db } = await import("@/data/schema");
    await db.customers.put({ id: "local1", name: "Kept on phone" } as never);
    let seen = 0;
    await D.deleteAccount({ pin: "135790", eraseThisPhone: false, onProgress: (n) => (seen = n) });
    expect(seen).toBeGreaterThanOrEqual(5);
    expect(await adminCount(`users/${uid}/customers`)).toBe(0);
    expect(await adminCount(`users/${uid}/transactions`)).toBe(0);
    for (const p of [`shops/${uid}/profile/main`, `shops/${uid}/private/recovery`, `shops/${uid}/private/closing`, `backups/${uid}/tables/_meta`, `shared/page${uid.slice(0, 12)}`])
      expect(await adminExists(p)).toBe(false);
    expect(fb.auth.currentUser).toBeNull();
    await expect(A.signInWithPhonePin(phone, "135790")).rejects.toBeTruthy();
    expect(await db.customers.get("local1")).toBeTruthy();
    expect(await db.meta.get("linkedUid")).toBeUndefined();
    // The number is free again: a new account can be made with it.
    const again = await A.registerWithPhonePin(phone, "246802");
    expect(again.user.uid).not.toBe(uid);
    await A.signOutAccount();
  });

  it("Delete my account (Google): needs the same Google account; can erase this phone too", async () => {
    const D = await import("@/lib/accountDelete");
    const id = rnd();
    h.token = googleToken("g-d" + id, `d${id}@gmail.com`);
    const u = await A.signInWithGoogle();
    await seedShop(u.uid, 2);
    // Picking a different Google account to confirm: refused, nothing deleted.
    h.token = googleToken("g-other" + id, `other${id}@gmail.com`);
    await expect(D.deleteAccount({ eraseThisPhone: true })).rejects.toMatchObject({ code: "auth/user-mismatch" });
    expect(await adminCount(`users/${u.uid}/customers`)).toBe(2);
    const { db } = await import("@/data/schema");
    await db.customers.put({ id: "local2", name: "Erase me" } as never);
    h.token = googleToken("g-d" + id, `d${id}@gmail.com`);
    await D.deleteAccount({ eraseThisPhone: true });
    expect(await adminCount(`users/${u.uid}/customers`)).toBe(0);
    expect(await adminExists(`shops/${u.uid}/profile/main`)).toBe(false);
    expect(await db.customers.count()).toBe(0);
    // Signing in with that Google account again starts a brand-new, empty account.
    const fresh = await A.signInWithGoogle();
    expect(fresh.uid).not.toBe(u.uid);
    await A.signOutAccount();
  });
});
