/**
 * authService.ts — Phone + PIN authentication for Bahi
 *
 * HOW IT WORKS
 * ────────────
 * Firebase credential:
 *   email    = {digits}@bahi.app          e.g. 03001234567@bahi.app
 *   password = PBKDF2(pin, salt=phone)    derived in-browser, never stored
 *
 * Account PIN: 6 digits for new accounts (1,000,000 combinations). Accounts
 * made by older versions have 4 digits; they keep working and are asked to
 * upgrade (changeAccountPin). Firebase Auth checks the password server-side
 * and rate-limits guesses.
 *
 * Recovery code v2: BAHI-XXXX-XXXX-XXXX-XXXX (16 symbols × 5 bits = 80 bits):
 *   - Shown to the user ONCE; never stored in plaintext anywhere.
 *   - Firestore stores ONLY AES-GCM(firebasePassword, key = PBKDF2(RC, 600k)).
 *     The code is verified by decrypting (GCM tag). 80 bits makes offline
 *     guessing impossible even though the encrypted blob is public.
 *   - v1 codes (BAHI-XXXX-XXXX, 40 bits, 100k rounds) still work for reset;
 *     signed-in users with a v1 code are asked to create a new one.
 *
 * PIN reset flow:
 *   phone + RC → decrypt old Firebase pw → sign in → set new PBKDF2(newPin)
 *   password → new RC → store new encrypted pw.
 */

import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  linkWithPopup,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signInWithCredential,
  signInWithPopup,
  type AuthCredential,
  signInWithEmailAndPassword,
  updatePassword,
  signOut as fbSignOut,
  onAuthStateChanged,
  type User,
} from "firebase/auth";
import { doc, setDoc, getDoc, updateDoc, deleteField } from "firebase/firestore";
import { auth, firestore } from "./firebase";
import { BahiAuth, isNativeApp, withSystemPrompt } from "./deviceUnlock";

// ── Phone helpers ─────────────────────────────────────────────────────────────

export function formatPakistaniPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 4) return digits;
  return digits.slice(0, 4) + "-" + digits.slice(4);
}

export function normalisePhone(phone: string): string {
  return phone.replace(/\D/g, "");
}

function phoneToEmail(phone: string): string {
  return normalisePhone(phone) + "@bahi.app";
}

// ── PIN rules ─────────────────────────────────────────────────────────────────

/** Length required for NEW account PINs (registration, reset, change). */
export const NEW_PIN_LENGTH = 6;
/** Sign-in accepts old 4-digit PINs as well as 6-digit ones. */
export const isValidSignInPin = (pin: string) => /^(\d{4}|\d{6})$/.test(pin);
export const isValidNewPin = (pin: string) => new RegExp(`^\\d{${NEW_PIN_LENGTH}}$`).test(pin);

