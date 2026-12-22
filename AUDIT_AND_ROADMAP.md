# Bahi: Audit, Redesign and Roadmap

This is the working file for whoever (human or AI) continues this project. It records:
- what the repository contained;
- what was wrong with it;
- what was changed and why;
- what must still happen before shopkeepers can trust it with their only copy of their khata;
- the feature roadmap for the three tiers.

Read `CONTEXT.md` first for the short version and the rules.

Branch: `claude/affectionate-sagan-pmt5dj`.

---

## 1. What the repository contained (before this work)

**Product.** Bahi is a digital bahi khata (udhar ledger) plus a shop manager for Pakistani shops.
- Web PWA on Vercel (`shop-management-software.vercel.app`).
- Android APK through Capacitor 8 (`android/`, appId `com.bahi.digitalkhata`, served from `https://bahi.digitalkhata`).

**Stack.** React 18, TypeScript, Vite 5, Tailwind 3, Dexie 4 (IndexedDB), Firebase 12 (Auth and Firestore), Radix, framer-motion, sonner, react-router 7 (BrowserRouter), lucide.

**Modes**, defined in `src/lib/modeConfig.ts` and stored in `settings.shopType`; the legacy value `"kiryana"` means Simple. Originally the order was Simple < Pro < Advanced. At the owner's request it is now:

| Mode | Rank | Features |
|---|---|---|
| Simple | 0 | Dashboard, customers and udhar, products, payments, settings |
| Advanced | 1 | Adds suppliers, POS, transaction history, daily close |
| Pro (top tier) | 2 | Adds reports (P&L) and cheques |

Migration: `settings.modeScheme` marks the new meaning (2). On boot, `initSettings()` runs `migrateModeScheme()` once: an old stored `"pro"` becomes `"advanced"` and an old `"advanced"` becomes `"pro"`, so every shop keeps exactly its features. Imported backup files (and the legacy cloud backup) without `modeScheme: 2` are translated the same way. Settings are device-local and never synced, so there is no cross-device double swap. Phones still on an older app version will show the old labels until updated.

**Pages** (`src/pages`):
- Dashboard
- Customers, CustomerLedger (including kist plans)
- NewTransaction (udhar and wapsi)
- Products
- SaleReceipt (POS)
- TransactionHistory
- DailyClose (with expenses)
- Suppliers, SupplierLedger
- Cheques
- Reports
- Settings
- FirstRun
- PinLock

**Components.** Layout, AccountModal (phone + PIN cloud account), BarcodeScanner, LowStockBanner (unused), ModeGuard, ErrorBoundary, and `ui/`.

**Library modules** (all in `src/lib/`):
- `db.ts`: about 1,000 lines. Every table and every operation lived here.
- `syncService.ts`
- `firestoreListeners.ts`
- `cloudBackup.ts`
- `authService.ts`: phone + 4-digit PIN. The PIN goes through PBKDF2 to become a Firebase email/password. Recovery codes are stored AES-GCM encrypted.
- `firebase.ts`
- `i18n.ts`: en and ur dictionaries.
- `notifications.ts`
- `registerSW.ts`
- `utils.ts`

**Service workers.**
- `public/sw-firebase-passthrough.js` was active.
- `public/sw.js` was an old one.

**No tests and no CI.**

---

## 2. Problems found

Severity tags:
- **DATA LOSS**: can silently destroy or corrupt shop data.
- **WRONG**: shows wrong numbers.
- **BUG**: broken behaviour.

### Data safety

1. **DATA LOSS.** Signing in on a phone ran `restoreFromCloud()`, which **replaced all local data** with the cloud snapshot. Any entries made offline, or newer than the snapshot, were wiped.
2. **DATA LOSS.** Auto-backup ran on every tab hide or close and **overwrote the cloud backup with whatever the device had**. A freshly installed or empty phone that was signed in replaced the good backup with an empty one.
3. **DATA LOSS.** The whole-table JSON backups had two failures:
   - They had a 1 MB Firestore document limit; bigger shops silently failed to back up.
   - They were incomplete: no kists, installments or cheques.
