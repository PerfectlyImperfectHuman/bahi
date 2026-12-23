# Putting Munshi on Google Play

Everything the app needs for Google Play is already in the code: release signing, version numbers, account deletion, privacy policy, clean permissions. This guide covers the steps only you can do, in order. The only cost is Google's one-time **$25** developer fee.

> **Before you start:** replace `SUPPORT_EMAIL` in `public/privacy.html` and
> `public/delete-account.html` with the email people can write to. Google
> shows that email publicly on the store page too.

---

## 1. Make your upload key (once, ever)

The upload key proves that an update really comes from you. Make it on your own computer, which needs Java installed (Android Studio includes it):

```bash
keytool -genkeypair -v -keystore bahi-upload.jks -alias bahi-upload -keyalg RSA -keysize 2048 -validity 10000
```

- Choose a strong password and write it down.
- **Keep `bahi-upload.jks` and the password in two safe places** (for example a USB stick and a password manager). If you lose the key, Google can reset it, but that takes days.
- Never put it in the repository. `.gitignore` already blocks `*.jks`, `*.keystore` and `keystore.properties`.

Then copy `android/keystore.properties.example` to `android/keystore.properties` and fill it in. `storeFile` is the path to the `.jks` file, relative to the `android/` folder:

```
storeFile=../../bahi-upload.jks
storePassword=your-password
keyAlias=bahi-upload
keyPassword=your-password
```

(Instead of the file, you can set `BAHI_UPLOAD_STORE_FILE`, `BAHI_UPLOAD_STORE_PASSWORD`, `BAHI_UPLOAD_KEY_ALIAS` and `BAHI_UPLOAD_KEY_PASSWORD`. This suits a build server.)

## 2. Build the file for Play (AAB)

1. Raise `"version"` in `package.json` for every upload, for example `1.0.0` → `1.0.1`. The Android version number is worked out from it (1.0.1 → 10001), and Play refuses an upload whose number is not higher than the last one.
2. Run:

```bash
npm run android:release
```

The file to upload is `android/app/build/outputs/bundle/release/app-release.aab`.

If you were sent an **unsigned** AAB (built without your key), sign it with your upload key before uploading:

```bash
jarsigner -keystore bahi-upload.jks -signedjar munshi-release.aab munshi-release-unsigned.aab bahi-upload
```

## 3. Create the app in Play Console

