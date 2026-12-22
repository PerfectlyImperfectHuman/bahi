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
});