4. **DATA LOSS.** The sync queue dropped items after 10 failed retries, so those changes never reached the cloud.
5. **DATA LOSS.** Cheques (and any record with an `undefined` field) **never synced**. Firestore rejects `undefined` values, and the error was swallowed.
6. **DATA LOSS.** Multi-step writes were not atomic. A sale wrote the transaction, then updated stock item by item, then queued the sync, each step separately. A crash or close in between left half a sale.
7. **DATA LOSS.** File export and import had three problems:
   - Import replaced everything with no preview and no undo.
   - Export missed kists, installments and cheques.
   - Inside the Android app, the export download link **did nothing at all**, so users believed they had backups.
8. **DATA LOSS.** "Clear all data" cleared only 5 tables locally. With sync on, deleted data came back, or stale data was left behind.
9. **DATA LOSS.** Deletes were permanent and immediate: customer with all their history, transaction, product.
10. **BUG.** Saving awaited `setDoc` (the network). On a bad connection the Save button hung forever.
11. **BUG.** Echo suppression by device id meant reinstalling the app on the same phone never pulled its own cloud data back.
12. **BUG.** Every app start re-read every Firestore document (slow, and costly at scale).

### Wrong numbers

13. **WRONG.** Dates used `toISOString().split("T")[0]` and `new Date("YYYY-MM-DD")`, which are UTC. In Pakistan (UTC+5):
    - entries made between 00:00 and 05:00 landed on the previous day;
    - date filters and daily close were off by a day;
    - "today" was yesterday until 5 am.
14. **WRONG.** Customer balances were computed differently on different pages.
    - The ledger's running balance treated every non-credit entry (including cash sales) as a payment.
    - A cash sale to a named customer reduced their udhar.
15. **WRONG.** Stock was stored as a number and edited in place.
    - It was clamped at 0.
    - Deleting a sale did not restore stock.
    - Two phones selling the same item overwrote each other's stock (last write wins).
16. **WRONG.** Kist plan problems:
    - Installments were `round(total/count)`, so their sum did not equal the total, and the last installment could be zero or negative.
    - Monthly dues from the 31st overflowed (31 Jan plus 1 month became 3 Mar).
17. **WRONG.** Report problems:
    - P&L COGS was never computed (it looked for `productId` and `quantity`, which the POS never saved).
    - "Last 6 months" was an arbitrary slice of an unordered map.
    - Revenue included tax.
18. **WRONG.** Money was summed with floats (0.1 + 0.2 errors), and POS tax was not rounded.
19. **WRONG.** Amount parsing accepted `"1e5"`, negative numbers and `NaN`. The POS discount could exceed the subtotal.

### Broken behaviour

20. **BUG.** The mode was stored in two contexts. Choosing Pro on first run left Pro pages locked until the app was reloaded.
21. **BUG.** The Dashboard checked `shopType === "pro"`, so Advanced users lost Pro widgets. Simple mode showed a Suppliers shortcut that was locked.
22. **BUG.** Udhar could only be entered as a product cart. A plain "Rs 500 udhar" entry, the most common action, was impossible.
23. **BUG.** The 4-digit app PIN had no attempt limit. The PIN lock and PIN changes were only stored when "Save settings" was pressed.
24. **BUG.** `vite base: "./"` with BrowserRouter meant reloading `/customers/123` on the web requested `/customers/assets/...`, giving a blank page.
25. **BUG.** Service worker problems:
    - It wrapped Firebase requests in `respondWith(fetch())` instead of leaving them alone.
    - Lazily loaded screens were not available offline.
    - The old `sw.js` could still be installed on some browsers.
26. **BUG.** Notifications used stored stock and wrong icon paths.
27. **SECURITY.** A fast SHA-256 hash of the recovery code was stored in a publicly readable document, which made it brute-forceable.
    - Recovery codes used `Math.random`.
    - There was no `firestore.rules` in the repo.

---

## 3. What was done: the new architecture

**Design rules** (enforced in code and listed in `CONTEXT.md`):
- One data layer writes the database.
- Stock and balances are derived from history, never stored.
- Every change is atomic and goes through an outbox.
- Every delete is undoable.
- Dates are local.
- Money is handled in paisa (cents).

### 3.1 Data layer (`src/data/*`, facade `src/lib/db.ts`)

- **`writeTx`** wraps every write in one Dexie transaction. The transaction contains:
  - the record(s);
  - the sync outbox row(s);
  - the Recycle Bin entry.

  So either all of it happens or none of it does.
