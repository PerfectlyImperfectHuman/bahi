# Sign-in and unlock: how it works and what to set up

Everything here is free. There is no SMS, so there is nothing to pay per sign-in.

## What the shopkeeper sees

**First open: three short screens, only the first one is needed**

1. **"Welcome! What is your shop called?"** One box, the shop's name. Under
   it, optional chips for the kind of shop (kiryana, medical store…). The chip
   picks how much of the app shows (Simple / Advanced / Pro), and a one-line
   "Bahi will start as Simple. Change" opens the levels if they want to choose.
   No phone number, no address: those stay in More → Shop details for later.
2. **"Keep your khata safe"**: **Continue with Google**, a small "Use phone
   number and PIN instead", and **Later**.
3. **"Lock Bahi with your fingerprint?"**: **Turn on** / **Not now**. This is
   shown only if the phone has a fingerprint or screen lock.

At the bottom of screen 1, **Used Bahi on another phone?** opens "Get your
khata back": Continue with Google, "I used a phone number and PIN" (goes
straight to the PIN, no "new or existing?" question), or "Restore a backup
file". After signing in, the shop's name and kind come back from the account
by themselves (see *Shop details in the account* below), so nothing is typed
twice.

**Saving the khata to the cloud later (More → Account & cloud)**

1. One big **Continue with Google** button. There is no PIN, code or password
   to remember. On a new phone, the same button brings the whole khata back.
2. **Use phone number and PIN instead**, for shops without a Google account:
   phone + 6-digit PIN with a one-time recovery code, unchanged.
3. People already on phone + PIN see **Add Google so you never get locked
   out**. It keeps the same account (same Firebase uid), so every record stays.

**Opening the app (More → App lock)**

1. **Open with fingerprint or phone lock** is the main switch. It needs no
   Bahi PIN: the phone's own lock (fingerprint, face, pattern or phone PIN) is
   the lock. If the finger doesn't work, the phone itself offers its
   pattern/PIN, so there is always a way in.
2. **Bahi PIN (optional)**, under it. A 4-digit PIN only Bahi knows. Needed
   only for a phone with no screen lock, or for staff mode. The PIN pad is
   hidden behind "Set a Bahi PIN" until they want one.
3. With the fingerprint only, the lock screen is just the shop's name and one
   big fingerprint button. **Can't open?** explains the ways back in (the phone's
   lock, Google, or removing the lock without deleting any records).
4. With both, the PIN pad shows and the fingerprint opens it on its own.
5. **Forgot the app PIN?** With Google: **Open with Google** (same account →
   the lock comes off at once). Otherwise the account PIN or the 48-hour wait.
6. In **staff mode** the fingerprint/phone-lock option is off. Staff may know
   the phone's own lock, and it would open the shop as the owner.

**Two people, two phones, one shop**

- Each person uses Bahi on **their own phone**. Both phones are signed in to
  the **same account**, so both show the same khata and stay up to date.
- Each phone has **its own fingerprint lock**. It is a setting of that phone
  (localStorage), never synced, never in backups, and Bahi never sees a
  fingerprint: the phone checks it and only says yes or no. So person A's
  finger opens phone A, person B's finger opens phone B.
