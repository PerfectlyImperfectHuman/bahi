import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "firebase/auth";

// ── Fakes: Firebase Auth, the Capacitor bridge and the BahiAuth plugin ─────
const h = vi.hoisted(() => ({
  native: false,
  currentUser: null as unknown,
  plugin: {
    googleSignIn: vi.fn(),
    googleSignOut: vi.fn(async () => {}),
    unlockAvailable: vi.fn(),
    unlock: vi.fn(),
  },
  fb: {
    signInWithPopup: vi.fn(),
    signInWithCredential: vi.fn(),
    linkWithPopup: vi.fn(),
    linkWithCredential: vi.fn(),
    reauthenticateWithPopup: vi.fn(),
    reauthenticateWithCredential: vi.fn(),
    signOut: vi.fn(async () => {}),
    credential: vi.fn((idToken: string) => ({ providerId: "google.com", idToken })),
  },
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => h.native, getPlatform: () => (h.native ? "android" : "web") },
  registerPlugin: () => h.plugin,
}));
vi.mock("@/lib/firebase", () => ({
  auth: {
    get currentUser() {
      return h.currentUser;
    },
  },
  firestore: {},
}));
vi.mock("firebase/firestore", () => ({
  doc: vi.fn(),
  setDoc: vi.fn(),
  getDoc: vi.fn(async () => ({ exists: () => false })),
  updateDoc: vi.fn(async () => {}),
  deleteField: vi.fn(),
}));
vi.mock("firebase/auth", () => {
  class GoogleAuthProvider {
    params: Record<string, string> = {};
    setCustomParameters(p: Record<string, string>) {
      this.params = p;
    }
    static credential = h.fb.credential;
  }
  return {
    GoogleAuthProvider,
    EmailAuthProvider: { credential: vi.fn() },
    createUserWithEmailAndPassword: vi.fn(),
    signInWithEmailAndPassword: vi.fn(),
    updatePassword: vi.fn(),
    onAuthStateChanged: vi.fn(),
    signOut: h.fb.signOut,
    signInWithPopup: h.fb.signInWithPopup,
    signInWithCredential: h.fb.signInWithCredential,
    linkWithPopup: h.fb.linkWithPopup,
    linkWithCredential: h.fb.linkWithCredential,
    reauthenticateWithPopup: h.fb.reauthenticateWithPopup,
    reauthenticateWithCredential: h.fb.reauthenticateWithCredential,
  };
});

import {
  accountLabel,
  confirmWithGoogle,
  currentAccountPhone,
  GOOGLE_WEB_CLIENT_ID,
  googleEmailOf,
  linkGoogle,
  phoneOfUser,
  signInWithGoogle,
  signOutAccount,
} from "@/lib/authService";
import { markSystemPrompt, systemPromptActive, userVerified } from "@/lib/deviceUnlock";

const phoneUser = (extra: Record<string, unknown> = {}) =>
  ({
    uid: "u1",
    email: "03001234567@bahi.app",
    providerData: [{ providerId: "password", email: "03001234567@bahi.app" }],
    reload: vi.fn(async () => {}),
    ...extra,
  }) as unknown as User;
const googleUser = () =>
  ({
    uid: "g1",
    email: "ali.shop@gmail.com",
    providerData: [{ providerId: "google.com", email: "ali.shop@gmail.com" }],
    reload: vi.fn(async () => {}),
  }) as unknown as User;

beforeEach(() => {
  h.native = false;
  h.currentUser = null;
  vi.clearAllMocks();
});

describe("who is signed in", () => {
  it("reads the phone only from a phone + PIN account", () => {
    expect(phoneOfUser(phoneUser())).toBe("03001234567");
    expect(phoneOfUser(googleUser())).toBeNull();
    // A Gmail address that starts with digits is still not a phone account.
    expect(phoneOfUser({ email: "03001234567@gmail.com" } as User)).toBeNull();
    expect(phoneOfUser(null)).toBeNull();
  });

  it("currentAccountPhone is empty for a Google user (no phone-PIN forms shown)", () => {
    h.currentUser = googleUser();
    expect(currentAccountPhone()).toBeNull();
    h.currentUser = phoneUser();
    expect(currentAccountPhone()).toBe("03001234567");
  });

  it("labels the account by Google email first, else the phone", () => {
    expect(accountLabel(googleUser())).toBe("ali.shop@gmail.com");
    expect(accountLabel(phoneUser())).toBe("0300-1234567");
    const linked = phoneUser({
      providerData: [
        { providerId: "password", email: "03001234567@bahi.app" },
        { providerId: "google.com", email: "ali.shop@gmail.com" },
      ],
    });
    expect(accountLabel(linked)).toBe("ali.shop@gmail.com");
    expect(googleEmailOf(linked)).toBe("ali.shop@gmail.com");
    expect(googleEmailOf(phoneUser())).toBeNull();
  });
});

