# Bahi redesign: the app as if planned from day one

## Who it is for, and the scene

A shopkeeper behind a counter in Pakistan: kiryana, general store, chai stall,
pharmacy, mobile shop. A mid- or low-end Android phone, bright shop light or
daylight, often one hand free, a customer waiting. Many read Urdu more easily
than English; everyone reads numbers. They already keep a paper **bahi/khata**:
one page per customer, "diye" (given) and "mile" (received), and a daily
**roznamcha** (day book) for the cash box. The app should feel like that
register, only faster and never wrong.

So the design rules are:

1. **Two taps to the thing they do 50 times a day** (write udhar, take payment).
2. **Big money, small chrome.** The amount is the largest thing on every screen.
3. **Their words.** Khata, Udhar, Roznamcha, Galla (cash box), Maal (stock).
4. **Never a dead end.** Every empty screen says what to do next, with the button.
5. **Mistakes are cheap.** Undo after every save, Recycle Bin, amounts read
   back in words ("1 lakh 25 hazar") so a missing zero is noticed.

## Navigation (before → after)

| Before (11 screens in the menu) | After (4 places) |
|---|---|
| Home dashboard (8 stat cards) | **Khata**: the people list *is* the home |
| Customers, Suppliers, two ledger pages | **Khata** with a Customers / Suppliers switch and one party page |
| Udhar/Wapsi page with a customer picker and a cart | Entry sheet opened from the person's page (person first, like paper) |
| Daily Close, History, expenses | **Roznamcha**: one day at a time, cash box at the top |
| Products, POS | **Maal** (items and stock) and **Bill** (Advanced and Pro) |
| Reports, Cheques, Settings | **More**: tools and settings in a short list with sub-pages |

Mobile: bottom bar with Khata · Roznamcha · **Bill** · Maal · More. Bill is the
raised round button in the middle (Advanced and Pro); Simple shows Khata ·
Roznamcha · More. The Bill screen hides the bar so the total and "Next" sit
under the thumb.
Desktop: the same places in a slim left rail; the bill shows its cart on the right.

Old addresses (/customers, /sale, /daily-close …) redirect to the new ones.

## The three levels, redefined

| | Simple | Advanced | Pro |
|---|---|---|---|
| Khata (customers **and** suppliers) | ✓ | ✓ | ✓ |
| Roznamcha: cash sales, expenses, galla | ✓ | ✓ | ✓ |
| WhatsApp reminders and statements | ✓ | ✓ | ✓ |
| Maal: items, stock, barcode | | ✓ | ✓ |
| Bill: itemised receipts, print, udhar bills | | ✓ | ✓ |
| Shop logo on bills, bill preview | | ✓ | ✓ |
| Reports: profit, trends, top debtors | | | ✓ |
| Cheques (with reminders before the date), Kist, sales tax | | | ✓ |
| Wholesale prices, cartons, medicine batches + expiry, IMEI, order list to supplier | | | ✓ |
| Urdu voice entry, customer balance link | | | ✓ |
| Staff with PIN and limits, branches, Bluetooth printer, FBR, NTN/STRN on bills | | | ✓ |

The one list of Pro tools is `PRO_FEATURES` in `src/lib/modeConfig.ts`; screens
ask `useFeature(name)`. Checked in a browser: in Simple and Advanced every Pro
address sends the person back and no Pro control shows on any screen.

Suppliers moved down to Simple: almost every small shop buys on credit from a
wholesaler, and it costs no extra tab (it is the other side of the khata).

## Screens

**Khata (home).** One summary band: *Lene hain* (customers owe) and *Dene hain*
(you owe suppliers). Customers / Suppliers switch. Search. Sort: highest
balance, A–Z, recent. Rows: initials avatar (colour from the name, so faces are
found without reading), name, "last entry 3 days ago", balance on the right in
red (owes you) or green (advance). Over-limit customers are marked. Sticky
"New customer" button.
*Removed:* the 4 stat cards, active/inactive filters, CNIC/email in the list.

**Party page.** Name, phone, Call / WhatsApp reminder / Share statement / Edit.
The balance in large type with a plain sentence ("Ali owes you Rs 1,000").
Entries look like the paper register: date headers, a *Diye* column and a
*Mile* column, running balance under each line. Tap an entry to edit or delete.
Two big sticky buttons: **Udhar diya** (red) and **Paisay mile** (green); for a
supplier **Maal liya** and **Paisay diye**. Pro shows Kist plans here.

**Entry sheet.** One screen, bottom sheet: huge amount field (number keypad),
the amount read back in words, note with recent-note chips, date (today unless
changed), and for payments how it was paid (Cash / Bank-JazzCash) so the galla
stays right. Save → toast with **Undo**.

**Roznamcha.** Date stepper (‹ Today ›). The galla card: opening cash (typed
once a day), + cash sales, + cash received, − expenses, − paid to suppliers,
= cash that should be in the box; non-cash shown separately. Buttons: **Cash
sale**, **Expense** (Advanced+: **New bill**). Then every entry of the day.
Share the day on WhatsApp or print it.
*Removed:* the separate History screen (each day lives here, each person on
their page).

**Maal.** Search (a USB/Bluetooth scanner types straight into it) + camera scan.
Chips: All · Running low · Finished · Hidden, then category chips. Rows: name,
price per unit, stock badge. A scanned code that is not an item opens "New
item" with the barcode filled in. Stock is only shown for items whose stock is
counted (opening stock, a low-stock alert, or stock on hand): a shop that only
keeps a price list never sees a wall of red "Out of stock".

**Item sheet.** Only name and sale price are needed. Barcode field with Scan;
for a new barcode the name is looked up online (Open Food Facts) and offered as
"Use: Tapal Danedar 190 g". Cost price shows profit per unit. Unit chips (pcs,
kg, litre, dozen…). **Save & add next** keeps unit and category, so a shelf
of items can be entered in a row. Editing shows the stock card with Stock in /
Stock out / Count.