const PIN_LEN_KEY = "bahi_account_pin_len";
/** Remember (on this device only) how long the account PIN is — for the upgrade prompt. */
function rememberPinLength(phone: string, len: number) {
  try {
    const all = JSON.parse(localStorage.getItem(PIN_LEN_KEY) || "{}");
    all[normalisePhone(phone)] = len;
    localStorage.setItem(PIN_LEN_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
}
export function accountPinLength(phone: string): number | null {
  try {
    const v = JSON.parse(localStorage.getItem(PIN_LEN_KEY) || "{}")[normalisePhone(phone)];
    return typeof v === "number" ? v : null;
  } catch {
    return null;
  }
}

function bahiError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

// ── PBKDF2 — PIN → Firebase password ─────────────────────────────────────────

async function deriveFirebasePassword(
  pin: string,
  phone: string,
): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: enc.encode(normalisePhone(phone)),
      iterations: 100_000,
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  );
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

// ── Recovery code ─────────────────────────────────────────────────────────────

const RC_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous I O 0 1

/** Current recovery scheme: 16 symbols (80 bits), PBKDF2 600k. */
export const RC_VERSION = 2;
const RC_ITERATIONS: Record<number, number> = { 1: 100_000, 2: 600_000 };

export function generateRecoveryCode(): string {
  // 32 symbols → 256 % 32 === 0, so `byte % 32` has no modulo bias.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const chars = Array.from(bytes, (b) => RC_CHARS[b % RC_CHARS.length]).join("");
  return `BAHI-${chars.match(/.{4}/g)!.join("-")}`;
}

/**
 * Normalise user-typed recovery codes: "bahi abcd efgh" → "BAHI-ABCD-EFGH",
 * and 16-symbol codes to BAHI-XXXX-XXXX-XXXX-XXXX. Common look-alikes typed
 * by mistake (O→0 is not in the alphabet) are left for the decrypt to reject.
 */
export function normaliseRecoveryCode(raw: string): string {
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const body = s.startsWith("BAHI") ? s.slice(4) : s;
  if (body.length !== 8 && body.length !== 16) return raw.toUpperCase().trim();
  return `BAHI-${body.match(/.{4}/g)!.join("-")}`;
}

// ── SHA-256 hex ───────────────────────────────────────────────────────────────

async function sha256hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// ── AES-GCM encrypt / decrypt (RC as key) ────────────────────────────────────

async function getRCKey(rc: string, phone: string, iterations: number): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const km = await crypto.subtle.importKey(
    "raw",
    enc.encode(rc.toUpperCase().trim()),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode(normalisePhone(phone) + "_rc"),
      iterations,
      hash: "SHA-256",
    },
    km,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptWithRC(
  plaintext: string,
  rc: string,
  phone: string,
): Promise<string> {
  const key = await getRCKey(rc, phone, RC_ITERATIONS[RC_VERSION]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  const out = new Uint8Array(12 + cipherBuf.byteLength);
  out.set(iv);
  out.set(new Uint8Array(cipherBuf), 12);
  return btoa(String.fromCharCode(...out));
}

async function decryptWithRC(
  b64: string,
  rc: string,
  phone: string,
  iterations: number,
): Promise<string> {
  const key = await getRCKey(rc, phone, iterations);
  const buf = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: buf.slice(0, 12) },
    key,
    buf.slice(12),
  );
  return new TextDecoder().decode(plain);
}

// ── Firestore ─────────────────────────────────────────────────────────────────
//  shops/{uid}/private/recovery  →  { encryptedPassword, v, createdAt }
//    (readable without sign-in — the user forgot their PIN — so it holds no
//     phone number and nothing usable without the 80-bit recovery code)
//  recoveryLookup/{sha256(phone)} →  { uid }   (rules check the hash matches
//    the writer's own sign-in number, so nobody can claim another number)

interface RecoveryPayload {
  uid: string;
  phoneHash: string;
  doc: { encryptedPassword: string; v: number; createdAt: string };
}

async function buildRecovery(uid: string, phone: string, rc: string, password: string): Promise<RecoveryPayload> {
  const [encryptedPassword, phoneHash] = await Promise.all([
    encryptWithRC(password, rc, phone),
    sha256hex(normalisePhone(phone)),
  ]);
  return { uid, phoneHash, doc: { encryptedPassword, v: RC_VERSION, createdAt: new Date().toISOString() } };
}

async function uploadRecovery(p: RecoveryPayload): Promise<void> {
  await Promise.all([
    // setDoc without merge: replaces older fields (phone, rcHash).
    setDoc(doc(firestore, "shops", p.uid, "private", "recovery"), p.doc),
    setDoc(doc(firestore, "recoveryLookup", p.phoneHash), { uid: p.uid }),
  ]);
}

// If the upload fails (offline mid-signup), the encrypted record — which is
// public by design and useless without the code — waits on this device and is
// uploaded at the next start, so the code the user wrote down still works.
const PENDING_RECOVERY_KEY = "bahi_pending_recovery";

async function saveRecovery(uid: string, phone: string, rc: string, password: string): Promise<boolean> {
  const payload = await buildRecovery(uid, phone, rc, password);
  try {
    await uploadRecovery(payload);
    localStorage.removeItem(PENDING_RECOVERY_KEY);
    return true;
  } catch (err) {
    console.warn("[auth] recovery upload deferred", err);
    try {
      localStorage.setItem(PENDING_RECOVERY_KEY, JSON.stringify(payload));
    } catch {
      /* storage full — the Settings warning will ask for a new code */
    }
    return false;
  }
}