- How the second phone signs in (More → Account → "Using Bahi on another phone
  too?" explains it on screen):
  - **Same Google account**: easiest if they share it.
  - **Keeping the owner's Google private**: the owner taps **Set a phone number
    and PIN** and chooses any mobile number + a 6-digit PIN. This is added to
    the same account as a second way in (Firebase account linking). On the other
    phone: "Used Bahi on another phone?" → "I used a phone number and PIN".
    If that PIN is forgotten, the owner taps **Forgot this PIN? Set a new one**
    (confirms with Google) and tells them the new one. A number that already
    has its own Bahi account cannot be used, and it says so.
- **One phone shared at the counter** is different: that is **Staff accounts**
  (Pro), where each worker has a staff PIN and limited rights.

**Shops that tapped "Later" (not signed in)**

- **The ask comes back once there is something to lose.** At 15, then 75, then
  300 customers + entries, a sheet says "Khata only on this phone: 16
  customers and 40 entries are saved only here…" with Continue with Google
  right there, phone number, and **Not now**. Each step asks once. If someone
  comes back after a long time, they get one sheet, not three. Between steps,
  the small banner on the Khata home keeps reminding (snoozed 3 days by its ✕),
  and its button opens the sign-in sheet directly. Never in staff mode.
- **Daily backup file (Android app, on by default):** once a day (8 seconds
  after opening, and when Bahi goes to the background) the whole khata is
  written to `Documents/Bahi/Bahi backup.json`. This survives Clear data,
  uninstalling Bahi, and a broken app. Restore: Backup → Restore → Documents →
  Bahi. Details (`src/lib/backupFile.ts`):
  - Once a week the previous daily file is kept as `Bahi backup - last week.json`.
  - If the khata suddenly has under half the records of the last file (and the
    file had at least 20), the good file is not overwritten. Today's copy goes
    to `Bahi backup - new.json` instead. After a week of that it was clearly
    meant: the big file is kept as `Bahi backup - before <date>.json` and the
    main file follows the shop again.
  - After a reinstall, Android 11+ won't let the new install replace the old
    file. Bahi keeps it and writes `Bahi backup 2.json` beside it.
  - Android 10 and older need the storage permission. Bahi never asks for it by
    itself. The Backup page shows **Allow** instead.
  - It is plain JSON with no PIN or FBR token. On Android 11+ other apps can't
    read it without asking the person. On Android 10 and older, apps with
    storage permission can.
  - It is on the phone, so a lost phone loses it too. The page says so, and the
    sign-in ask above still runs.

**Shop details in the account**

Settings stay on each phone, but the shop's **name, owner, phone, address,
kind/level, payment details, bill footer and currency** are also kept in the
account (`shops/{uid}/profile/main`). A phone that signs in gets them, and a
change on one phone reaches the others. When both phones changed them, the
newer change wins. A phone that **joins** an account that already has a shop
always takes the account's details first, even if something was typed on the
new phone a minute before, so a new phone can never rename the shop or drop
it from Pro to Simple. App lock, PINs, dark mode, printer and other phone
settings are never uploaded (the Firestore rule only allows the listed fields).

## How it is built

| Piece | Where |
|---|---|
| Google sign-in, link, re-check | `src/lib/authService.ts`: `signInWithGoogle`, `linkGoogle`, `confirmWithGoogle`, `googleEmailOf`, `accountLabel`, `phoneOfUser` |
| Website | Firebase `signInWithPopup` / `linkWithPopup` / `reauthenticateWithPopup` (account list always shown) |
| Android app | Google blocks sign-in inside app web views. The native `BahiAuth` plugin (`android/.../BahiAuthPlugin.java`) uses Android Credential Manager ("Sign in with Google" sheet), gets an ID token, and Firebase `signInWithCredential` / `linkWithCredential` uses it |
| Fingerprint / phone lock | `src/lib/deviceUnlock.ts`. **Android:** `BahiAuth.unlock`: BiometricPrompt with biometrics + screen lock (Android 11+), the Android 10 equivalent, and the phone's lock screen on Android 7–9. **Website:** WebAuthn with the phone's built-in authenticator and user verification required |
| Not re-locking after the phone's own screen | `markSystemPrompt` / `systemPromptActive`. App.tsx ignores time spent in the fingerprint or Google screens |
| Second way in for other phones | `addPhoneSignIn` (links `{phone}@bahi.app` + PIN-derived password to the Google account), `setPhonePinWithGoogle` (new PIN after a Google check). UI: `OtherPhones` in `Account.tsx` |
| Shop details in the account | `src/lib/shopProfile.ts` (`decideProfile`, `syncShopProfile`, `watchShopProfile`), `PROFILE_KEYS` in `src/data/settings.ts`, started by `syncService` on sign-in |
| Screens | `src/screens/start/FirstRun.tsx` (the three steps + "Get your khata back"), `src/ui/GoogleButton.tsx`, `src/screens/more/Account.tsx` (start step, Add Google card, `OtherPhones`), `src/screens/lock/PinLock.tsx` (PIN or fingerprint-only screen), `LockPage` in `src/screens/more/MoreRoutes.tsx` |
| Tests | `src/test/login.test.ts` (19), `src/test/shopProfile.test.ts`, and `src/test/emulator.test.ts`: real Firebase Auth + Firestore emulators with the real rules (Google sign-in, second phone by number + PIN → same account, new PIN via Google, taken number refused, shop details to a new phone, other accounts refused). Run it with the emulators up: `BAHI_EMU=1 npx vitest run src/test/emulator.test.ts`. A build made with `VITE_FIREBASE_EMULATORS=1` talks to the emulators (never ship that build) |

The Google "Web client ID" is public, not a secret. It is in
`GOOGLE_WEB_CLIENT_ID` and can be overridden with `VITE_GOOGLE_WEB_CLIENT_ID`.

## What to set up (one time, free)

**Firestore rules: deploy them again.** The shop-details and delete-account
rules are new. Until they are deployed, shop details don't travel between
phones and "Delete my account" stops with an error before deleting anything
(nothing else breaks): `npx firebase-tools deploy --only firestore:rules --project bahi---digital-khata`.

**Google Play:** the Play-installed app is signed with Google's key, so its
SHA-1 must be added to Firebase too. See `docs/PLAY_STORE.md`, step 4.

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
