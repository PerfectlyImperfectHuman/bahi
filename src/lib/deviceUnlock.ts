/**
 * deviceUnlock.ts — open Bahi with what the shopkeeper already uses to open
 * the phone: fingerprint, face, pattern or the phone's own PIN.
 *
 * Android app: the native BahiAuth plugin (BiometricPrompt, or the phone's
 * lock screen on older phones). Website/PWA: WebAuthn with the phone's
 * built-in authenticator, user verification required. Either way it is a
 * gate on THIS phone only, like the app-lock PIN itself — the choice is kept
 * in localStorage, never synced to other phones or put in backups.
 *
 * Free: nothing leaves the phone. Kept small and free of Firebase so the lock
 * screen opens at once.
 */
import { Capacitor, registerPlugin } from "@capacitor/core";

export interface BahiAuthPlugin {
  googleSignIn(o: { clientId: string; silent?: boolean }): Promise<{ idToken: string; email?: string; name?: string }>;
  googleSignOut(): Promise<void>;
  unlockAvailable(): Promise<{ available: boolean; biometric: boolean }>;
  unlock(o: { title: string; subtitle?: string }): Promise<{ ok: boolean }>;
}

export const BahiAuth = registerPlugin<BahiAuthPlugin>("BahiAuth");
export const isNativeApp = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";

// ── "A system screen is open" — so coming back from it does not re-lock ─────
// The phone's lock screen, the Google account picker and the sign-in popup
// can put Bahi in the background for a while. That must not count as "left
// the app" (App.tsx re-locks after a minute away).
let promptOpenSince = 0;
let promptClosedAt = 0;
export function markSystemPrompt(open: boolean): void {
  if (open) promptOpenSince = Date.now();
  else {
    promptOpenSince = 0;
    promptClosedAt = Date.now();
  }
}
/** True while such a screen is open, and for a few seconds after it closes. */
export function systemPromptActive(now = Date.now()): boolean {
  return promptOpenSince > 0 || now - promptClosedAt < 5_000;
}
export async function withSystemPrompt<T>(fn: () => Promise<T>): Promise<T> {
  markSystemPrompt(true);
  try {
    return await fn();
  } finally {
    markSystemPrompt(false);
  }
}

// ── The setting (this phone only) ───────────────────────────────────────────

const KEY = "bahi_device_unlock_v1";
type Saved = { kind: "native" } | { kind: "webauthn"; id: string };

function read(): Saved | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null") as Saved | null;
    if (v?.kind === "native" || (v?.kind === "webauthn" && typeof v.id === "string" && v.id)) return v;
  } catch {
    /* ignore */
  }
  return null;
}

export function deviceUnlockOn(): boolean {
  const v = read();
  if (!v) return false;
  // A setting saved by the other build (website vs app) does not apply here.
  return isNativeApp() ? v.kind === "native" : v.kind === "webauthn";
}

export function turnOffDeviceUnlock(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/** Whether this phone can do it: a screen lock is set (app), or a built-in authenticator exists (web). */
export async function deviceUnlockAvailable(): Promise<boolean> {
  try {
    if (isNativeApp()) return (await BahiAuth.unlockAvailable()).available;
    if (typeof window === "undefined" || !window.PublicKeyCredential || !window.isSecureContext) return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

// ── WebAuthn helpers ────────────────────────────────────────────────────────

const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** authenticatorData flags: bit 0 = user present, bit 2 = user verified. */
export function userVerified(authData: ArrayBuffer | Uint8Array): boolean {
  const a = authData instanceof Uint8Array ? authData : new Uint8Array(authData);
  return a.length > 32 && (a[32] & 0x05) === 0x05;
}

export type UnlockResult = "ok" | "cancelled" | "unavailable" | "failed";

function resultOf(err: unknown): UnlockResult {
  const code = (err as { code?: string })?.code ?? "";
  const name = (err as { name?: string })?.name ?? "";
  if (code === "cancelled" || name === "NotAllowedError" || name === "AbortError") return "cancelled";
  if (code === "unavailable" || name === "NotSupportedError" || name === "InvalidStateError") return "unavailable";
  return "failed";
}

/**
 * Turn it on. Asks the phone once (so the person sees it working) and saves
 * the choice. Returns "ok" only when that check passed.
 */
export async function turnOnDeviceUnlock(text: { title: string; subtitle?: string; shop: string }): Promise<UnlockResult> {
  try {
    if (isNativeApp()) {
      const r = await withSystemPrompt(() => BahiAuth.unlock({ title: text.title, subtitle: text.subtitle }));
      if (!r.ok) return "failed";
      localStorage.setItem(KEY, JSON.stringify({ kind: "native" } satisfies Saved));
      return "ok";
    }
    const cred = (await withSystemPrompt(() =>
      navigator.credentials.create({
        publicKey: {
          challenge: random(32),
          rp: { name: "Munshi" },
          user: { id: random(16), name: text.shop || "Munshi", displayName: text.shop || "Munshi" },
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -257 },
          ],
          authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
          timeout: 60_000,
          attestation: "none",
        },
      }),
    )) as PublicKeyCredential | null;
    if (!cred) return "cancelled";
    localStorage.setItem(KEY, JSON.stringify({ kind: "webauthn", id: b64(cred.rawId) } satisfies Saved));
    return "ok";
  } catch (err) {
    return resultOf(err);
  }
}

/** Ask the phone to confirm it is the owner. */
export async function unlockWithDevice(text: { title: string; subtitle?: string }): Promise<UnlockResult> {
  const saved = read();
  if (!saved || !deviceUnlockOn()) return "unavailable";
  try {
    if (saved.kind === "native") {
      const r = await withSystemPrompt(() => BahiAuth.unlock({ title: text.title, subtitle: text.subtitle }));
      return r.ok ? "ok" : "failed";
    }
    const got = (await withSystemPrompt(() =>
      navigator.credentials.get({
        publicKey: {
          challenge: random(32),
          allowCredentials: [{ type: "public-key", id: unb64(saved.id) }],
          userVerification: "required",
          timeout: 60_000,
        },
      }),
    )) as PublicKeyCredential | null;
    if (!got) return "cancelled";
    const res = got.response as AuthenticatorAssertionResponse;
    return b64(got.rawId) === saved.id && userVerified(res.authenticatorData) ? "ok" : "failed";
  } catch (err) {
    return resultOf(err);
  }
}
