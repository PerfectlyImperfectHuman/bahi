# Bahi — Project Context (short version)

For the full audit, design decisions and roadmap read **AUDIT_AND_ROADMAP.md**.

## What this is
An offline-first shop management app (digital bahi khata) for Pakistani shops.
It runs as a PWA (web, hosted on Vercel) and as an Android app (Capacitor 8).
There are three modes, all on the same data: **Simple**, then **Advanced**, then **Pro** (top tier)
(see `src/lib/modeConfig.ts`). Settings rows carry `modeScheme: 2`; rows and backup files
without it use the old order and are translated by `migrateModeScheme()` in `src/data/settings.ts`.

Live: shop-management-software.vercel.app

## Stack
React 18, TypeScript (strict), Vite 5, Tailwind, Dexie 4 (IndexedDB), Firebase 12
(Auth and Firestore, for optional cloud sync), Capacitor 8, Radix UI, Framer Motion,
Sonner, React Router 7. Tests use Vitest and fake-indexeddb.

## Commands
- `npm run dev`: dev server
- `npm test`: unit tests (money, stock, ledger, backup, sync rules)
- `npm run typecheck`: TypeScript check
- `npm run test:rules`: Firestore rules tests on the emulator (needs Java 21)
- `npm run build`: production build (also writes `dist/sw-precache.json`)
- `npm run apk`: build, then `cap sync android`

## Architecture (where things live)

**`src/data/`** is the only code that writes to the database:
- `schema.ts`: Dexie schema and versions. Never edit an old `version()` block.
- `core.ts`: `writeTx` (atomic write plus outbox row), validators, Recycle Bin helper.
- `ledger.ts`: balances, dashboard stats, daily summary and profit. This is the single source of truth.
- `inventory.ts`: stock is derived as opening + purchases − sales ± adjustments.
- `transactions.ts`, `parties.ts`, `kists.ts`, `cheques.ts`: domain operations.
- `trash.ts`: the Recycle Bin.
- `backup.ts`: export, import (merge or replace), safety snapshots and delete-all.
- `remote.ts`: applying cloud changes and account linking. It has no Firebase imports, so it can be tested.
- `daycash.ts`: Roznamcha opening / counted cash per day (`dayCash` table, id = YYYY-MM-DD).
- `galla.ts`: the Roznamcha galla. `dayFlows` (cash only), `methodTotals`
  (wallet / bank / cheque), `gallaBook` (opening carried from the day before once
  a day is anchored by a typed opening or a count), `loadGalla`, `setDayCount`
  (counted cash, note breakdown, time), cash in / out (`cashMoves` table, Recycle
  bin kind "cash"), `frequentExpenses`. `Expense.method` says where an expense was
  paid from (SYNC_PROTOCOL 4).
- `bills.ts`: a bill as a whole: its entries (`billEntries`), undo (`deleteBill`),
  returns already made (`returnedQty`, `checkReturn`), and the khata balance at a
  past time (`balanceAt`). The `return` entry type takes stock back in; with
  `toKhata` it takes money off the customer's khata (SYNC_PROTOCOL 3).
- `khata.ts`: dues age (`khataStats`, oldest udhar paid first), `markReminded`,
  `mergeParties` (one Recycle-bin entry undoes it), CSV import plan and
  `importParties`. `src/lib/partiesFile.ts` reads and writes the people CSV.
- `promises.ts`: `settlePromises` clears a kept "will pay on" date; called from
  every place money comes in (`addTransactions`, cleared cheque, kist paid).
- `liveStore.ts`: one shared live copy of each big table (transactions,
  customers, suppliers, products, adjustments) for all screens, plus
  `memoLast`. `src/hooks/useGrowingList.ts` renders long lists 60 rows at a time.
- `batches.ts`: `splitSale` takes a medicine sale from batches, earliest expiry
  first, skipping expired ones.
- Bill numbers: `nextReceiptNo` in `transactions.ts` (`B-<phone tag>-000123`,
  never repeats).