- **Outbox** (`syncQueue`):
  - It is written in the same transaction as the record, but only when the device is linked to an account.
  - Items are never dropped. A row is removed only after Firestore confirms the write, and only if the row did not change meanwhile.
  - Stuck items (5 or more failures) can be retried from Settings.
- **Event-sourced stock.** Stock = `openingStock` − items sold (sale or credit lines) + items purchased + stock adjustments.
  - Editing the count in Products records an adjustment for the difference. Only a real edit does this, so sales from other phones are never undone.
  - Schema v8 migrates the old stored `stock` into `openingStock`.
- **Transactions** carry `items[]`:
  - each item has product, qty, unitPrice, costPrice and unit;
  - each transaction also carries `discount`, `tax` and `receiptNo`.

  One record per sale. Entries with items cannot have their amount edited; delete and re-enter instead, so stock and amount always agree.
- **Balances** come from `ledger.ts`:
  - Customer balance = credit − payment. Cash sales are ignored.
  - Supplier balance = opening + purchases − payments.

  Every page uses the same functions.
- **Recycle Bin** (`trash` table):
  - Each delete stores the record and its dependents, for example a customer together with their entries, kists and installments.
  - Restore puts them back. Entries are purged after 60 days.
  - Records deleted on another device also land in the bin, during a full reconcile.
- **Safety snapshots** (`snapshots` table):
  - One a day, plus one before every replace-import and every delete-all.
  - The last 5 are kept, and each can be downloaded from Settings.
- **Import**: `parseBackup` validates the file and shows a preview, then `applyImport` runs in one of two modes:
  - **Merge** (default): adds missing records and updates older ones; never deletes.
  - **Replace**: snapshots first, then makes the device equal to the file.

  The device PIN is never exported or imported. Old v3–v6 backup files still import.
- **Delete all** (`wipeAllData`): snapshot first, then a tombstone for every record through the outbox, so the deletion syncs and data does not come back.
- **Kists**:
  - `splitInstallments` gives exact sums, whole rupees where possible, and no zero installments.
  - Monthly dates are clamped (31 Jan, 28/29 Feb, 31 Mar …).
  - Paying an installment posts a payment.
  - Deleting that payment reopens the installment.
  - A new "add total as udhar" option is on by default for items sold on kist. Untick it when the amount is already in the khata.
- **Cheques**:
  - Clearing is idempotent and posts the payment to the linked customer or supplier.
  - Cleared cheques are final.
  - `clearedAt` is recorded.
- **Validation**:
  - `parseAmount` is strict and accepts "1,500".
  - Names are required.
  - Dates are validated.
  - Quantities are rounded to 3 decimals.

### 3.2 Cloud sync (`src/lib/syncService.ts`, `src/data/remote.ts`)

- **Firestore layout:**
  - `users/{uid}/{table}/{id}` holds `{...record, _updatedAt: serverTimestamp, _updatedBy, _deleted}`.
  - Deletes are tombstones.
- **Upload:** `flushOutbox` sends batches of 400.
  - Transient errors back off from 5 s up to 5 min.
  - Permanent errors are isolated per item.
  - It is triggered after local changes (debounced), when the device comes online, when the tab is hidden, and every 60 s while anything is pending.
- **Download:** one `onSnapshot` listener per table with a per-table cursor (`_updatedAt >= cursor`), so app start reads only the changes.
  - The first sync of a device or table runs a **full reconcile**:
    - the newer version wins;
    - local-only records are uploaded;
    - remote tombstones move local records to the Recycle Bin.
  - Records with a pending local change are never overwritten. They are refetched after upload.
  - Cache-only snapshots are ignored, so an offline empty cache can never look like "the cloud is empty".
- **Account linking:** the device remembers which account its data belongs to (`meta.linkedUid`).
  - Signing in with a different account while the phone holds data is refused (`AccountMismatchError`) and the user is signed out.
  - "Sign out & remove data from this phone" first waits until everything has uploaded.
- **Sign-in never overwrites local data.** The old blob backup/restore is gone. Old cloud backups (`backups/{uid}`) can still be **merged** from Settings.
- `ignoreUndefinedProperties` is now on, so cheques sync.
- **Sync status** (phase, pending, stuck, last synced) appears in Settings.

### 3.3 Pages (the visual design was deliberately not changed)