**Bill (POS).** Search or scan (continuous camera scanning with a beep, or a
hardware scanner), or tap the "Sells most" tiles (top sellers of the last 60
days). Items not in the list can be billed once or saved as new items. Cart
lines have steppers; tap a line for exact or loose quantity (weight chips, or
"Rs 100 worth"). The bill survives closing the app (draft). Next → payment
sheet: Cash (cash given → give back / short by, note chips, "put the rest on
udhar") or Udhar (pick or add a customer, paid now, new balance, limit warning).
Discount and round-off. Saved → receipt to print (58/80 mm) or WhatsApp.

**Reports (Pro).** (Now in five tabs: see "Reports upgrade" below.) One screen, one period switch (this month · last month ·
this year · all). Top to bottom it answers the month-end questions:
*How much did I earn?* — profit with the plain sum under it (sales − cost of
goods − expenses), compared with the same days last month; sales without a cost
price are listed as "not counted" with a link to add cost prices, instead of
being counted as 100 % profit. *How much did I sell?* — sales per day (or per
month for long periods), tap a column to read it, cash vs udhar split.
*Who still owes me?* — udhar given and received back, the total still to
collect, and the customers who have not paid anything for a month. *What
sells?* — best items by money taken, with quantity and profit. *Where did the
money go?* — expenses by category. Share the summary on WhatsApp.
*Removed:* the eight-colour chart library (about 400 KB), the pie chart, the
"recovery rate" percentage, the second trend chart, and emoji tab labels.

**Cheques (Pro).** Built around the cheque's date. Top band: to receive / to
be cashed. Received / Given switch. Groups: **Ready to deposit** (the date has
come), **Coming up** ("in 5 days"), **At the bank**, **Done**. A cheque sheet
offers the next step (Deposited, Money came in, Bounced, Cancel); clearing one
linked to a customer or supplier writes the payment in their khata, and the
confirmation says so in words. New cheque: type a name and pick from the khata,
amount with calculator, number, bank chips (the shop's own banks first), date
chips (today, in 7/15/30 days). The More hub shows "2 ready to deposit".

**More.** Reports and Cheques (Pro), then: Shop details, Language, App level,
Printer, Dark mode, App lock, Account & cloud, Backup file, Recycle Bin, Safety
copies, Help, Delete everything (inside Backup, behind two confirmations).

## Fundamentals upgrade (customers, items, udhar/wapsi, bill)

Researched against the leading khata and POS apps and current web APIs:

- **Barcode scanning that works everywhere.** The browser's own BarcodeDetector
  is used when present (Chrome on Android); everywhere else (iPhone, desktop
  Firefox, older WebViews) the ZXing engine runs as WebAssembly, bundled with
  the app so it works offline. The camera is cropped to the guide box and
  scaled, which is faster and more reliable. EAN/UPC codes are checked with the
  GS1 check digit and accepted on the first read; other formats need two equal
  reads. Torch and 2× zoom buttons appear when the phone supports them.
  Typing the code by hand is always offered.
  Sources: [barcode-detector](https://npmjs.com/package/@sec-ant/barcode-detector),
  [its README](https://cdn.jsdelivr.net/npm/barcode-detector@3.2.5/README.md),
  [browser support](https://caniuse.com/mdn-api_barcodedetector).
- **USB / Bluetooth scanners** (keyboard-wedge) work on Maal and Bill without
  focusing a field.
- **Product names from the barcode** via the free Open Food Facts API, offline-safe
  (skipped without internet, 4.5 s limit).
  Sources: [OFF API v2](https://openfoodfacts.github.io/openfoodfacts-documentation/docs/Product-Opener/v2),
  [get product by barcode](https://openfoodfacts.github.io/openfoodfacts-documentation/docs/Product-Opener/v2/products/get-product-by-barcode).
- **Calculator in every amount field**: `250+120×2` shows "= Rs 490" and the
  amount in words before saving.
- **Khata features shops expect** (from [OkCredit](https://okcredit.in/en/),
  [OkCredit kirana](https://okcredit.in/khata-app-for-kirana-store),
  [Ok Khata](https://apps.apple.com/in/app/id1475938213),
  [Khatabook](https://apps.apple.com/in/app/id1488204139)):
  payback (promise) date with "Due today" / "Late" tags and a "Due" sort; SMS
  as well as WhatsApp reminders; the shop's JazzCash / bank details added to
  reminders, statements and bills; "send WhatsApp after saving" on entries;
  pick a customer from phone contacts (Contact Picker API where available);
  JazzCash/Easypaisa as a payment method; monthly statements to print or share.
- **Android camera permission** was missing from the APK manifest, so scanning
  could never have worked in the app. Added (camera optional, so phones
  without one can still install).

## Data changes

- `Customer.promiseDate` (YYYY-MM-DD), `Settings.paymentInfo` (text).
- `Transaction.opening: true` marks the old dues typed when a customer is added.
  They count in the balance but not as that day's udhar in Roznamcha, reports
  or revenue.
- CSP: `'wasm-unsafe-eval'` (scanner engine) and `world.openfoodfacts.org`.

## How it was checked

- 94 unit tests (calculator, barcode check digits, bill totals, register,
  amount in words, opening dues, report periods and profit, slow payers),
  strict TypeScript, production build.
- A browser run of every flow under the production CSP at 360 px, 412 px and
  1280 px: first run, add customer, udhar with calculator, payment, reminder,
  statement, supplier entry, add item with barcode lookup, stock in, cash bill,
  udhar bill, Roznamcha expense and galla count, every More page, Reports
  (periods, chart), Cheques (add, clear into the khata, given cheque), then
  Urdu + dark mode. No horizontal overflow, no console errors.
- The PIN lock: set a PIN, reload, wrong PIN, keyboard entry, forgot view,
  right PIN, then Urdu and dark, at 360 px and 1280 px.

Not checked here: the camera on a real phone, and the Android APK build.

## PIN lock (`src/screens/lock/PinLock.tsx`)

Shown before the app when a PIN is set. It carries the shop's name so the
owner knows whose phone it is, four dots and a large numpad (a hardware
keyboard works too). A wrong PIN shakes the dots, turns them red and says how
many tries are left before the wait starts; the wait is counted down in m:ss.
The limits are unchanged: 5 free tries, then 30 s doubling up to 15 min.

"Forgot PIN?" opens a calm page that first says no records will be deleted,
then offers the account PIN (when the shop is signed in) and the 48-hour
removal request. All text is in English and Urdu. `PinNumpad` and `PinDots`
are shared with More → App lock. The first-run screen moved to
`src/screens/start/`, so `src/pages` is gone.

## Improvement pass (December 2026)

Every screen, the data layer, sync and start-up were reviewed by three
separate reviewers; what they found is fixed below.

**Screens**
- Roznamcha: opening and counted cash are now records (`dayCash` table, synced,
  in backups) instead of browser storage. Plain sales and expenses can be
  edited, deletes have Undo, past days can take entries, the galla shows a
  negative amount clearly, and the next-day arrow stops at today.
- Urdu everywhere: receipts, units (kg → کلو), validation errors, the crash
  screen, the boot-error screen, the "update needed" banner (now with an Update
  button) and the account-mismatch message.
- Undo for a removed bill line and for a mistaken kist "mark paid".
- Item form: the search text becomes the name (or barcode, if it is digits);
  price 0 asks once; a same-name warning; stock out can't go below zero.
- Warnings for a same-name or same-phone customer, a duplicate cheque number,
  and an udhar entry that goes over the customer's limit.
- Backup, Recycle bin and Account rebuilt on the UI kit. Sheets keep focus
  while typing, Escape (and Android Back) closes only the top sheet.
- Tap targets: chips, clear-search, close and delete buttons are 40–44 px;
  bottom-bar labels are 12 px.
- First run: detects an Urdu phone and links to "Restore your backup".

**Data safety** (tests in `src/test/fixes.test.ts`)
- A merge import no longer brings back records deleted on this phone.
- Restoring a deleted kist or cheque payment can't pay twice; installments are
  not restored without their plan.
- Stock counts store the exact number (`StockAdjustment.setTo`), so two
  phones counting the same shelf can't double the change. `delta` is still
  written for older app versions.
- An udhar bill and its paid-now part, and a new customer and their old
  udhar, are each saved all-or-nothing.
- Kist and cheque payments can't change amount.
- Importing a backup without a shop level keeps this phone's level.
- Safety copies before risky actions are kept apart from daily copies.
- Sync: changes in a skipped cache snapshot are no longer lost; a change the
  cloud keeps refusing no longer blocks that record forever.

**Speed and offline**
- Firebase (~470 KB) is no longer in the first download: it loads through
  `src/lib/cloud.ts` after the first screen. Sync status lives in
  `src/lib/syncStatus.ts` so screens can show it without Firebase.
- The Urdu font is self-hosted (`@fontsource/noto-nastaliq-urdu`, Arabic
  subset only) and no longer blocks the first paint; it downloads only when
  Urdu text is on screen.
- The service worker opens the saved app at once instead of waiting up to
  3.5 s for the network, then offers "Reload" when a new version is ready. It
  keeps the previous build's files so an open tab can still load screens, and
  a missing screen file triggers one reload. Fonts and the scanner's 1 MB
  WebAssembly are cached on first use, not pre-cached.
- Long lists use `content-visibility`, a shared `Intl.Collator`, and deferred
  search; the sync badge counts the outbox instead of reading it.
- Inline splash in `index.html`, dark theme colour, manifest shortcuts point
  at current screens.
- Android: Back closes the scanner, dialog or sheet first, then goes back,
  and on a main tab sends the app to the background (`@capacitor/app`). The
  keyboard resizes the screen (`adjustResize`).

**Needs doing outside the code**
- Deploy the Firestore rules (they now allow the `dayCash` table):
  `npx firebase-tools deploy --only firestore:rules`. Until then, day-cash
  records from a signed-in shop will be refused by the cloud and stay queued
  on the phone (no data is lost).

**Known, not fixed**
- A delete synced from another phone puts linked records (a payment and its
  installment) into the bin as separate entries.
- Deleting a very old entry (from before item lines had product ids) does not
  return stock.
- Conflicts are decided by each phone's clock.

## Products upgrade (December 2026)

**Scan a barcode and the item fills itself in.** `src/lib/lookup/` asks every
source at the same time and shows results as they arrive:

| Source | What it gives | Needs internet |
|---|---|---|
| Saved answers on this phone (`lookupCache`, Dexie v10) | everything seen before | no |
| Built-in Pakistan list (2,555 products, 896 barcodes and items sold in Pakistan, from Open Food Facts, ODbL) | name, brand, size, shelf | no (precached) |
| Shared Bahi catalog (`catalog/{code}/shops/{uid}`) | the name shops use, what shops sell and buy it for | yes |
| Open Food Facts, Open Beauty Facts, Open Pet Food Facts, Open Products Facts | name, brand, size, category, photo | yes |
| Open Prices | prices shoppers recorded in rupees | yes |

The barcode itself tells where it was issued (896 = Pakistan) and whether it is a
shop's own scale label (02, 20–29: never looked up), and a wrong check digit is
reported before anything is asked.

Merging: two or more shops agreeing on a name beat the databases; prices are the
middle value with obvious typos (under half or over double) dropped; shop entries
older than a year are ignored. Empty fields fill themselves (name, shelf, sale
price, purchase price, photo); anything the shopkeeper typed is never replaced;
"Clear" undoes the fill.

**Honest limit:** there is no public database of Pakistani shop prices. The sale
and purchase prices come from Bahi shops that chose to share them (off by default)
and the few Open Prices records. They grow as shops use the app.

Sharing (Items → ⋮ → Shared product list): names on by default for signed-in shops,
sale prices and purchase prices are separate opt-ins. Nothing else about the shop
is sent. Only the barcode or the typed name goes to the open databases.

Also on the Items page:
- Typing a name suggests products (built-in list first, then online search).
- Product photos in the list (letter when there is none).
- Sort: name, least stock, price high/low, newest, best selling (remembered).
- Add many by scanning: continuous camera or USB scanner; rows fill in two
  lookups at a time; all saved in one step (`addProducts`, all or nothing).
- Change prices: by %, or Rs, up or down, for all items or one category, rounding
  to 1/5/10, with a preview and Undo (`setPrices`, all or nothing).
- Price list for WhatsApp, grouped by category.
- Items as a CSV file and back (Excel-safe barcodes, formula-safe names, Urdu
  headers, `;` and tab files, preview before anything is saved).
- Editing an item shows market prices and what this shop last paid.

Rebuild the Pakistan list and the import lists with `python3 scripts/build-barcodes.py` (see `src/data/seed/README.md`).

## Bill upgrade (December 2026)

**Paying.** The payment sheet has Cash / Online / Udhar. Online is JazzCash /
Easypaisa or bank transfer (`method: "wallet" | "bank"`). It shows the shop's
payment details from Settings › Shop, and those sales don't count as cash in the
galla (Roznamcha "Cash sales" leaves them out). The money paid now on an udhar
bill carries the bill's `receiptNo`. Discount can be in rupees or percent
(`"10%"`; `discountAmount` caps it at the subtotal). Advanced and Pro can tap
"Show profit" to see the profit on the bill, with a note when some items have no
purchase price.

**Returns.** A new entry type, `return`. Its stock comes back, its revenue and
cost count as negative, and the money goes back as cash, online, or off the
customer's khata (`toKhata`, needs a customer). There are two ways in:
- Bill ⋮ › Return items: free return mode. The banner says so, and the Charge
  button turns red ("Refund").
- Recent bills › a bill › Return items. Pick how many came back. Prices include
  that bill's discount and tax, and an udhar bill refunds off the khata by
  default. The entry keeps `returnOf`, and `checkReturn` refuses more than is
  left on the bill.

Day close shows "Returns paid back". Reports count returns as negative sales, and
best items subtract them. **`SYNC_PROTOCOL` is now 3**: older apps would drop
return entries and show wrong balances. After releasing, set `minProtocol: 3` in
Firestore `config/app`.

**Recent bills** (receipt icon in the bar):
- Search by receipt no, customer or item.
- A bill shows its lines, what was already returned, and the payments.
- Print and WhatsApp the receipt again. It is rebuilt from the saved entries
  (`receiptFromEntries`), with the khata balance as it was at that time
  (`balanceAt`).
- "Same again" loads the items at today's prices.
- "Undo bill" (`deleteBill`) puts all the bill's entries in the Recycle bin
  together, so restoring brings back the bill and its payment. It is refused
  while the bill has returns.
- The "Bill saved" screen has "Undo & fix", which undoes the bill and puts it
  back in the cart.

**Hold bills.** The pause button (or F8) puts the bill aside, and "Held (n)"
opens it again. Opening one while another bill is in progress holds that one
first, so nothing is lost. Held bills are kept on the phone (`bahi:billHeld`,
up to 20).

**Faster entry:**
- "3*code" or "3x sugar" in the search box adds 3. A USB scanner typing into the
  focused box is handled by the box, so a typed quantity still applies.
- When a customer is chosen, "Ali usually buys" offers what they buy often.
- Desktop keys: F2 or / to search, F4 or Ctrl+Enter to pay, F8 to hold, Esc to
  clear.
- Weighing-scale stickers (Advanced+, Bill ⋮): EAN-13 codes starting with 2,
  where the 5-digit value is grams or rupees. Give the loose item the scale's
  item number as its barcode. In price mode, each sticker is its own line and
  costs exactly what the sticker says.
- Setting a line price below the purchase price shows a warning.

**Fixed on the way:**
- Android Back on the Bill and Items screens did nothing. The back handler
  mistook their search boxes for the open camera.
- A USB scan into the focused Bill search box added the item twice.

## Khata upgrade (December 2026)

Data: `src/data/khata.ts` (pure maths and the writes), `src/lib/partiesFile.ts`
(CSV and the udhar list as text). Screens: `src/screens/khata/` (`CollectSheet`,
`KhataTools`, `KhataSummary`, `MergeSheet`, `MsgOptions`, `statementImage.ts`,
`register.ts`). Tests: `src/test/khata.test.ts`.

**How old the dues are:**
- `khataStats` pays off the oldest udhar first (in paisa), so "owes since" is the
  date of the oldest entry still unpaid. An advance or an opening balance is
  counted too. Returns don't count as a payment.
- Home: an "Owes for N days" badge after 30 days (red after 60), an "Oldest dues"
  sort, and a "Today: X given · Y received" line. Old balances typed in when a
  person is added are not counted as today's.
- Party page: a folding "Khata summary" with totals for all time and this
  month, owes since, and the last payment.

**Collecting:**
- "Collect dues" on Home lists everyone who owes, promised and oldest first.
  It shows a bar of how old the money is (up to 30 / 60 / 90 / over 90 days; tap a
  box to filter), with "Promised" and "Not reminded today" filters. One tap
  sends a WhatsApp reminder. "Send to next · n left" goes down the list and skips
  anyone already reminded today.
- Reminders can go out in Urdu, Roman Urdu or English (remembered), with an
  option to add the owed-since date, the last payment and recent entries.
  Sending marks the person "Reminded today" (`Customer.remindedAt`).
- Once a day, a phone notification lists the customers who promised to pay today
  (if the shop allowed notifications).

**Suppliers:** a "pay by" day (`Supplier.promiseDate`), with a badge on Home
and a "Due" sort.

**Register:** filter chips (All / Udhar / Payments) and search by note, item or
amount, once there are more than 8 entries. An entry changed after it was
written shows "Changed" with the time (`Transaction.editedAt`, set only when the
amount, note, day or method really changed).

**Statement:** a "Pick dates" period, and "Picture": the statement drawn as a
PNG (English, or Urdu right to left) and sent through the phone's share sheet.
Phones that can't share files download it instead. Picture rows are capped at
the last 300.

**Whole khata (Home ⋮ "Khata tools"):** send or print the udhar list (biggest
first, with the total); save everyone as a CSV; add people from a CSV. The
import reads English, Urdu and Roman column names ("Customer Name", "Mobile No",
"Baqaya"), amounts like "1,500" and "(200)", and Excel's `="0300…"` phones. It
shows a preview and leaves out people already in the khata (same phone, or same
name when there is no phone). Everyone is added in one step: customers get
their old balance as an opening entry, suppliers as their opening balance.

**Merge two khatas** (edit person → "Merge with another khata"): every entry,
kist and cheque moves to the kept khata, missing phone, address and notes are
filled in, and one Recycle-bin entry undoes it all.

**Not done:** no bulk SMS (WhatsApp opens one chat per person; that is how
WhatsApp works without a paid business API). Sharing the picture and the daily
notification were checked in a desktop browser only, not on a real phone or the
APK.

## Roznamcha upgrade (December 2026)

Data: `src/data/galla.ts` (pure maths and the writes), the new `cashMoves` table
(Dexie version 11, synced, in backups and the Recycle bin). Screens:
`src/screens/day/DayScreen.tsx` and `DaySheets.tsx`. Tests:
`src/test/galla.test.ts`.

**The galla card adds up.** Opening cash, then + cash sales, + udhar received in
cash, + cash put in, − expenses, − paid to suppliers, − returns, − cash taken
out. Only cash is counted: JazzCash / Easypaisa, bank and cheque money is listed
under "Not in the galla" (in and out per method). Opening balances typed in for a
new person are not counted as today's money.

**The opening carries over.** If a day has no opening typed in, it starts with
the day before's closing cash ("from yesterday"). It carries only once the shop
has typed an opening or counted on some day before, up to 62 days back, so a shop
that never uses the galla still sees 0. A typed opening always wins; clearing
it goes back to the carried amount. *This is a change:* before, a day without an
opening started at 0.

**Cash in / out.** "In / out" records money taken out of the galla (took home,
put in bank, given to the owner) or put in (from home, change). Each has an
amount and a reason chip. They show in the day's list, can be edited or
deleted with undo, and go to the Recycle bin.

**Counting.** Count by notes (5000 … 10 with − / + steppers and coins) or type
the total. It shows short / over against the expected cash as you type. "Taking
some home now?" records a cash-out at the same time and shows "Tomorrow starts
with X". The note breakdown and the time are saved. Once counted, the card shows
the counted cash as "Cash in galla" and adds a "Short in count" / "Extra in
count" line so the lines still add up. A count can be cleared.

**Expenses** say where the money came from (galla, JazzCash / Easypaisa, bank):
only galla expenses come out of the galla. "Often" chips fill in an expense
the shop has written two or more times in the last 45 days.

**Day list.** Filter chips (All, Sales, Khata, Expenses, Suppliers, Galla)
once there are more than 5 entries, search once there are more than 10. Swipe
left / right to change the day (mirrored in Urdu). Tap an entry to see it,
edit it or delete it with undo.

**Past days** (calendar button): the last 30 days with activity, with sales,
expenses and short / over for each day, and totals. Tap a day to open it.

**Share and print:** the day as WhatsApp text, or on the 58 mm printer: the
galla lines, counted cash, udhar given, money outside the galla, and profit on
goods sold (advanced and up).

**Profit on goods sold** (advanced and up): today's sales minus their purchase
price, with a note when some items have no purchase price.

**Also fixed app-wide:** Urdu titles of sheets and top bars were cut off at the
top (one-line titles were too short for Nastaliq).

**Sync:** `SYNC_PROTOCOL` is now 4. Deploy the Firestore rules (they now allow
`cashMoves`) and set `minProtocol` to 4 in `config/app` once this version is out.

**Not done:** checked in a desktop browser at phone and desktop sizes only, not
on a real phone or the APK; printing not checked on a real thermal printer.

## Reports upgrade (December 2026)

Maths: `src/screens/reports/compute.ts` (pure functions), spreadsheets:
`reportFile.ts`. Screen: `ReportsScreen.tsx` (periods, tabs, actions),
`ReportTabs.tsx` (the five tabs), `ReportKit.tsx` (cards, bars, column charts),
`ReportPrint.tsx` (A4). Tests: `src/test/reports.test.ts`.

**Periods:** Today, This week (from Monday), This month, Last month, This year,
All, and "Pick dates". Each is compared with a fair earlier period: this week
against last week up to the same weekday, picked dates against the same number
of days just before. Today is not compared (half a day against a whole one only
discourages). The period, the dates and the tab are kept in the address, so
opening a customer and coming back lands on the same report.

**Five tabs:**
- *Summary:* profit with the plain sum under it, the margin on goods with a cost
  price, and "at this pace, sales this month" (from the 3rd of the month). Then
  bills, average bill, udhar given and received, "Money in and out" (all
  money that moved, marked as not profit), galla short / extra from the
  Roznamcha counts, and what is still to collect.
- *Sales:* sales each day (or month), average a day, how customers paid (cash,
  JazzCash / Easypaisa, bank, cheque, udhar, with %), bills, average and biggest
  bill, goods brought back, discount given, sales tax collected. *Busy hours*
  (only from bills written at the time of sale; back-dated entries have no real
  time) and *average sales on each day of the week*.
- *Items:* best-selling by money, profit or quantity (show all). *Sold below
  cost price* in red, with how much below. Sales by category. Then, right now:
  stock on the shelf at cost and at sale price, low / finished (tap to open Maal
  filtered); *will run out soon* (at the last 30 days' pace); *not sold for 2
  months* with the money stuck in it. Tapping an item opens Maal searched to it.
  Only items whose stock is counted can be "finished" or "running out", the
  same rule Maal uses, so shops that never count stock don't see every item as
  finished.
- *Khata:* udhar given and received back, how much udhar went up or down, the
  % got back. Still to collect, split by how old the dues are (oldest udhar paid
  first), with a button that opens Collect dues. People who have not paid for a
  month. Best customers. Suppliers: bought, paid, still to pay now, per supplier.
- *Expenses:* total, % of sales, against the earlier period; by category with
  each category's change; paid from galla / JazzCash / bank; the biggest ones.

**Print or save as PDF:** the report on A4 (shop, period, summary, how paid,
money in and out, khata, top 30 items, expenses, best customers, stock).
Only this print uses A4; receipts still print at 58 / 80 mm.

**Download for Excel:** three CSV files for the accountant: every sale (date,
time, bill no, type, customer, how paid, amount, discount, tax, cost, profit,
items), items sold, and expenses. Returns are negative so the amount column
adds up to the period's sales. Columns are English; names and notes stay as
written.

**Share:** the period on WhatsApp with sales by method, profit, udhar, the top 5
items and expenses.

**Fixed on the way:** a loss on an item showed as "profit Rs. 20" (money is
written without a minus sign), now "loss Rs. 20". "1 people" / "1 bills" now
read "1 person" / "1 bill", in Collect dues too.

**Not done:** the A4 print was checked through the browser's print call, not on
paper or a phone's print dialog; CSV files were checked as text, not opened in
Excel.

## Pro features, settings and first run (December 2026)

Everything below is Pro only unless it says otherwise.

- **Urdu voice entry** (`src/lib/voice/`, `VoiceSheet`): the mic on the khata
  reads "Ali ko 500 udhar", "Bilal ne dhai hazar jama karaye" (Urdu script or
  Roman, number words included), finds the person (or offers a new one) and
  shows the entry to confirm. Android uses the speech plugin, browsers the Web
  Speech API.
- **Customer balance link** (`src/data/share.ts`, `src/lib/shareSync.ts`,
  `/s/<token>`): a read-only page with the balance and last 30 entries that
  follows every change; stopping the link deletes the page. Needs the account.
- **Staff** (`src/data/actor.ts`, `staff.ts`, More > Staff): each worker has
  a PIN (PBKDF2) and a role. A cashier cannot delete, edit, see profit or cost,
  change prices, take cash out, or open settings; a manager can do all but
  settings, staff and backups. The data layer refuses too (`requirePerm`), and
  each entry records who wrote it. These are PINs on the shop's own phones,
  not separate online logins.
- **Bluetooth printer** (`src/lib/print/`, More > Receipt printer): the bill is
  drawn as a picture (so Urdu prints) and sent as ESC/POS raster to classic
  (our `BahiPrinter` Android plugin), BLE or Web Bluetooth printers; cutter
  and cash drawer; auto-print opens the drawer for cash bills.
- **FBR** (`src/lib/fbr.ts`, More > FBR tax link): each bill and return is
  sent to FBR's POS integration (cloud with POS ID + token, or FBR's fiscal
  component on a computer); the FBR invoice number and its QR are printed. Bills
  wait in a queue when offline and are sent later; never twice.
- **Branches** (`src/data/branchState.ts`, `branches.ts`, More > Branches):
  each phone says which branch it is at. Stock, the galla and the Roznamcha are
  per branch; items, prices and the khata are shared. Move stock between
  branches (in pieces or cartons), undo a move, reports for one branch or all,
  the branch's address on its bills.
- **Stock tools** (earlier in this pass): wholesale price, cartons/packs,
  batches with expiry (first-expiry sold first), IMEI per phone, order list
  sent to the supplier on WhatsApp, cheque reminders before the date.
- **Shop details**: logo on bills (Advanced and Pro; shrunk and turned into
  black-and-white dots for thermal printers), NTN/STRN on bills (Pro), a live
  preview of the bill.
- **Backup page**: what the shop holds (counts), spreadsheets for the
  accountant (every entry in one CSV; the item list), the automatic safety
  copies. **Account**: when the cloud last saved.
- **First run**: "What kind of shop is it?" picks the level; shop phone;
  "Used Bahi on another phone?" goes to sign-in or restoring a file. Fixed:
  those buttons used to open the khata (the first-run screen and the app
  shared one router).

**How it was checked:** 253 unit tests (voice parsing, staff limits,
ESC/POS bytes, FBR invoice maths and queue, branch stock and galla, the CSV),
type check, build, and a browser script per feature at 360 px (no sideways
scroll): voice with a fake recogniser, staff PIN limits, Bluetooth with a fake
printer whose bytes were turned back into pictures (English and Urdu, logo,
FBR QR), FBR against a fake FBR server, branches end to end, shop page,
backup downloads, first run in English and Urdu, and the level gate in all three
levels. The Android debug APK builds (`./gradlew assembleDebug`), so the native
plugins compile.

## Every feature taken further (December 2026)

A feature-by-feature pass: each feature was audited (three read-only review
agents plus reading the code), researched, and upgraded. One commit per area
on `claude/app-redesign`.

**Voice entry (Pro).** Up to five guesses from the recogniser, the one that
reads as a whole khata line with a known name wins (others one tap away). The
shop's names are passed as hints (own Android plugin with
`EXTRA_BIASING_STRINGS` on Android 13+, Chrome contextual biasing). Who gave
whom is read from Urdu grammar (ko / ne / se around the verb). Numbers:
saadhe, Roman Urdu 1–99, "1.5 lakh", "5k", "500/-". Names match across Urdu
and Roman spelling and by sound. 64 real-style sentences in tests.

**Search everywhere.** One ranked search (whole name > starts with > word
start > inside > other script > spelling slip / same sound). "علی" finds "Ali
Khan", "sugr" finds "Sugar", Urdu digits find phone numbers.

**Order list (Pro).** Demand from the last 8 weeks, recent weeks weighted
(14-day half-life), days the shelf was empty left out, Croston/SBA for slow
items, safety stock 1.65·σ·√lead time, lead time learnt per supplier.

**Money boxes.** Urdu digits (۰–۹), "5k", "2 lakh", "1.5 crore", percentages
("+10%", "×15%") in every amount box.

**Speed for big shops.** Shared live tables and lists that render 60 rows at a
time. Measured with 2,000 customers, 800 items and 40,000 entries on a 4×
slowed CPU: items 2.1 s → 0.43 s, khata search 3.5 s → 0.45 s, a customer's
page 0.26 s → 0.03 s, the bill 0.30 s → 0.03 s, cold start 3.8 s → 3.1 s.

**Phone numbers.** Foreign numbers, "+92 0300…", "0092…", two numbers in one
box (the first is used), landlines; WhatsApp falls back to the share screen
when a number can't be used.

**Statements and galla (bug fixes).** A statement showed an advance as owed:
fixed in the picture, the text and print. The galla now carries an opening
from any time back (not only 60 days), and a count is compared only with
entries dated before it: an expense written after the count fixes the
difference instead of hiding it.

**Bill numbers.** Never repeat, even with two phones or after restoring a
backup: `B-K3F-000123` (a short tag for the phone + a sequence checked against
the database).

**Exact money.** Bills are whole rupees, rounded down, with a "Round off" row
on the receipt, in FBR and in reports. Refunds are exact to the paisa, split
fairly over the lines of the old bill, and the tax in a refund comes off the
tax collected. Also fixed: opening an entry in Roznamcha crashed the screen
(React error #310).

**Khata.** A promise date is cleared when it is kept, whichever screen the
money came in through (bill, khata, voice, cleared cheque, kist). Ageing
counts each unpaid udhar by its own date (oldest paid first). New customers
and suppliers with old dues can say since when ("Owed since", 1 / 3 / 6
months ago).

**Scanning.**
- One product, many spellings: UPC-A ⇄ EAN-13, UPC-E on small cans, EAN-8,
  GTIN-14 all find the same item (an index built once).
- The exact barcode is tried before a weighing-scale sticker. Stickers must pass
  their check digit; a weight sticker for a by-piece item is refused; new
  "Price .00" mode for scales that print paisa.
- Camera: the code nearest the guide box wins; one frame is enough only for an
  EAN-13/UPC-A that is an item in the shop, anything else must read the same
  twice.
- Pro medicines: GS1 DataMatrix (GTIN, expiry, batch, serial). The pack's own
  batch/expiry go on the bill, an expired pack is refused, the same pack can't
  go on one bill twice. A sale bigger than one batch is split across batches,
  earliest expiry first, skipping expired ones.
- Pro cartons: a carton's GTIN-14 adds the carton of the item inside.

**Bluetooth printing (Pro).** Jobs queue one at a time. A printer that stops
part way is not sent the whole job again (that printed garbage or the slip
twice): "stopped part way, tear off and print again". BLE: the phone's own
name/info services are skipped and known printer channels tried first. Android
BLE asks for a fast link, keeps it open a minute, and paces by paper speed.

**Bill and khata together.** "Paid now" on an udhar bill can be more than the
bill: the extra clears old udhar (or is kept as advance). On a cash bill, one
tap keeps the change on the customer's khata.

**Reminders (Pro).** The Android app now also rings on the morning a customer
promised to pay, a supplier is to be paid, or a kist is due (tap opens the
khata). WhatsApp reminders get firmer (still polite) for dues over a month or
a broken promise, and over three months. In Collect dues, a customer whose
pending cheque covers what they owe isn't chased.

**Udhar warning.** Writing more udhar for someone who broke a promise, or
whose dues are over two months old, shows a note (never blocks).

**Profit.** Old bill lines saved without a purchase price are costed at
today's purchase price, and the report says how much is such an estimate.
Stock in takes an optional "Bought at" price; the cost becomes the average of
old and new stock.

**Checked:** 392 unit tests, typecheck, React hooks lint, production build, 19
browser probes at 360 px and desktop (English, and Urdu for the khata), and the
Android debug APK builds.

**Looked at and deliberately not done:**
- Blank-band compaction for printing: feeding blank paper with `ESC J` depends
  on each printer's motion unit, which would stretch or squeeze receipts on
  some printers. Receipts are already trimmed at the bottom.
- Raast QR: needs checking with a real bank app before shops rely on it.
- Purchase bills with items from a supplier, kist ↔ khata payment linking, a
  predicted pay date for each customer, "day ends at" for late-night shops,
  ABC item classes, shortage tracking, and a beep when a USB scanner is used
  while a sheet is open. Each is a feature of its own; listed for a next round.

## Sign-in with nothing to remember (December 2026)

All free. Details and console steps are in `docs/LOGIN_SETUP.md`.

- **Continue with Google** is the main way to save the khata to the cloud.
  On the website it uses Firebase's popup. In the Android app it uses Android's
  own account sheet (Credential Manager, new native `BahiAuth` plugin), and the
  Google ID token goes to Firebase. Phone number + PIN stays as a small link.
- Phone + PIN accounts can **add Google** (same uid, same records).
- **Fingerprint / phone lock** opens the app. It is native BiometricPrompt or
  the phone's lock screen in the app, and WebAuthn with user verification on
  the website. The PIN is the fallback. It is off in staff mode.
- **Forgot the app PIN:** "Open with Google" unlocks at once for the same
  Google account.
- Fixed along the way:
  - Turning the app lock on asked for the same PIN again straight away.
  - Every place that read the phone number from the account's email is now
    safe for Google accounts.
  - The website's `Permissions-Policy` blocked the microphone, so voice entry
    could not work on the website. It now allows it for Bahi itself.
- Checked here: 19 unit tests; a browser run at 360 px with a virtual
  fingerprint reader (turn on, open with it, wrong finger falls back to the
  PIN, turn off); "Continue with Google" reaching Google's real sign-in page; the
  APK builds with the plugin.
- **Not checked here:** a full Google sign-in (it needs a real Google account),
  and the Android sheet and fingerprint on a real phone. The Android sheet
  also needs the SHA-1 step.

## Still to do

- Unchecked here: the camera on a real phone (and a real medicine DataMatrix),
  a real weighing scale's stickers (the common 2-IIIII-VVVVV-C layout, weight,
  price or price with paisa), real Bluetooth printers,
  Urdu speech on a real Android phone, FBR's sandbox with a real POS ID and
  token, two phones at two branches through the cloud.
- Login on real devices: Continue with Google on the website and on the APK
  (after adding the SHA-1), Add Google to a phone account, fingerprint unlock on
  Android 7, 10 and 11+, and "Open with Google" on the forgot-PIN screen.

## Visual direction

THESIS: the paper bahi, made calm and exact. Refuses the category's default
"dashboard of coloured stat tiles".

OWN-WORLD: cool paper-white ground, white sheets with hairline borders, one
emerald accent for actions, ledger red and ledger green used only for money
direction. Inter everywhere with tabular figures for money; Noto Nastaliq for
Urdu. Grouped lists instead of floating cards; no card inside a card. 16 px
corners on sheets and groups, 12 px on controls, 52 px primary buttons.

STORY: open the app → see who owes what → tap a name → write the entry → done.

FIRST VIEWPORT (Khata): summary band at the top (two halves), switch, search,
then the list; the sticky primary button sits above the bottom bar.

FORM: an Operate-mode product surface on the existing visual base. Motion only
for state: sheets slide up in ~200 ms, the saved entry highlights once.

## Setup in one screen, and two phones (December 2026)

Details in `docs/LOGIN_SETUP.md`.

- **First open** asks only the shop's name. The kind of shop is optional chips
  that pick the level; "Bahi will start as Simple. Change" folds the level
  cards away. Then "Keep your khata safe" (Google / phone number / Later),
  then "Lock Bahi with your fingerprint?" (only if the phone has a lock). The
  phone-number field left the first screen (it is in Shop details). On small
  phones the Next button stays on screen.
- **Used Bahi on another phone?** signs in first and brings the shop's name
  and level back from the account, so nothing is typed twice.
- **The phone's lock can be the only lock.** No Bahi PIN is needed for
  fingerprint/phone-lock unlocking. The Bahi PIN is optional, and its pad is
  hidden behind "Set a Bahi PIN". "App lock (PIN)" is now "App lock". "Forgot
  PIN?" is now "Can't open?".
- **Two people**: each on their own phone, the same account, each with their
  own fingerprint. The owner can give the other phone a number + PIN without
  sharing their Google account. Account page card: "Using Bahi on another
  phone too?".
- **Shop details travel with the account** (`shopProfile.ts`), with a guard
  so a new phone can never overwrite the shop's name or level.

## Backups for shops that tapped "Later" (December 2026)

- A sheet asks again at 15 / 75 / 300 customers + entries ("Khata only on this
  phone", with the counts), with Google sign-in inside it (`SafetyAsk.tsx`).
- The Android app writes `Documents/Bahi/Bahi backup.json` every day, plus a
  weekly copy, with a guard so a wiped khata never overwrites the good file
  (`backupFile.ts`, switch on the Backup page). On Android, "Last backup" on
  that page now reads "Last copy sent off the phone", because the daily file
  stays on the phone.
- The banner's wording is now about signing in (it said "connect your phone
  number"), and its button opens the sign-in sheet directly.


## Play Store readiness (December 2026)

Full steps for the owner: `docs/PLAY_STORE.md`. What changed in the app:

- **Delete my account** (More → Account, at the bottom; `src/lib/accountDelete.ts`).
  - The owner confirms with Google again, or with the account PIN.
  - It then deletes:
    - every record under `users/{uid}`;
    - shop details, PIN recovery and the number's lookup;
    - all customer balance pages this account made, on any phone;
    - shared-catalog entries for barcodes on this phone;
    - old-style backups;
    - finally the sign-in itself.
  - The khata on the phone stays unless "Also erase the khata on this phone" is ticked; the phone then works without an account.
  - Rules: the owner first writes `shops/{uid}/private/closing` (server time). For one hour after that, the owner may hard-delete their own data. Outside that hour nothing can be hard-deleted, as before.
  - Balance pages may now be listed, but only by their owner.
  - **Deploy the rules** before release.
  - Tests: `src/test/emulator.test.ts`. They cover the wrong PIN, a different Google account, another account trying to delete, the number becoming free again, and the khata being kept or erased.
- **Privacy policy and deletion pages:**
  - `public/privacy.html` and `public/delete-account.html` (English + Urdu), served as `/privacy` and `/delete-account` (`vercel.json`).
  - The service worker leaves them alone. Before this fix it would have answered them with the app, and saved them as the app.
  - Linked from the sign-in step of setup and from More → Help.
  - Replace `SUPPORT_EMAIL` in both files.
- **Android:**
  - Location permissions are limited to Android 11 and older. Bluetooth scanning is "never for location", which the code already asked for.
  - `SCHEDULE_EXACT_ALARM` is removed. Reminders are inexact (`isExactNotification: false`). Before, the plugin would have opened the phone's "Alarms & reminders" settings when reminders were scheduled.
  - Bluetooth, location, GPS and microphone hardware are not required.
- **Release build:**
  - Signing from `android/keystore.properties` or `BAHI_UPLOAD_*` environment variables.
  - The version comes from `package.json` (1.2.3 → versionCode 10203).
  - `npm run android:release` builds the AAB.
- **Icons:**
  - The green book everywhere: website (`icon-192/512`, a maskable icon, the Apple touch icon), Android launcher (adaptive, legacy and round), and the launch screen (Android 12+ splash attributes plus green splash images).
  - The old "DM dukan" icon and Capacitor's placeholder splash are gone.
- **Store graphics** in `docs/play-store/`:
  - 512 icon;
  - feature graphic;
  - 6 screenshots each in English and Urdu, 1080×1920.

## Munshi: new name, less text, family first (December 2026)

- **Name.** The app is now **Munshi** (منشی), the shop's own bookkeeper.
  - It is renamed in every string, the web title and manifest, the Android label, the privacy and delete pages, and the store text.
  - The package id stays `com.bahi.digitalkhata`: Firebase and Play are tied to it, and users never see it.
  - The database name and storage keys stay too, so existing data keeps working.
  - New daily backup files go to `Documents/Munshi/Munshi backup.json`.
- **Status bar.** The app draws edge to edge on Android.
  - `--sat` / `--sab` in `index.css` take the larger of `env(safe-area-inset-*)` and Capacitor's injected `--safe-area-inset-*`. Every top bar, sheet, toast and bottom bar uses them, so nothing hides under the clock or the gesture bar.
  - Status-bar icons follow the app theme (`SystemBars.setStyle`).
- **Back button** (`lib/nativeBack.ts`). It works in this order:
  1. close the camera, dialog or sheet;
  2. go to the previous screen, across tabs too;
  3. a screen opened directly goes to Khata;
  4. on Khata, the app is sent to the background (not closed).
- **Less text.**
  - Intro paragraphs, notes, disclaimers and descriptive subtitles are gone from every screen.
  - Empty states are one line.
  - Sign-in and first run are a title, one line and the buttons.
- **Family first.**
  - Anyone signed in on their own phone is family with full access.
  - "Staff" is now **Helpers** (مددگار), for hired help only (Pro). Its roles are "Bills only" and "Trusted", and its page says family don't need it.
- **Look.**
  - Calmer grey page.
  - White cards with a soft offset shadow instead of outlines (light theme; dark keeps outlines).
  - Top bars without a rule line.
  - Frosted bottom bar.
  - Buttons grow instead of clipping long Urdu text.
  - Buttons press with a slight scale.
- **Icon.** It is the same green book with a tick, redrawn:
  - curved pages with thickness and a soft shadow;
  - an emerald gradient;
  - a small gold bookmark.
  - It is generated for web, adaptive launcher (gradient background layer), splash and Play.

## Accuracy, barcodes, Zakat and committees (December 2026)

- **Offline barcodes** (`scripts/build-barcodes.py`, `src/data/seed/README.md`).
  - About 2,800 Pakistan products are built in and searchable.
  - About 152,000 imported products (Gulf, Turkey, Malaysia, Indonesia, Thailand, Vietnam, Korea, Taiwan, Hong Kong, India, China) ship as 335 small files in `public/barcodes/`. Only the one file a scanned code needs is read; the service worker keeps it for offline use.
  - Sources: Open Food Facts, Open Beauty Facts, Open Pet Food Facts and Open Products Facts (ODbL). Anything else is still looked up online.
  - Not every barcode in the world is in any open list, so the online lookup stays.
- **Voice entries** (`lib/voice/parse.ts`).
  - `matchInLine` looks for a saved name anywhere in the line, not only before "ko"/"ne". `VoiceSheet` uses it.
  - A saved name word that was not heard counts against that name, so "فرحان" alone is Farhan, not فرحانہ میڈم.
  - A title alone ("حاجی صاحب") finds the person saved with it; a bare "sahab" does not.
  - Amounts: a count before an item ("4 cold drink 480 baqi") loses to the money. "total 590" wins. "sau rupay" and "ہزار روپے" are amounts. "پانچسو" written joined is read.
  - Direction: "baad mein denge", "kal de dunga" and "pending" are udhar. "paise aa gaye" and "easypaisa pe aaya" are payments, but "Jamil aaya tha" is not. "khate mein chadha do" is udhar.
- **Search** (`lib/textMatch.ts`).
  - A shop-word dictionary in English, Roman Urdu and Urdu (eggs / anday / انڈے, gram flour / besan, fennel / saunf / سونف, …).
  - Sizes in any form: "1 litre" = 1L, "half kg" = 500g, "ایک لیٹر" = 1L, "1000" finds Augmentin 1g.
  - Rare words count more than common ones ("sooper biscuit" finds Sooper, not any biscuit).
  - Urdu spellings of brands: "سن سلک" = Sunsilk, "اسپیگیٹی" = spaghetti, "پیناڈول سی ایف" = Panadol CF.
  - "cold flu" matches CF.
- **Scanning** (`lib/scan.ts`).
  - A new code (not an item in the shop) must be read the same in 3 of the last 4 frames, with no other number between.
  - The built-in reader then reads the frame again with a different threshold and refuses the code if that gives another number.
- **How accuracy is measured** (`src/test/accuracy.test.ts`, `src/test/scanBench.test.ts`).
  - Three blind sets, each written by a separate writer who never saw the code. Each set has 400 voice lines and 300 searches. Half of each set may be studied while fixing; the other half is only counted.
  - Set 3's counted half was never looked at. On it the app is wrong on **3.0% of voice lines** and **6.7% of searches** (4.7% when the right item must be in the top 3).
  - Each earlier set, scored before it was studied, showed 7–16%: every new writer brings new words.
  - Barcode reading: 1,000 simulated camera scans (blur, noise, tilt, shine) through the built-in reader. The app accepted 1 wrong number in about 700 reads (3 before these changes) and read 86% of normal-condition codes within 2 seconds. Phones with their own barcode reader use that instead, which this does not measure.
  - Run the full scan test with `SCAN_BENCH=1 npx vitest run src/test/scanBench.test.ts`.
- **Zakat** (`/more/zakat`, `lib/zakat.ts`).
  - Starts from the shop's own numbers: cash in the galla, stock at cost, udhar to receive, minus supplier dues.
  - Add bank, gold and other. The nisab is 52.5 tola silver or 7.5 tola gold, at a rate the shopkeeper enters. Zakat is 2.5%, with "ask your aalim" shown.
  - Needs the "profit" permission.
- **Committee (BC) book** (`/more/committees`, `data/committees.ts`).
  - Members, monthly amount and a random draw for the order.
  - Tap to mark paid, send WhatsApp reminders to those who have not paid, and mark the pot given.
  - Synced as the new `committees` table. Deploy the Firestore rules before release.
  - Advanced level and up; needs the "cash out" permission.
- **Fixes.**
  - In Urdu, the printer width shows "58 mm", not "mm 58".
  - The galla test no longer fails when run just after midnight.

## Search accuracy, round two (December 2026)

- **Four more blind sets** (`src/test/corpus4` to `corpus7`, 300 searches each, by four new writers: kiryana, pharmacy, cosmetics, mobile and stationery shops).
- **Honest numbers.** Each set was scored once before anything was fixed from it:
  - sets 4 and 5: 8% and 11–14% wrong;
  - sets 6 and 7, written after every fix from sets 1–5: **10.0% wrong at the top, 6.2% not in the top 3** (600 searches).
  - After studying each set, all seven are under 3% (`accuracy.test.ts`). The gap between the two is new vocabulary: every writer brings words no one has given the app yet.
- **Search learns the shop's own words** (`lib/searchMemory.ts`). This is the fix for that gap in real use, where the same people type the same words every day.
  - When an item is picked from search results (Bill, Items), that search remembers it and puts it first next time.
  - A search that found nothing remembers the item picked within a minute with other words ("laal wali shishi" → Hydryllin).
  - Kept on the phone only (localStorage, at most 600 searches).
- **What the search now understands** (`lib/textMatch.ts`).
  - Brands and what they are, in one direction only: "biscuit" finds Sooper, "شیمپو" finds Sunsilk, but "gala" never finds Sooper. If the name already says what it is ("Dalda Ghee"), that wins over the brand.
  - Makers: Peek Freans, LU, Nestle, Cadbury.
  - Medicines: generic names (omeprazole = Risek, metformin = Glucophage, co-amoxiclav = Augmentin) and symptoms (khansi, bukhar, dast, qabz, zukam, tezabiat, allergy).
  - Form words: Tab, Cap, Syp, Inj, suspension, inhaler / pump, ointment / tube.
  - Number words: all Urdu numbers 1–100, "sau" and "hazar" ("ایک سو نوے" = 190, "دس ہزار" = 10000), "ساڑھے آٹھ سو" = 850, English digits written in Urdu ("وی ایٹ" = V8, "نیڈو ون پلس" = Nido 1+). Also "size 4", "four number", "lactogen do", and "pao" / "aadha" said alone.
  - Sizes: "500mg" finds "Ponstan 500". A pack up to 6% under the round size is found by it ("ایک کلو" finds Tapal 950g).
  - "bara / chota" puts the biggest or smallest size first; "saada" puts the plain one first.
  - "bottle", "pack", "machine" missing from a name do not count against it.
  - English words written in Urdu: "و" read as v or as a vowel ("سیور" = saver, "کوائل" = coil), "-tion" ("نیشنل", "کریکشن"), two Urdu words as one English word ("ایوری ڈے", "لائف بوائے").
  - A misspelt shop word keeps its meaning ("biscut").
- **Speed.** Word splits, sizes and word-pair scores are cached: about 23–40 ms per search over 5,000 items on a laptop (about 5–15 ms for a typical 500–2,000-item shop).

