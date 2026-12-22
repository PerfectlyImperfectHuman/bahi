# Sign-in and unlock: how it works and what to set up

Everything here is free. There is no SMS, so there is nothing to pay per sign-in.

## What the shopkeeper sees

**Saving the khata to the cloud (More → Account & cloud, or "Sign in to get my
khata back" on the first screen)**

1. One big **Continue with Google** button. They pick their Google account and
   that's it. There is no PIN, code or password to remember. On a new phone,
   the same button brings the whole khata back.
2. A small link, **Use phone number and PIN instead**, for shops without a
   Google account. This is the old phone + 6-digit PIN sign-in with its one-time
   recovery code. It is unchanged.
3. People already using phone + PIN see **Add Google so you never get locked
   out** on the Account page. Adding Google keeps the same account (same
   Firebase uid), so every record stays. After that, either way signs in. If
   that Google account already has its own Bahi khata, they get a clear message
   and nothing is merged or lost.

**Opening the app (More → App lock)**

1. They still set a 4-digit app PIN once, which is the fallback.
2. Then they turn on **Open with fingerprint or phone lock**. From then on,
   Bahi asks the phone itself when it opens. That means the fingerprint, face,
   pattern or phone PIN they already use all day. The PIN pad stays underneath
   for when the finger is wet or the phone's lock is changed.
3. The App lock settings page also opens with the fingerprint, so the PIN is
   never needed day to day.
4. **Forgot the app PIN?** If the shop signed in with Google: **Open with
   Google**. They pick the same Google account, the lock comes off at once, and
   they set a new PIN. There is no 48-hour wait. If they pick a different
   Google account, it says so and the lock stays. The account-PIN way and the
   48-hour wait are still there for phone-number shops.
5. In **staff mode** the fingerprint/phone-lock option is off. Staff may know
   the phone's own lock, and it would open the shop as the owner.

The fingerprint setting belongs to the phone. It is never synced to other
phones or put in backups.

## How it is built

| Piece | Where |
|---|---|
| Google sign-in, link, re-check | `src/lib/authService.ts`: `signInWithGoogle`, `linkGoogle`, `confirmWithGoogle`, `googleEmailOf`, `accountLabel`, `phoneOfUser` |
| Website | Firebase `signInWithPopup` / `linkWithPopup` / `reauthenticateWithPopup` (account list always shown) |
| Android app | Google blocks sign-in inside app web views. The native `BahiAuth` plugin (`android/.../BahiAuthPlugin.java`) uses Android Credential Manager ("Sign in with Google" sheet), gets an ID token, and Firebase `signInWithCredential` / `linkWithCredential` uses it |
| Fingerprint / phone lock | `src/lib/deviceUnlock.ts`. **Android:** `BahiAuth.unlock`: BiometricPrompt with biometrics + screen lock (Android 11+), the Android 10 equivalent, and the phone's lock screen on Android 7–9. **Website:** WebAuthn with the phone's built-in authenticator and user verification required |
| Not re-locking after the phone's own screen | `markSystemPrompt` / `systemPromptActive`. App.tsx ignores time spent in the fingerprint or Google screens |
| Screens | `src/screens/more/Account.tsx` (`GoogleButton`, start step, Add Google card), `src/screens/lock/PinLock.tsx`, `LockPage` in `src/screens/more/MoreRoutes.tsx` |
| Tests | `src/test/login.test.ts` (19). The browser check `loginprobe.cjs` uses a virtual fingerprint reader |

The Google "Web client ID" is public, not a secret. It is in
`GOOGLE_WEB_CLIENT_ID` and can be overridden with `VITE_GOOGLE_WEB_CLIENT_ID`.

## What to set up (one time, free)

**Website: nothing.** As of 22 Dec 2026 the Firebase project already has the
Google provider on, and `shop-management-software.vercel.app` is an authorised
domain. `vercel.json` now allows Google's sign-in script (`apis.google.com`)
and window. Deploying main updates it.

**Android app: add the app's SHA-1 fingerprints to Firebase.** Without it,
Google sign-in on the APK fails. The website is not affected.

1. Get the SHA-1 of every key the APK is signed with:
   - Debug builds (Android Studio "Run"): in the `android` folder run
     `gradlew signingReport` (Windows) or `./gradlew signingReport`, and copy
     the `SHA1` line for `debug`.
   - Your release keystore: `keytool -list -v -keystore your-release.jks -alias your-alias`.
   - If the app is on Google Play with Play App Signing: Play Console → your app
     → Test and release → Setup → App integrity → App signing key certificate →
     SHA-1.
2. Firebase console → ⚙ Project settings → General → Your apps.
   - If there is no Android app: Add app → Android → package name
     `com.bahi.digitalkhata` → paste the SHA-1 → Register. You don't need to
     download `google-services.json`.
   - If there is one: open it → Add fingerprint → paste each SHA-1.
3. Wait about 5 minutes, then try Continue with Google in the app.

If the APK says "No Google account found" or "Google sign-in did not work"
although the phone has a Google account and internet, the SHA-1 of the key
that signed that APK is missing.

Optional: Firebase → Authentication → Sign-in method → Google → "Public-facing
name". Set it to "Bahi" so Google's screen says Bahi instead of the project id.
