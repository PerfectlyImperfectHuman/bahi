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

**Stack.** React 18, TypeScript, Vite 5, Tailwind 3, Dexie 4 (IndexedDB), Firebase 12 (Auth and Firestore), Radix, framer-motion, recharts, sonner, react-router 7 (BrowserRouter), lucide.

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

### 3.6 Verification done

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

## 4. Before the app is 100% ready for shopkeepers (do these in order)

### Must do (data safety and security)

1. **Update every phone to this version, then deploy the Firestore rules.**
   - Command: `npx firebase-tools deploy --only firestore:rules`.
   - The rules deny hard deletes and require the sync fields. Old app versions already write those fields, but their deletes are hard deletes and will be refused, which is safe.
   - Check in the Firebase console what rules are live **today**. If they are the default "test mode", every shop's data is readable by anyone. Deploy immediately in that case.
2. **Build and test the APK on real low-end Android phones** (Android 8–14):
   - first run;
   - offline use for a day, then reconnect;
   - two phones on one account editing at the same time;
   - backup via the share sheet (check the file opens);
   - import of that file on another phone;
   - reload on a nested screen (the `base: "/"` change);
   - barcode scanner;
   - thermal printing on 58 mm and 80 mm.
3. **Mixed versions.** Old app versions still write `product.stock` directly and save sales without `items`.
   - Until every device runs this version, stock on old devices will differ.
   - Add a "minimum app version" document in Firestore that blocks old clients with an "Update" screen.
4. **Forgotten app-lock PIN.** Today the only way past a forgotten local PIN is clearing app data, which **deletes the local khata**.
   - Add a recovery path: for example, sign in with the cloud account (phone + account PIN or recovery code) to disable the lock.
   - Do this before promoting the lock feature.
5. **Account security:**
   - The Firebase password is derived from phone + 4-digit PIN, so there are only 10,000 possibilities per phone number. Firebase rate-limits sign-ins, but this is weak.
   - Recommended: 6-digit PIN for new accounts, **Firebase App Check** (Play Integrity / reCAPTCHA Enterprise), and email-enumeration protection in Firebase Auth.
   - Long-term: SMS OTP.
6. **Backups that leave the phone.** Snapshots live in the same IndexedDB, so they protect against mistakes, not against uninstalling or clearing data. Cloud sign-in is the real protection. To push it:
   - prompt for sign-in after the first 20 entries;
   - send a weekly local notification reminding the user to export (the Settings reminder exists; native notifications do not yet);
   - optionally auto-save a weekly file to Documents on Android.
7. **Crash and error reporting.** Add Sentry or Firebase Crashlytics, without personal data. Nothing reports errors today.
8. **Backup file privacy.** Backup JSON is plain text (names, phones, amounts). Offer optional password encryption (AES-GCM with PBKDF2) for files shared over WhatsApp.

### Should do (quality)

9. **Scale.** Pages load whole tables into memory (`toArray`). This is fine up to tens of thousands of entries.
   - Beyond that, add indexed date-range queries, pagination in History, and cached per-customer balances (a materialised view rebuilt from history).
10. **Complete Urdu translation.** Many strings in pages, toasts and new Settings text are still hard-coded English or Roman Urdu. Also do proper RTL testing.
11. **Accessibility.** `index.html` sets `user-scalable=no` / `maximum-scale=1`. Elderly shopkeepers cannot zoom, so remove it.
12. **Time zone.** Day boundaries use the device time zone. That is correct for Pakistan; if an owner's phone is set to another zone, days shift.
13. **Revenue definition.** Reports treat sales and udhar entries as revenue (accrual).
    - A plain udhar entry that was a cash loan, not goods, inflates revenue.
    - Consider an "udhar type" (goods / cash loan) in Pro mode.
14. **More tests:**
    - component tests for NewTransaction, POS and Settings import;
    - a Playwright E2E run in CI (the smoke script is easy to add).
15. **Dependencies.** Capacitor 9, React 19 and Vite 6/7 are available.
    - Upgrade one at a time, each with a device test. React 19 is low-risk for this code.
    - Capacitor 9 needs Android Gradle and SDK updates.

---

## 5. Feature roadmap (what makes Bahi stand out)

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