| Page | Changes |
|---|---|
| App boot | Requests persistent storage, takes the daily snapshot, purges old trash, lazy-loads Advanced and Pro screens, starts sync from the auth state, and handles account mismatch. |
| Mode | One `ModeContext`; FirstRun uses it. Dashboard and NewTransaction use rank checks (`modeIncludes`). |
| Dashboard | Correct greeting and supplier names. Signs: `+` for udhar or purchase, `−` for payment, none for a sale. Simple mode gets a Products shortcut. |
| NewTransaction | Udhar is a **plain amount or a product cart**. Local dates. One atomic record with items. Live balances and credit-limit warning. Double-tap guard. |
| POS | One record with items, discount, rounded tax and receipt number. A cash sale never touches udhar. Uses the currency setting. Low-stock notification after a sale. |
| CustomerLedger | Ledger shows udhar and payments only, with running balance in paisa. Sorted by date then createdAt. New kist form API. WhatsApp number via `toIntlPhone`. Local "due" logic. |
| Customers | Shared balance hook. Delete goes to the Recycle Bin. WhatsApp helpers. |
| Suppliers / SupplierLedger | Shared balance function. Local dates. Validation. |
| Products | Computed stock. Count edits are stored as adjustments. Inventory value ignores negative stock. |
| DailyClose | Local-day boundaries. Shared `summarizeDay`. Opening cash saved on change. Supplier names. |
| TransactionHistory | Local date filters. Supplier entries and names. Exact sums. |
| Reports | Real COGS from item cost prices. Revenue excludes tax. 6 ordered calendar months. 14 local days. |
| Cheques | Local dates, validation, error messages. "Pending" includes deposited cheques. |
| Settings | Sync panel, legacy merge, import preview, last-backup reminder, Recycle Bin, safety copies, delete-all with backup download first, PIN and lock saved immediately. Save writes only the shop fields. |
| PinLock | 5 free attempts, then 30 s doubling up to 15 min, remembered across reloads. |
| ErrorBoundary | An "Emergency backup" button works even when the UI crashes. |
| Backups on Android | `@capacitor/filesystem` + `@capacitor/share` write the file and open the share sheet, so it can go to WhatsApp, Gmail or Drive. |

### 3.4 Auth hardening (`authService.ts`)

- Recovery codes use `crypto.getRandomValues` with unbiased base32.
- The recovery-code hash is no longer stored. A reset is verified by AES-GCM decryption. Old hashes are deleted at the next sign-in.
- Phone and PIN are validated on register and reset.
- Clear errors are shown for too-many-requests and network failures.

### 3.5 Build, deploy and offline

- **Vite `base: "/"`** fixes deep-link reloads.
- `sw-precache.json` is generated each build. The service worker precaches every file, uses network-first for pages and cache-first for hashed assets, never touches Firebase, caches Google Fonts (Urdu font offline), and cleans out old builds.
- **`public/sw.js`** is now a kill switch that unregisters the retired worker. **Do not delete it.**
- **`vercel.json`** adds an SPA rewrite, immutable asset caching, `no-cache` for the service worker and HTML, and basic security headers.
- **`firestore.rules` + `firebase.json`:**
  - owner-only data;
  - writes must carry the sync fields;
  - hard deletes are refused;
  - legacy backups are read-only;
  - the recovery docs are `get`-only, with no listing.
- **CI:** `.github/workflows/ci.yml` runs typecheck, tests and build on every push.
- **Lockfiles:** `bun.lock` and `package-lock.json` are both refreshed so Vercel installs the new dependencies whichever one it uses.

### 3.6 Verification done (first pass)

- `npm run typecheck`: 0 errors.
- `npm test`: 45 tests pass. They also pass in the `Asia/Karachi` and `America/New_York` time zones. They cover:
  - money and dates;
  - balances;
  - stock derivation, including delete/restore and migration;
  - kists and cheques;
  - outbox;
  - export/import (merge, replace, PIN excluded, legacy files);
  - delete-all;
  - Recycle Bin;
  - sync conflict rules, account linking and cursors.