**UI (redesign, see docs/REDESIGN.md):**
- `src/shell/`: AppShell (bottom bar / left rail), `Need` (level gate).
- `src/screens/`: khata (home, party page, entry sheet, statement and its picture,
  kist, `CollectSheet`, `KhataTools`, `MergeSheet`, `messages.ts`: Urdu / Roman / English texts),
  items (Maal), bill (POS, payment, receipt, `BillSheets.tsx`: recent bills,
  returns, held bills, options; `cart.ts`: cart maths, held bills, scale labels), day (Roznamcha; `DaySheets.tsx`: cash sale / expense, in / out, opening, count by notes, past days, entry detail), more (settings hub),
  reports (`compute.ts`: the pure report maths; `reportFile.ts`: CSV files; `ReportTabs.tsx`: the five tabs; `ReportPrint.tsx`: A4 print), cheques.
- `src/ui/`: small kit (Sheet, Button, Field, AmountField, Segmented/Chips,
  List, TopBar, Money, Avatar, Scanner).
- `src/lib/tr.ts`: strings as `[English, Urdu]` pairs, `useTr()`. A missing
  key is a type error. Outside React use `translate(lang, key)`. `i18n.ts`
  is only used by `LanguageContext`.
- `src/lib/scan.ts` + `src/ui/Scanner.tsx`: barcode camera (native or ZXing
  WASM) and hardware-scanner hook. `gtinKeys` (one product, every barcode
  spelling), `innerGtin` (carton → item), `parseGs1` (medicine DataMatrix),
  `pickHit` (code nearest the guide box), `ReadVoter` (second read for codes
  that aren't items in the shop).
- `src/lib/reminders.ts`: Android notifications for cheques, promise dates,
  supplier pay-by dates and kists (Pro).
- `src/lib/lookup/`: barcode → product. `index.ts` asks every source at once
  (this phone's saved answers in `lookupCache`, the built-in Pakistan list
  `src/data/seed/pk-products.json`, the shared Bahi catalog, Open Food / Beauty /
  Pet Food / Products Facts, Open Prices) and merges them; `share.ts` gives a
  saved item back to the catalog. `src/lib/itemsFile.ts`: CSV, price list,
  bulk price rules (pure).
- `src/lib/calc.ts`: `amountOf()` reads amount fields that may hold a sum,
  "5k", "2 lakh", percentages. `src/lib/utils.ts`: `latinDigits` (Urdu digits),
  `digitsOnly`, `toIntlPhone`, `csvNumber`.
- Pro modules: `src/lib/voice/` (Urdu speech → entry), `src/lib/print/`
  (receipt picture → ESC/POS, Bluetooth), `src/lib/fbr.ts` (FBR invoices and
  queue), `src/lib/logo.ts` (bill logo), `src/lib/entriesFile.ts` (all-entries
  CSV), `src/data/share.ts` + `src/lib/shareSync.ts` (balance links),
  `src/data/actor.ts` + `staff.ts` (who is using the app, PINs, permissions),
  `src/data/branchState.ts` + `branches.ts` (this phone's branch, transfers).
  The Pro tool list is `PRO_FEATURES` in `src/lib/modeConfig.ts`; screens ask
  `useFeature(name)`.

**`src/lib/db.ts`** is a facade that re-exports the data layer. Pages import from `@/lib/db`.

**`src/lib/cloud.ts`** is the only door to Firebase from the first screen:
`loadCloud()` downloads auth + sync on first use. Don't import
`authService`/`syncService` statically from anything the first screen loads.
Sync status for screens is in `src/lib/syncStatus.ts`.

**Sign-in** (`src/lib/authService.ts`) has two kinds of account:
- Google (`signInWithGoogle`, `linkGoogle`, `confirmWithGoogle`).
- Phone + PIN, where the email is `{phone}@bahi.app`.

Never read the phone number from `user.email` directly. Use
`phoneOfUser` / `currentAccountPhone` (null for Google accounts) and
`accountLabel` for display. On Android, Google goes through the native
`BahiAuth` plugin.

**Fingerprint / phone lock** is in `src/lib/deviceUnlock.ts`. It is free of
Firebase and is set per phone in localStorage. See `docs/LOGIN_SETUP.md`.
The app lock is on when there is a Bahi PIN **or** the phone lock is on
(`lockOn` in App.tsx); with no PIN, PinLock shows only the fingerprint.

**Shop details in the account** (`src/lib/shopProfile.ts`): settings are NOT
synced, except `PROFILE_KEYS` (`src/data/settings.ts`: name, owner, phone,
address, shopType, payment info, footer, currency), which live at
`shops/{uid}/profile/main`. `updateSettings` stamps `profileAt` when one of
them changes. A phone joining an account takes the account's copy first.
A Google account can get a phone + PIN second way in (`addPhoneSignIn`) for
another person's phone.

**Backups without an account**: `src/lib/backupFile.ts` writes the daily
file in Documents/Bahi (Android only; called from App.tsx at start and on
going to the background; state in `meta.fileBackup`; `settings.fileBackup`
false turns it off). `src/components/SafetyAsk.tsx` asks to sign in at
15/75/300 records (localStorage `bahi_safety_ask`).

**`src/lib/syncService.ts`** is the Firestore sync engine:
- It flushes the outbox to Firestore.
- It runs incremental listeners.
- It publishes sync status.

**`src/hooks/useData.ts`** has live hooks: products with stock, customers and suppliers with balances, and sync status.

**`src/contexts/`**:
- `ModeContext`: the only holder of the mode.
- `LanguageContext`: language (en/ur) and printer width.

## Rules
1. Never write `db.<table>.put/delete` from a page. Use a data-layer function, so the sync outbox and the Recycle Bin stay correct.
2. Never store stock or balances. Derive them using `ledger.ts` and `inventory.ts`.
3. Dates:
   - Never use `toISOString().split("T")[0]` or `new Date("YYYY-MM-DD")`.
   - Use `todayLocal`, `dateInputToISO`, `startOfLocalDay` and the other helpers in `utils.ts`. Pakistan is UTC+5.
4. Money:
   - Parse with `parseAmount` (or `amountOf` for an `AmountField`, which allows `+ − × ÷`).
   - Sum with `sumMoney`.
   - Round with `roundMoney`.
5. Deleting anything goes to the Recycle Bin, which is restorable for 60 days.
   Deleting a customer/supplier keeps their entries (history and stock stay right).
6. Cash drawer: only entries without `method` (or `method: "cash"`) are drawer cash.
7. Page save/delete handlers use `useBusy()` (double-tap guard + error toast).
   Date defaults use `useToday()` / `useDateField()` so they roll over at midnight.
8. Changing the sync data format: bump `SYNC_PROTOCOL` (`src/lib/appVersion.ts`),
   then raise `minProtocol` in the Firestore doc `config/app` after release.
9. Customer opening dues are `credit` entries with `opening: true`; day and
   report totals skip them.
10. Never log shop data (names, amounts, phones) with `logError`.
11. A new data function that writes must say what it needs: `requirePerm("…")`
    (staff limits are enforced there, not only in the UI).
12. A new kind of entry that moves cash or stock must carry `...branchStamp()`
    (and `by: byStamp()`), and galla rows go through `dayKey(day)`. Stock is
    always worked out with `computeStockMap` (per branch by default).

## Firestore layout
- `users/{uid}/{table}/{id}`: each document is `{ ...record, _updatedAt, _updatedBy, _deleted }`.
- `shops/{uid}/private/recovery` and `recoveryLookup/{sha256(phone)}`: PIN recovery.
- `backups/{uid}/tables/*`: legacy and read-only. It can be merged from Settings.
- `config/app`: `{ minProtocol, updateMessage? }` — public read, console-only write.
- `shared/{token}`: a customer's balance page (Pro). Anyone may read one by its
  token (no listing); only the shop that made it may write or delete it.
- `catalog/{barcode}/shops/{uid}`: the shared product list. One shop's name for a
  barcode, plus its sale/purchase price only if that shop turned sharing of prices
  on. Anyone reads; a shop writes only its own document; fields are checked.
- Deletes are flag-only merges (`_deleted: true`); hard deletes are refused.
- The rules are in `firestore.rules`. They must be deployed (after the app release).