/** Upload a recovery record that could not be saved earlier (call when signed in). */
export async function flushPendingRecovery(): Promise<void> {
  const raw = localStorage.getItem(PENDING_RECOVERY_KEY);
  if (!raw || !auth.currentUser) return;
  try {
    const p = JSON.parse(raw) as RecoveryPayload;
    if (p.uid !== auth.currentUser.uid) return; // another account — keep it for that one
    await uploadRecovery(p);
    localStorage.removeItem(PENDING_RECOVERY_KEY);
  } catch (err) {
    console.warn("[auth] pending recovery upload failed", err);
  }
}

/** Housekeeping after the signed-in user is known: finish uploads, drop legacy fields. */
export async function accountMaintenance(): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  await flushPendingRecovery();
  await dropLegacyRcHash(user.uid);
}

/** The id of a number's PIN-recovery lookup document (deleting an account). */
export function recoveryLookupId(phone: string): Promise<string> {
  return sha256hex(normalisePhone(phone));
}

/** This phone forgets a number's sign-in (the account was deleted). */
export function forgetLocalAccount(phone: string): void {
  removeLocalAccount(phone);
}

async function getUidByPhone(phone: string): Promise<string | null> {
  const h = await sha256hex(normalisePhone(phone));
  const snap = await getDoc(doc(firestore, "recoveryLookup", h));
  return snap.exists() ? (snap.data().uid as string) : null;
}

/** Remove the legacy fast hash of the recovery code and the plain phone (best-effort). */
async function dropLegacyRcHash(uid: string): Promise<void> {
  try {
    // Only when there is something old to remove (Google accounts have no record).
    const snap = await getDoc(doc(firestore, "shops", uid, "private", "recovery"));
    const d = snap.exists() ? snap.data() : null;
    if (!d || !("rcHash" in d || "phone" in d)) return;
    await updateDoc(doc(firestore, "shops", uid, "private", "recovery"), {
      rcHash: deleteField(),
      phone: deleteField(),
    });
  } catch {
    /* doc may not exist or rules may forbid — harmless */
  }
}

async function fetchRecovery(uid: string): Promise<{ encryptedPassword: string; v: number } | null> {
  const snap = await getDoc(doc(firestore, "shops", uid, "private", "recovery"));
  if (!snap.exists()) return null;
  const d = snap.data();
  if (typeof d.encryptedPassword !== "string") return null;
  return { encryptedPassword: d.encryptedPassword, v: d.v === 2 ? 2 : 1 };
}

/** Recovery scheme version stored for the signed-in account (1 = old short code). */
export async function getRecoveryVersion(): Promise<number | null> {
  const user = auth.currentUser;
  if (!user) return null;
  const r = await fetchRecovery(user.uid);
  return r ? r.v : 0;
}

// ── localStorage — which phones have been used on this device ─────────────────
// Stores only digits. No secrets whatsoever.

const LS_KEY = "bahi_local_accounts_v2";

