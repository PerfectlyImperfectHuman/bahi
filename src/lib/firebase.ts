import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { initializeFirestore } from "firebase/firestore";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";

// These keys are safe to be public — security is enforced by Firestore Rules
// (see firestore.rules in the repo root; they MUST be deployed).
const firebaseConfig = {
  apiKey: "AIzaSyC_ZdQwxBp8suZWwvoZW62pftFTzhPLunU",
  authDomain: "bahi---digital-khata.firebaseapp.com",
  projectId: "bahi---digital-khata",
  storageBucket: "bahi---digital-khata.firebasestorage.app",
  messagingSenderId: "186107264085",
  appId: "1:186107264085:web:107879ea6cb3bae6f0e8dc",
};

const app = initializeApp(firebaseConfig);

// Optional App Check (web only): proves requests come from the real app, which
// blocks scripted PIN guessing and abuse of the public API key. Off unless a
// reCAPTCHA Enterprise site key is set at build time (VITE_APPCHECK_SITE_KEY).
// Turn on enforcement in the Firebase console only after the app with the key
// has been live for a while — see AUDIT_AND_ROADMAP.md (App Check).
const appCheckKey = import.meta.env.VITE_APPCHECK_SITE_KEY as string | undefined;
const isNativeApp = !!(globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();
if (appCheckKey && !isNativeApp && typeof window !== "undefined") {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(appCheckKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (err) {
    console.warn("[app-check] not started", err);
  }
}

export const auth = getAuth(app);

// ignoreUndefinedProperties: a field set to `undefined` (e.g. an optional
// cheque partyId) used to make every write of that record fail, so it never
// reached the cloud. The local outbox (db.ts) is the offline store, so the
// default in-memory Firestore cache is intentional.
export const firestore = initializeFirestore(app, {
  ignoreUndefinedProperties: true,
});