- `npm run build` succeeds.
- A Playwright smoke test on the production build (headless Chromium) passed with zero console errors:
  - FirstRun → Pro unlocks immediately;
  - add a customer;
  - udhar "1,500" as a plain amount;
  - payment 500 → balance 1,000;
  - deep-link reload;
  - delete → Recycle Bin → restore;
  - export file contents;
  - POS sale reduces computed stock 10 → 9.
- **Not verified here:**
  - a real Android device or APK build (no SDK in this environment);
  - real Firebase (no network to the project);
  - printing;
  - the camera barcode scanner.

---

### 3.7 Second pass: every reviewer finding fixed

Three independent reviews (data/sync, screens, security) were run over the
redesign. Everything they found is fixed:

**Data and sync**
- Deleting a customer or supplier moves only the party (and its kist plans)
  to the Recycle Bin. Their entries are **kept**, so stock and shop totals never
  change because a party was deleted. Totals skip entries of missing parties.
- Cloud deletes are sent as flag-only merges (`_deleted`, `_updatedAt`,
  `_updatedBy`); the rules accept nothing else on a delete. A remote delete
  always lands in this phone's Recycle Bin.
- Restoring from the Recycle Bin never overwrites a newer record (a paid
  installment, a cheque that moved on, anything edited after the delete).
- Every record that comes from the cloud or a backup file passes a strict
  per-table sanitizer (`src/data/sanitize.ts`): types coerced, lengths capped,
  bad records skipped. Imported settings never carry a PIN or dark mode.
  Replace-mode import leaves tables that are missing from the file alone.
- Sync listeners: a table is read in full until one complete pass succeeded
  (`reconciled` marker), a failing listener restarts after 15 s, and late work
  from a stopped listener is discarded (generation counter).
- A device with unsynced outbox rows counts as "has data" when linking an
  account, so another account can never adopt or mix them.
- Clearing a cheque posts the ledger payment in the same transaction or fails;
  undoing that payment re-opens the cheque.
- Payments carry `method` (`cash` default, `cheque`, `bank`, `wallet`).

**Screens**
- Daily Close: cheque/bank money is shown but never counted as drawer cash;
  a negative closing cash is shown with a minus sign and a warning; supplier
  payments have their own label; no hard-coded "Rs." (shop currency is used).
- Reports: profit only from sales with known cost prices; uncosted revenue is
  shown separately with a warning; "outstanding" is the sum of positive
  balances of existing customers.
- POS: once a sale is saved, any change starts a new sale (the saved receipt
  can never be edited by accident); cash below the total is refused.
- All save/delete buttons are guarded against double taps and show an error
  instead of failing silently (`src/hooks/useBusy.ts`).
- "Today" rolls over at midnight and when the app returns to the foreground
  (`src/hooks/useToday.ts`); future dates are blocked on the supplier ledger.
- Cheques: received cheques link to customers, issued ones to suppliers.
- Barcode scanner never leaves the camera on after closing.
- Dark mode follows the saved setting live. 80 mm printers get an 80 mm page.

**Security and accounts**
- New account PINs are 6 digits (4-digit PINs still sign in and are nudged to
  change). Recovery codes are 80-bit (`BAHI-XXXX-XXXX-XXXX-XXXX`), encrypted
  with 600k PBKDF2 rounds; the phone number is no longer stored with them.
  A recovery doc that failed to upload is retried at the next start.
- Settings → account: change account PIN, make a new recovery code.
- Forgotten app-lock PIN: unlock with the account PIN, or request a reset that
  removes the lock after 48 hours (a correct PIN cancels it). Data is never
  wiped to get past the lock.
- Changing or turning off the lock asks for the current lock PIN first.
- The app re-locks after 60 s in the background (drawn over the app, so a
  half-entered sale survives). If the database cannot open, an error screen is
  shown — the lock is never skipped.
- Firestore rules: shape and size checks, flag-only deletes, recovery doc
  limited to its three fields, phone-hash lookups only for the caller's own
  number. **Emulator tests:** `npm run test:rules` (45 cases, also in CI).
- `vercel.json`: Content-Security-Policy (`script-src 'self'`), Permissions-Policy.
- Optional Firebase App Check: set `VITE_APPCHECK_SITE_KEY` (reCAPTCHA
  Enterprise) at build time. The CSP already allows it.

**Offline, Android and support**
- Service worker: pages wait at most 3.5 s for the network, then use the
  cached app; only real HTML pages are cached; after a deploy, a stale code
  file triggers one reload instead of a blank screen.