1. Go to [play.google.com/console](https://play.google.com/console) and pay the $25.
   - A **personal** account must verify your identity.
   - New personal accounts must also run a **closed test with at least 12 testers for 14 days in a row** before going public (step 8). An **organization** account skips this but needs a D-U-N-S number (free, takes some days).
2. **Create app**:
   - name `Munshi – Digital Khata`;
   - default language English;
   - **App**;
   - **Free**;
   - accept the declarations.

## 4. Play App Signing, then Firebase (or Google sign-in breaks)

Google re-signs the app with its own key. Google sign-in only works if Firebase knows that key.

1. Upload the first AAB to **Testing → Internal testing → Create new release**.
2. Open **Test and release → App integrity → App signing** (older consoles: **Setup → App signing**). Copy both **SHA-1** values:
   - the app signing key certificate;
   - the upload key certificate.
3. In the [Firebase console](https://console.firebase.google.com):
   - go to **Project settings → Your apps → the Android app (com.bahi.digitalkhata) → Add fingerprint**;
   - add both SHA-1 values;
   - keep the debug SHA-1 that is already there.
4. Wait about 5 minutes. Then install the app from the internal testing link and try **Continue with Google**.

## 5. Deploy the new security rules

Account deletion and the committee book need the updated rules, so deploy them before anyone can install from Play:

```bash
npx firebase-tools deploy --only firestore:rules --project bahi---digital-khata
```

## 6. App content (Policy → App content)

| Section | Answer |
|---|---|
| Privacy policy | `https://shop-management-software.vercel.app/privacy` |
| App access | **All functionality is available without special access.** Signing in is optional and anyone can make a free account with Google or a phone number. |
| Ads | **No ads** |
| Content rating | Start the questionnaire, choose the **All other app types** category, and answer **No** to everything. The result is "Everyone" / PEGI 3. |
| Target audience | **18 and over** (a tool for shopkeepers). Not designed for children. |
| News app | No |
| Health apps | None |
| Financial features | Munshi keeps the shop's own books. It does not lend, bank, invest, move money or hold payments, so choose **My app doesn't provide any of these financial features**. If Google asks again, describe it as "bookkeeping / ledger for small shops". |
| Government app | No |
| Data safety | See below |
| Account deletion | URL: `https://shop-management-software.vercel.app/delete-account` |

No special permission declarations are needed:
- Munshi doesn't use exact alarms, background location, SMS or call logs.
- The camera and microphone are asked for only when used.

### Data safety answers

**Overview**
- Does your app collect or share any of the required user data types? **Yes**
- Is all user data encrypted in transit? **Yes**
- Do you provide a way for users to request that their data is deleted? **Yes**

**Data types**
- Collected: **Yes**. Shared: **No**.
- Processed ephemerally: **No**.
- Required or optional: **Optional** (users can choose; the app works without signing in).

| Category | Type | Purposes |
|---|---|---|
| Personal info | Name | App functionality, Account management |
| Personal info | Email address | Account management |
| Personal info | Phone number | Account management, App functionality |
| Personal info | Address | App functionality (the shop's address, if entered) |
| Financial info | Other financial info (the shop's udhar, sales and expense records) | App functionality |

Answer **No** for everything else:
- location;
- contacts;
- photos and videos;
- audio (voice is turned into text by the phone; Munshi never receives sound);
- messages;
- app activity;
- web browsing;
- device IDs;
- crash logs and diagnostics (the error log stays on the phone).

Why **Shared: No**:
- Barcode numbers sent to Open Food Facts are not user data.
- FBR invoices, WhatsApp messages and customer balance links are sent only when the shopkeeper chooses to. Play does not count that as sharing.

## 7. Store listing (Grow → Store presence → Main store listing)

- **App name:** `Munshi – Digital Khata`
- **Category:** Business
- **Contact email:** your support email
- **Website:** `https://shop-management-software.vercel.app`
- **Graphics:** in `docs/play-store/`
  - app icon `app-icon-512.png`;
  - feature graphic `feature-graphic-1024x500.jpg`;
  - phone screenshots `en-*.jpg` (English) and `ur-*.jpg` (Urdu).

Add Urdu as a translation (**Manage translations → Add your own translation → Urdu – ur**) and use the Urdu text and screenshots there.

### English

**Short description (max 80):**

```
Udhar khata, bills, roznamcha and stock for Pakistani shops. Free and offline.
```

**Full description:**

```
Munshi keeps the khata for Pakistani shops. Write udhar in seconds, know exactly who owes you, and get paid sooner. It works without internet, in English and Urdu, and it is free.

KHATA (UDHAR)
• Udhar diya / Paisay mile in one tap
• Or just say it: "Ali ko 500 udhar" (Urdu or English)
• See who owes you, and since when
• Send a payment reminder on WhatsApp
• Share a clean statement picture with a customer
• Suppliers too: what you owe and when to pay

ROZNAMCHA
• Today's cash in the galla, sales, expenses and udhar on one page
• Count the galla at night and see if anything is short

BILLS AND STOCK
• Make a bill in seconds: tap items or scan the barcode
• 150,000+ products known by their barcode, even without internet
• Cash, JazzCash / Easypaisa or bank
• Stock goes down by itself; see what is running low
• Print on a Bluetooth receipt printer

REPORTS
• Profit, sales, best-selling items and dues by day, week or month

ALSO
• Committee (BC) book: who has paid this month and whose turn it is
• Zakat calculator that starts from your shop's own cash, stock and udhar

SAFE
• Everything stays on your phone, even without internet
• Sign in once with Google (free) to keep a safe copy online and use the same shop on two phones
• Lock Munshi with your fingerprint
• Daily backup file on the phone

Simple for a small shop. More tools when you need them: wholesale prices and cartons, helpers, branches, cheques and FBR invoices.

No ads. Your shop's data is yours. Delete your account at any time from inside the app.
```

### Urdu

**Short description:**

```
دکانوں کا ڈیجیٹل کھاتہ: ادھار، بل، روزنامچہ اور اسٹاک۔ مفت، بغیر انٹرنیٹ بھی۔
```

**Full description:**

```
منشی پاکستانی دکانوں کا ڈیجیٹل کھاتہ ہے۔ سیکنڈوں میں ادھار لکھیں، ٹھیک ٹھیک جانیں کس نے کتنا دینا ہے، اور پیسے جلد وصول کریں۔ بغیر انٹرنیٹ چلتا ہے، اردو اور انگریزی میں، اور مفت ہے۔

کھاتہ (ادھار)
• ایک ٹچ میں: ادھار دیا / پیسے ملے
• یا بس بولیں: "علی کو 500 ادھار"
• کس نے کتنا دینا ہے، اور کب سے
• واٹس ایپ پر یاد دہانی بھیجیں
• گاہک کو صاف حساب کی تصویر بھیجیں
• سپلائر بھی: آپ نے کتنا دینا ہے اور کب

روزنامچہ
• آج گلے میں نقد، بکری، خرچے اور ادھار ایک صفحے پر
• رات کو گلہ گنیں اور دیکھیں کچھ کم تو نہیں

بل اور اسٹاک
• سیکنڈوں میں بل: چیز دبائیں یا بارکوڈ اسکین کریں
• ڈیڑھ لاکھ سے زیادہ چیزیں بارکوڈ سے پہچانی جاتی ہیں، بغیر انٹرنیٹ بھی
• نقد، جیز کیش / ایزی پیسہ یا بینک
• اسٹاک خود کم ہوتا ہے؛ پتا چلے کیا ختم ہو رہا ہے
• بلوٹوتھ رسید پرنٹر پر پرنٹ

رپورٹ
• منافع، بکری، زیادہ بکنے والی چیزیں اور بقایا: دن، ہفتہ، مہینہ

مزید
• کمیٹی (بی سی) کا حساب: اس ماہ کس نے دیا اور کس کی باری ہے
• زکوٰۃ کیلکولیٹر: دکان کے اپنے نقد، اسٹاک اور ادھار سے

محفوظ
• سب کچھ آپ کے فون میں رہتا ہے، بغیر انٹرنیٹ بھی
• ایک بار گوگل سے سائن اِن کریں (مفت): آن لائن محفوظ کاپی، اور دو فونوں پر ایک ہی دکان
• فنگر پرنٹ سے منشی بند کریں
• فون میں روزانہ بیک اپ فائل

چھوٹی دکان کے لیے سادہ۔ ضرورت ہو تو مزید: ہول سیل قیمت اور کارٹن، مددگار، برانچیں، چیک اور FBR بل۔

کوئی اشتہار نہیں۔ آپ کی دکان کا ڈیٹا آپ کا ہے۔ ایپ کے اندر سے کبھی بھی اکاؤنٹ ڈیلیٹ کریں۔
```

## 8. Testing, then going public

1. **Internal testing** (up to 100 people, live in minutes):
   - add your own Gmail;
   - open the opt-in link on your phone;
   - install from Play;
   - check Google sign-in, fingerprint, the daily backup file, printing and delete account.
2. **Closed testing** (only needed for new personal accounts):
   - at least **12 testers** must opt in and keep the app installed for **14 days in a row**;
   - shopkeepers you know, family and friends all count.
3. **Production**:
   - **Apply for production** (personal accounts), then **Create new release**;
   - the first review usually takes a few days.

## 9. People using the APK you sent earlier

The Play version is signed with a different key, so Android will not install it over the test APK. Ask each of them to do this before switching:

1. Sign in once (More → Account), or save a backup file (More → Backup).
2. Uninstall the old app.
3. Install Munshi from Play and sign in with the same account (or restore the backup file).

## 10. Every update after that

1. Raise `"version"` in `package.json`.
2. Run `npm run android:release`.
3. In Play Console, create a release with the new AAB in the track you want.
4. If the update changes how data is saved, also raise `SYNC_PROTOCOL` and the minimum version, as described in `src/lib/appVersion.ts`.

---

### What was changed in the app for Play

- **Permissions and hardware:**
  - Location is limited to Android 11 and older, which needs it for Bluetooth scanning. On 12 and newer, Bluetooth scans are marked "never for location".
  - The exact-alarm permission is gone: reminders are scheduled normally, so they may be a few minutes late.
  - Bluetooth, location, GPS and microphone are not required, so tablets and phones without them can install Munshi.
- **Account deletion:** More → Account → Delete my account.
  - It deletes every online record, the shop details, PIN recovery, balance links, shared product names and the sign-in itself.
  - The khata on the phone can be kept or erased.
  - The security rules only allow these deletes for one hour after the owner starts a deletion; normal use still can never hard-delete anything.
  - Tested against the real rules in `src/test/emulator.test.ts`.
- **Privacy policy and deletion pages** (`/privacy`, `/delete-account`), in English and Urdu, linked from the sign-in step and More → Help.
- **Release signing and versions** in `android/app/build.gradle`.
- **The icon is the green book everywhere:** website, launcher and the launch screen.
  - The old "DM" icon and Capacitor's placeholder splash are gone.