function getLocalAccounts(): string[] {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function hasLocalAccount(phone: string): boolean {
  return getLocalAccounts().includes(normalisePhone(phone));
}

function addLocalAccount(phone: string): void {
  const list = getLocalAccounts();
  const d = normalisePhone(phone);
  if (!list.includes(d))
    localStorage.setItem(LS_KEY, JSON.stringify([...list, d]));
}

function removeLocalAccount(phone: string): void {
  localStorage.setItem(
    LS_KEY,
    JSON.stringify(
      getLocalAccounts().filter((p) => p !== normalisePhone(phone)),
    ),
  );
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Register a new account.
 * Returns recoveryCode — caller shows it once and NEVER stores it.
 */
export async function registerWithPhonePin(
  phone: string,
  pin: string,
): Promise<{ user: User; recoveryCode: string; recoverySaved: boolean }> {
  if (normalisePhone(phone).length !== 11) throw bahiError("bahi/bad-phone", "Invalid phone");
  if (!isValidNewPin(pin)) throw bahiError("bahi/bad-pin", `PIN must be ${NEW_PIN_LENGTH} digits`);
  const firebasePassword = await deriveFirebasePassword(pin, phone);
  const rc = generateRecoveryCode();

  const { user } = await createUserWithEmailAndPassword(
    auth,
    phoneToEmail(phone),
    firebasePassword,
  );

  // The account exists now; from here on nothing may throw away the code.
  addLocalAccount(phone);
  rememberPinLength(phone, pin.length);
  const recoverySaved = await saveRecovery(user.uid, phone, rc, firebasePassword);

  return { user, recoveryCode: rc, recoverySaved };
}

/**
 * Sign in with phone + PIN (primary login — works on any device).
 * Throws Firebase auth/wrong-password if PIN is incorrect.
 */
export async function signInWithPhonePin(
  phone: string,
  pin: string,
): Promise<User> {
  if (!isValidSignInPin(pin)) throw bahiError("bahi/bad-pin", "PIN must be 4 or 6 digits");
  const firebasePassword = await deriveFirebasePassword(pin, phone);
  const { user } = await signInWithEmailAndPassword(
    auth,
    phoneToEmail(phone),
    firebasePassword,
  );
  addLocalAccount(phone);
  rememberPinLength(phone, pin.length);
  void accountMaintenance();
  return user;
}

/**
 * Check the account PIN of the signed-in user without changing anything
 * (used to unlock the app lock when its PIN is forgotten). Needs internet.
 */
export async function verifyAccountPin(pin: string): Promise<boolean> {
  const user = auth.currentUser;
  const phone = phoneOfUser(user);
  if (!user || !phone) throw bahiError("bahi/not-signed-in", "Not signed in");
  if (!isValidSignInPin(pin)) return false;
  try {
    await reauthenticateWithCredential(
      user,
      EmailAuthProvider.credential(phoneToEmail(phone), await deriveFirebasePassword(pin, phone)),
    );
    return true;
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code ?? "";
    if (code === "auth/invalid-credential" || code === "auth/wrong-password") return false;
    throw err;
  }
}

/**
 * Change the account PIN (also used to upgrade a 4-digit PIN to 6 digits).
 * The recovery code is tied to the password, so a NEW recovery code is
 * issued — the caller must show it once.
 */
export async function changeAccountPin(
  currentPin: string,
  newPin: string,
): Promise<{ newRecoveryCode: string }> {
  const user = auth.currentUser;
  const phone = phoneOfUser(user);
  if (!user || !phone) throw bahiError("bahi/not-signed-in", "Not signed in");
  if (!isValidNewPin(newPin)) throw bahiError("bahi/bad-pin", `PIN must be ${NEW_PIN_LENGTH} digits`);
  if (!(await verifyAccountPin(currentPin))) throw bahiError("bahi/wrong-pin", "Wrong PIN");
  const newPassword = await deriveFirebasePassword(newPin, phone);
  const rc = generateRecoveryCode();
  await updatePassword(user, newPassword);
  rememberPinLength(phone, newPin.length);
  // If offline now, the new record is uploaded at the next start.
  await saveRecovery(user.uid, phone, rc, newPassword);
  return { newRecoveryCode: rc };
}

/**
 * Issue a new (v2, 80-bit) recovery code for the signed-in account. The
 * account PIN is needed because the code encrypts the account password.
 */
export async function regenerateRecoveryCode(pin: string): Promise<{ newRecoveryCode: string }> {
  const user = auth.currentUser;
  const phone = phoneOfUser(user);
  if (!user || !phone) throw bahiError("bahi/not-signed-in", "Not signed in");
  if (!(await verifyAccountPin(pin))) throw bahiError("bahi/wrong-pin", "Wrong PIN");
  const rc = generateRecoveryCode();
  await saveRecovery(user.uid, phone, rc, await deriveFirebasePassword(pin, phone));
  return { newRecoveryCode: rc };
}

/** Resolves once Firebase has restored the saved sign-in (works offline). */
export async function waitForAuthReady(): Promise<void> {
  try {
    await auth.authStateReady();
  } catch {
    /* ignore — treated as signed out */
  }
}

/** The phone number (digits) of an account made with phone + PIN, if any. */
export function phoneOfUser(user: Pick<User, "email"> | null | undefined): string | null {
  const m = /^(\d{11})@bahi\.app$/.exec(user?.email ?? "");
  return m ? m[1] : null;
}

/** The phone number (digits) of the signed-in account, if it was made with phone + PIN. */
export function currentAccountPhone(): string | null {
  return phoneOfUser(auth.currentUser);
}

// ── Google ────────────────────────────────────────────────────────────────────
// "Continue with Google": free (Firebase Auth), nothing to remember, and the
// Google account itself is the way back in on a new phone. Website: Firebase's
// popup. Android app: Google blocks sign-in inside app web views, so the
// phone's own account picker (Credential Manager, BahiAuth plugin) gives an
// ID token that Firebase accepts. Same Firebase user either way.

/**
 * The project's Google "Web client" ID (public, not a secret). Android needs
 * it to ask Google for a token Firebase accepts. Override with
 * VITE_GOOGLE_WEB_CLIENT_ID when the project changes.
 */
export const GOOGLE_WEB_CLIENT_ID: string =
  (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined) ||
  "186107264085-8qa476fvbd1u3int2gg6bleggd1hq87l.apps.googleusercontent.com";

function googleProvider(): GoogleAuthProvider {
  const p = new GoogleAuthProvider();
  // Always show the account list, so a shop phone with two Google accounts
  // never silently picks the wrong one.
  p.setCustomParameters({ prompt: "select_account" });
  return p;
}

/** Plugin errors into the same shape as Firebase's (code on the error). */
function nativeGoogleError(err: unknown): Error {
  const code = (err as { code?: string })?.code ?? "";
  if (code === "cancelled") return bahiError("auth/popup-closed-by-user", "Cancelled");
  if (code === "no_account") return bahiError("bahi/no-google-account", "No Google account on this phone");
  if (code === "not_configured") return bahiError("bahi/google-not-set-up", "Google sign-in is not set up");
  return bahiError("bahi/google-failed", (err as Error)?.message || "Google sign-in failed");
}

async function nativeGoogleCredential(): Promise<AuthCredential> {
  try {
    const r = await withSystemPrompt(() => BahiAuth.googleSignIn({ clientId: GOOGLE_WEB_CLIENT_ID }));
    return GoogleAuthProvider.credential(r.idToken);
  } catch (err) {
    throw nativeGoogleError(err);
  }
}

/** The Google email linked to this user, if any. */
export function googleEmailOf(user: Pick<User, "providerData"> | null | undefined): string | null {
  return user?.providerData.find((p) => p.providerId === "google.com")?.email ?? null;
}

/** What to show as "who is signed in": the Google email, else the phone number. */
export function accountLabel(user: Pick<User, "email" | "providerData"> | null | undefined): string {
  const g = googleEmailOf(user);
  if (g) return g;
  const phone = phoneOfUser(user);
  if (phone) return formatPakistaniPhone(phone);
  return user?.email ?? "";
}

/** Sign in (or make a new account) with Google. */
export async function signInWithGoogle(): Promise<User> {
  const cred = isNativeApp()
    ? await signInWithCredential(auth, await nativeGoogleCredential())
    : await withSystemPrompt(() => signInWithPopup(auth, googleProvider()));
  void accountMaintenance();
  return cred.user;
}

/**
 * Add Google to the signed-in phone + PIN account. The account (and every
 * record) stays the same; from now on either way signs in. Fails with
 * auth/credential-already-in-use when that Google account already has its own
 * Bahi account — nothing is merged or lost in that case.
 */
export async function linkGoogle(): Promise<User> {
  const user = auth.currentUser;
  if (!user) throw bahiError("bahi/not-signed-in", "Not signed in");
  if (googleEmailOf(user)) return user;
  const r = isNativeApp()
    ? await linkWithCredential(user, await nativeGoogleCredential())
    : await withSystemPrompt(() => linkWithPopup(user, googleProvider()));
  await r.user.reload().catch(() => {});
  return auth.currentUser ?? r.user;
}

/**
 * Let another phone sign in to this Google account WITHOUT the owner's Google
 * password: give the account a phone number + PIN as a second way in. Same
 * account, same khata. Used when two people run the shop from their own
 * phones. No recovery code: Google is the way back in if the PIN is lost
 * (setPhonePinWithGoogle).
 */
export async function addPhoneSignIn(phone: string, pin: string): Promise<User> {
  const user = auth.currentUser;
  if (!user || !googleEmailOf(user)) throw bahiError("bahi/not-signed-in", "Not signed in with Google");
  if (phoneOfUser(user)) return user;
  if (normalisePhone(phone).length !== 11) throw bahiError("bahi/bad-phone", "Invalid phone");
  if (!isValidNewPin(pin)) throw bahiError("bahi/bad-pin", `PIN must be ${NEW_PIN_LENGTH} digits`);
  const cred = EmailAuthProvider.credential(phoneToEmail(phone), await deriveFirebasePassword(pin, phone));
  try {
    await linkWithCredential(user, cred);
  } catch (err) {
    if ((err as { code?: string })?.code !== "auth/requires-recent-login") throw err;
    // Signed in long ago: one more Google tap, then try again.
    if (!(await confirmWithGoogle())) throw bahiError("auth/user-mismatch", "Another Google account");
    await linkWithCredential(user, cred);
  }
  addLocalAccount(phone);
  rememberPinLength(phone, pin.length);
  await user.reload().catch(() => {});
  return auth.currentUser ?? user;
}

/**
 * Forgot the phone sign-in PIN of an account that also has Google: sign in
 * to Google again, then set a new PIN. The other phones use the new PIN.
 */
export async function setPhonePinWithGoogle(newPin: string): Promise<void> {
  const user = auth.currentUser;
  const phone = phoneOfUser(user);
  if (!user || !phone || !googleEmailOf(user)) throw bahiError("bahi/not-signed-in", "Not signed in with Google");
  if (!isValidNewPin(newPin)) throw bahiError("bahi/bad-pin", `PIN must be ${NEW_PIN_LENGTH} digits`);
  if (!(await confirmWithGoogle())) throw bahiError("auth/user-mismatch", "Another Google account");
  await updatePassword(user, await deriveFirebasePassword(newPin, phone));
  rememberPinLength(phone, newPin.length);
}

/**
 * Prove it is the owner by signing in to Google again (used when the app-lock
 * PIN is forgotten). True only for the SAME account that owns this shop;
 * false when another Google account was picked.
 */
export async function confirmWithGoogle(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !googleEmailOf(user)) throw bahiError("bahi/not-signed-in", "Not signed in with Google");
  try {
    if (isNativeApp()) await reauthenticateWithCredential(user, await nativeGoogleCredential());
    else await withSystemPrompt(() => reauthenticateWithPopup(user, googleProvider()));
    return true;
  } catch (err) {
    const code = (err as { code?: string })?.code ?? "";
    if (code === "auth/user-mismatch") return false;
    throw err;
  }
}

/**
 * Reset a forgotten PIN using the recovery code.
 * Issues a NEW recovery code — caller shows it once.
 */
export async function resetPinWithRecoveryCode(
  phone: string,
  recoveryCode: string,
  newPin: string,
): Promise<{ user: User; newRecoveryCode: string }> {
  const rc = normaliseRecoveryCode(recoveryCode);
  if (!isValidNewPin(newPin)) throw bahiError("bahi/bad-pin", `PIN must be ${NEW_PIN_LENGTH} digits`);

  const uid = await getUidByPhone(phone);
  if (!uid)
    throw Object.assign(new Error("Is number ka koi account nahi mila"), {
      code: "bahi/no-account",
    });

  const recovery = await fetchRecovery(uid);
  if (!recovery)
    throw Object.assign(new Error("Recovery data nahi mili"), {
      code: "bahi/no-recovery",
    });

  // Verify the code by decrypting: AES-GCM fails authentication on a wrong key.
  let oldPassword: string;
  try {
    oldPassword = await decryptWithRC(recovery.encryptedPassword, rc, phone, RC_ITERATIONS[recovery.v]);
  } catch {
    throw Object.assign(new Error("Recovery code galat hai"), {
      code: "bahi/wrong-rc",
    });
  }

  // Sign in with old password
  const { user } = await signInWithEmailAndPassword(
    auth,
    phoneToEmail(phone),
    oldPassword,
  );

  // New PIN → new Firebase password → new RC
  const newFirebasePassword = await deriveFirebasePassword(newPin, phone);
  const newRC = generateRecoveryCode();

  await updatePassword(user, newFirebasePassword);
  await saveRecovery(uid, phone, newRC, newFirebasePassword);
  addLocalAccount(phone);
  rememberPinLength(phone, newPin.length);

  return { user, newRecoveryCode: newRC };
}

/** Sign out. Optionally removes phone from this device's account list. */
export async function signOutAccount(phone?: string): Promise<void> {
  if (phone) removeLocalAccount(phone);
  // Let the next Google sign-in show the account list again (Android).
  if (isNativeApp()) await BahiAuth.googleSignOut().catch(() => {});
  await fbSignOut(auth);
}

export function getCurrentUser(): User | null {
  return auth.currentUser;
}

export function onAuthChange(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}