- Android Auto Backup now includes only the shop database (WebView IndexedDB,
  Local Storage, preferences). Before, WebView caches could push the backup
  over Android's 25 MB limit, and then **nothing** was backed up.
- Minimum app version gate (`src/lib/appVersion.ts`): see 4.3 below.
- Backup files can be password-locked (AES-256-GCM, PBKDF2 600k).
- Local error log (last 50, no shop data) and "Support report" in Settings.
- Dashboard warns when the khata exists only on this phone (no account, no
  backup file in 7 days).
- Pinch-zoom is allowed (was disabled).

**Verified in this pass:** typecheck (also with unused-code checks), 56 unit
tests, 45 rules tests on the emulator, production build, and a 12-step browser
smoke test served with the production CSP (no violations, no console errors).

---

## 4. Before the app is 100% ready for shopkeepers (do these in order)

### Must do (deploy order matters)

1. **Ship this app version first, then deploy the rules.**
   - `npx firebase-tools deploy --only firestore:rules`.
   - Old app versions hard-delete; the new rules refuse that (safe: the record
     simply stays). Old versions also write records the new shape checks accept.
   - Check what rules are live **today**. If it is "test mode", everyone's data
     is readable — deploy at once.
2. **Create `config/app` in Firestore** (console, as admin):
   `{ minProtocol: 5 }` once this release is out (`SYNC_PROTOCOL` is 5: staff,
   branches, FBR numbers and per-branch galla rows are new). When a future release changes the data format, bump
   `SYNC_PROTOCOL` in `src/lib/appVersion.ts`, release, then raise
   `minProtocol`. Older apps pause sync (changes wait in their outbox), show an
   "update" banner, and resume by themselves once updated. Optional field:
   `updateMessage` (shown in the banner).
3. **Test on real low-end Android phones** (Android 8–14): first run; a day
   offline then reconnect; two phones on one account; backup via share sheet
   (plain and password-locked) and import on another phone; reload on a nested
   screen; barcode scanner; 58 mm and 80 mm printing; app re-lock after 60 s;
   Android backup/restore (`adb shell bmgr backupnow <package>`, reinstall,
   check the khata is back).
4. **Turn on Firebase protections:** email-enumeration protection in Auth; App
   Check with `VITE_APPCHECK_SITE_KEY` on the web build, enforcement only after
   a week of good traffic. The Android app needs the Play Integrity provider
   (a native plugin) before enforcement — until then, do not enforce for Auth.
5. **Release signing for Android:** keep the upload keystore and its password
   outside the repo (a password manager plus an offline copy). Losing it means
   existing installs can never be updated.
6. **Pro features on real devices:** Urdu voice on an Android phone; one
   classic and one BLE thermal printer (58 and 80 mm, cutter, drawer; pull the
   paper mid-print to see the "stopped part way" message); a medicine box with
   a GS1 DataMatrix; a weighing scale's stickers; reminders for a promise date
   and a kist on an Android phone with Bahi closed; FBR's
   sandbox with a real POS ID and token before turning on Live; two phones at two
   branches signed into one account; a staff PIN on a shared phone. Set
   `VITE_PUBLIC_URL` if balance links should use another domain than the one the
   app runs on.
7. **Google sign-in on the Android app:** add the SHA-1 of every signing key
   (debug, release, Play App Signing) to the Firebase Android app
   `com.bahi.digitalkhata`. The steps are in `docs/LOGIN_SETUP.md`. Then test,
   on real phones: Continue with Google; Add Google to a phone + PIN account;
   fingerprint and phone-lock unlock (Android 7–9, 10, 11+); and "Open with
   Google" on the forgot-PIN screen.
   Also: the new first-run steps; fingerprint as the only lock (no Bahi PIN);
   and two phones on one shop: phone 2 signs in with the number + PIN the owner
   set in More → Account, then gets the shop's name and level. **Deploy the
   rules again** after this version is live (the shop-details rule is new):
   `npx firebase-tools deploy --only firestore:rules --project bahi---digital-khata`.
8. **Crash reporting:** the local error log exists; for fleet-wide visibility
   add Crashlytics or Sentry without personal data.

### Should do (quality)

