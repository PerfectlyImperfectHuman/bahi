/**
 * cloud.ts — the one door to Firebase (sign-in and sync).
 *
 * Firebase is the biggest part of the app (~470 KB). Shops that never sign in
 * don't need it at all, and shops that do don't need it before the first
 * screen is drawn. So it is downloaded on first use, through here.
 */
import type { User } from "firebase/auth";

type Cloud = typeof import("./cloudEntry");
let loading: Promise<Cloud> | null = null;

export function loadCloud(): Promise<Cloud> {
  return (loading ??= import("./cloudEntry"));
}

/** Like onAuthChange, but loads Firebase first. Returns an unsubscribe that works at any time. */
export function watchAuth(cb: (user: User | null) => void): () => void {
  let unsub: (() => void) | null = null;
  let stopped = false;
  void loadCloud().then((m) => {
    if (!stopped) unsub = m.onAuthChange(cb);
  });
  return () => {
    stopped = true;
    unsub?.();
  };
}

/** Same rule as authService, without loading Firebase (used while typing a PIN). */
export const isValidSignInPin = (pin: string) => /^(\d{4}|\d{6})$/.test(pin);