describe("Continue with Google", () => {
  it("website: Firebase popup, always showing the account list", async () => {
    const u = googleUser();
    h.fb.signInWithPopup.mockResolvedValue({ user: u });
    expect(await signInWithGoogle()).toBe(u);
    const provider = h.fb.signInWithPopup.mock.calls[0][1] as { params: Record<string, string> };
    expect(provider.params.prompt).toBe("select_account");
    expect(h.plugin.googleSignIn).not.toHaveBeenCalled();
  });

  it("Android app: the phone's account picker, token handed to Firebase", async () => {
    h.native = true;
    h.plugin.googleSignIn.mockResolvedValue({ idToken: "tok-123" });
    const u = googleUser();
    h.fb.signInWithCredential.mockResolvedValue({ user: u });
    expect(await signInWithGoogle()).toBe(u);
    expect(h.plugin.googleSignIn).toHaveBeenCalledWith({ clientId: GOOGLE_WEB_CLIENT_ID });
    expect(h.fb.credential).toHaveBeenCalledWith("tok-123");
    expect(h.fb.signInWithPopup).not.toHaveBeenCalled();
  });

  it("Android app: plugin errors come back with codes the screens understand", async () => {
    h.native = true;
    h.plugin.googleSignIn.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "cancelled" }));
    await expect(signInWithGoogle()).rejects.toMatchObject({ code: "auth/popup-closed-by-user" });
    h.plugin.googleSignIn.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "no_account" }));
    await expect(signInWithGoogle()).rejects.toMatchObject({ code: "bahi/no-google-account" });
    h.plugin.googleSignIn.mockRejectedValueOnce(Object.assign(new Error("[28444] Developer console is not set up correctly."), { code: "failed" }));
    await expect(signInWithGoogle()).rejects.toMatchObject({ code: "bahi/google-failed" });
  });

  it("the Web client ID is a public Google OAuth client of this project", () => {
    expect(GOOGLE_WEB_CLIENT_ID).toMatch(/^186107264085-[a-z0-9]+\.apps\.googleusercontent\.com$/);
  });
});

describe("adding Google to a phone + PIN account", () => {
  it("links to the SAME user (same uid, so every record stays)", async () => {
    const u = phoneUser();
    h.currentUser = u;
    h.fb.linkWithPopup.mockResolvedValue({ user: u });
    expect((await linkGoogle()).uid).toBe("u1");
    expect(h.fb.linkWithPopup.mock.calls[0][0]).toBe(u);
  });

  it("does nothing when Google is already linked", async () => {
    h.currentUser = phoneUser({ providerData: [{ providerId: "google.com", email: "a@gmail.com" }] });
    await linkGoogle();
    expect(h.fb.linkWithPopup).not.toHaveBeenCalled();
  });

  it("passes on 'Google account already has its own khata' without touching anything", async () => {
    h.currentUser = phoneUser();
    h.fb.linkWithPopup.mockRejectedValue(Object.assign(new Error("x"), { code: "auth/credential-already-in-use" }));
    await expect(linkGoogle()).rejects.toMatchObject({ code: "auth/credential-already-in-use" });
  });

  it("needs someone signed in", async () => {
    await expect(linkGoogle()).rejects.toMatchObject({ code: "bahi/not-signed-in" });
  });

  it("Android app links with the picker's token", async () => {
    h.native = true;
    const u = phoneUser();
    h.currentUser = u;
    h.plugin.googleSignIn.mockResolvedValue({ idToken: "tok-9" });
    h.fb.linkWithCredential.mockResolvedValue({ user: u });
    await linkGoogle();
    expect(h.fb.linkWithCredential).toHaveBeenCalledWith(u, { providerId: "google.com", idToken: "tok-9" });
  });
});

describe("forgot the app-lock PIN: open with Google", () => {
  it("true for the same Google account", async () => {
    h.currentUser = googleUser();
    h.fb.reauthenticateWithPopup.mockResolvedValue({});
    expect(await confirmWithGoogle()).toBe(true);
  });

  it("false (lock stays) when a different Google account is picked", async () => {
    h.currentUser = googleUser();
    h.fb.reauthenticateWithPopup.mockRejectedValue(Object.assign(new Error("x"), { code: "auth/user-mismatch" }));
    expect(await confirmWithGoogle()).toBe(false);
  });

  it("other errors (no internet) are thrown, not treated as success", async () => {
    h.currentUser = googleUser();
    h.fb.reauthenticateWithPopup.mockRejectedValue(Object.assign(new Error("x"), { code: "auth/network-request-failed" }));
    await expect(confirmWithGoogle()).rejects.toMatchObject({ code: "auth/network-request-failed" });
  });

  it("not offered to a phone-only account", async () => {
    h.currentUser = phoneUser();
    await expect(confirmWithGoogle()).rejects.toMatchObject({ code: "bahi/not-signed-in" });
  });
});

describe("signing out", () => {
  it("Android app also forgets the picked Google account, so the list shows next time", async () => {
    h.native = true;
    await signOutAccount();
    expect(h.plugin.googleSignOut).toHaveBeenCalled();
    expect(h.fb.signOut).toHaveBeenCalled();
  });
});

describe("phone's own lock", () => {
  it("accepts only an answer where the person was verified (fingerprint/PIN), not just present", () => {
    const data = new Uint8Array(37);
    data[32] = 0x01; // present only
    expect(userVerified(data)).toBe(false);
    data[32] = 0x05; // present + verified
    expect(userVerified(data)).toBe(true);
    expect(userVerified(new Uint8Array(10))).toBe(false);
  });

  it("coming back from the phone's lock screen does not re-lock the app", () => {
    markSystemPrompt(true);
    expect(systemPromptActive()).toBe(true);
    markSystemPrompt(false);
    expect(systemPromptActive()).toBe(true); // just closed
    expect(systemPromptActive(Date.now() + 6_000)).toBe(false);
  });
});