7. **Scale.** Daily Close, Reports, History and balances read whole tables. Fine
   up to tens of thousands of entries. Beyond that: indexed date-range queries
   (first normalise every stored `date` to one ISO format, or range queries
   will miss entries), History pagination, cached per-customer balances.
8. **Complete Urdu translation** (many new strings are Roman Urdu/English) and
   RTL testing.
9. **Time zone.** Day boundaries follow the phone's time zone (Android sets it
   automatically). A fixed shop time zone would need every date display and
   helper changed; not worth it unless shops abroad are targeted.
10. **Revenue definition.** Udhar entries count as revenue; a cash loan given as
    udhar inflates it. Consider an "udhar type" (goods / cash loan) in Pro.
11. **More tests:** component tests for NewTransaction, POS and Settings import;
    the smoke script in CI.
12. **Dependencies:** Capacitor 9, React 19, Vite 6/7 — one at a time, each
    with a device test.

---

## 5. Feature roadmap (what makes Bahi stand out)

**Status, December 2026 (branch `claude/app-redesign`).** The latest
feature-by-feature upgrade round is described in `docs/REDESIGN.md`, "Every
feature taken further". Built: voice entry
in Urdu, customer balance link, WhatsApp reminders and statements, held bills,
returns, Bluetooth ESC/POS printing, order list to the supplier on WhatsApp,
staff with roles (PINs on the shop's phones, enforced in the data layer),
wallet/bank payment recording, batches and expiry, IMEI, wholesale prices,
cartons, profit reports and khata ageing, FBR POS integration, branches with
stock transfers, cheque reminders, CSV for the accountant. The voice entry,
balance link, Bluetooth printing, order list and staff ended up in **Pro**
(the owner asked for every new tool in Pro and Simple kept simple). Not built:
contacts import, daily summary notification, bank reconciliation, accountant
read-only link, separate online logins for staff, subscriptions.

Keep one data model and gate features by tier in `modeConfig.ts`. Each feature should be one entry in `ALL_FEATURES`.

### Simple (free): chaiwala, fruit vendor, small kiryana

- Udhar / wapsi in 2 taps. Voice entry in Urdu ("Ali ko 500 udhar") through the Web Speech API.
- **WhatsApp reminders:**
  - one tap per customer;
  - "remind everyone due" with message templates in Urdu and Roman Urdu;
  - balance statement as an image or PDF.
- Customer self-check link: a read-only page showing the customer their own balance. This builds trust and is a strong differentiator.
- Daily summary notification at closing time.
- Big-font / elderly mode and full Urdu.
- Contacts import for customers.

### Advanced (middle tier): kiryana, general store

- POS with barcode, quick-add favourites, held carts, returns and refunds (negative sale with items).
- Purchases with items, so stock-in comes from supplier bills.
- Supplier reminders and payment schedule.
- Bluetooth thermal printing (ESC/POS) on Android, plus receipt via WhatsApp.
- Reorder list from low stock, with a WhatsApp order to the supplier.
- Staff accounts with roles (cashier cannot delete or see profit). This needs `shopId` membership in Firestore rules.
- JazzCash / Easypaisa / Raast payment recording, and QR display for customers to pay.

### Pro (top tier): pharmacy, electronics, wholesale

- Batch and expiry tracking (pharmacy). Serial / IMEI tracking (electronics).
- Multiple price lists (retail and wholesale). Units with conversion (carton = 12 pcs).
- Full P&L, cash flow, aging of receivables (30/60/90 days) and customer risk scores.
- FBR POS integration (Tier-1 retailers) and sales tax reports.
- Multi-branch, with stock transfers between branches.
- Cheque reminders before due date. Bank reconciliation.
- Export to Excel / PDF. An accountant read-only access link.

### Business model

- Simple stays free. Advanced and Pro become a subscription.
- The tier is checked from the account. Use a Firestore doc written by a backend or RevenueCat, never trusted from the device.
- Cloud sync is free in all tiers, because it is the data-safety feature.

---

## 6. Open decisions for the owner

- **Tier order: decided.** Pro is the top tier (Simple < Advanced < Pro). Done with a one-time migration; see section 1.
- **Kist "add as udhar".** It is checked by default. Confirm this matches how shops use kists.
- **Hosting of the Android app.** Its web files come from the APK, not Vercel. Each release needs `npm run apk` and a new build in Android Studio.
