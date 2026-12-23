// Firestore security rules tests. Run with:
//   npx firebase-tools emulators:exec --only firestore --project demo-bahi "node tests/rules/rules.test.mjs"
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, deleteDoc, updateDoc, serverTimestamp, deleteField, collection, getDocs } from "firebase/firestore";

const env = await initializeTestEnvironment({
  projectId: "demo-bahi",
  firestore: { rules: readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8") },
});

const PHONE_A = "03001234567";
const PHONE_B = "03007654321";
const sha = (s) => createHash("sha256").update(s).digest("hex");
const as = (uid, phone) => env.authenticatedContext(uid, { email: `${phone}@bahi.app` }).firestore();
const alice = as("alice", PHONE_A);
const bob = as("bob", PHONE_B);
const anon = env.unauthenticatedContext().firestore();

const rec = (extra = {}) => ({
  id: "c1", name: "Ali", createdAt: "2026-01-01T00:00:00.000Z",
  _deleted: false, _updatedBy: "dev1", _updatedAt: serverTimestamp(), ...extra,
});

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log("ok  ", name);
}

// ── Shop data ──────────────────────────────────────────────────────────────
for (const table of ["customers", "suppliers", "transactions", "products", "expenses",
  "kists", "kistInstallments", "cheques", "stockAdjustments", "branches", "committees"]) {
  await test(`owner can write ${table}`, () =>
    assertSucceeds(setDoc(doc(alice, "users", "alice", table, "c1"), rec())));
}
await test("owner can read own data", () => assertSucceeds(getDoc(doc(alice, "users/alice/customers/c1"))));
await test("other user cannot read", () => assertFails(getDoc(doc(bob, "users/alice/customers/c1"))));
await test("other user cannot write", () => assertFails(setDoc(doc(bob, "users/alice/customers/c9"), rec({ id: "c9" }))));
await test("anon cannot read", () => assertFails(getDoc(doc(anon, "users/alice/customers/c1"))));
await test("delete as flag-only merge allowed and keeps data", async () => {
  await assertSucceeds(setDoc(doc(alice, "users/alice/customers/c1"),
    { id: "c1", _deleted: true, _updatedBy: "d", _updatedAt: serverTimestamp() }, { merge: true }));
  const snap = await getDoc(doc(alice, "users/alice/customers/c1"));
  assert.equal(snap.get("name"), "Ali");
  assert.equal(snap.get("_deleted"), true);
});
await test("delete that wipes the data is refused", () =>
  assertFails(setDoc(doc(alice, "users/alice/customers/c1"),
    { id: "c1", _deleted: true, _updatedBy: "d", _updatedAt: serverTimestamp() })));
await test("delete that changes data is refused", () =>
  assertFails(setDoc(doc(alice, "users/alice/customers/c1"),
    { ...rec(), _deleted: true, name: "Changed" })));
await test("restore after delete allowed", () =>
  assertSucceeds(setDoc(doc(alice, "users/alice/customers/c1"), rec())));
await test("tombstone for a record never uploaded allowed", () =>
  assertSucceeds(setDoc(doc(alice, "users/alice/customers/new1"),
    { id: "new1", _deleted: true, _updatedBy: "d", _updatedAt: serverTimestamp() }, { merge: true })));
await test("too many fields refused", () => {
  const big = rec({ id: "c5" });
  for (let i = 0; i < 90; i++) big["f" + i] = i;
  return assertFails(setDoc(doc(alice, "users/alice/customers/c5"), big));
});
await test("hard delete refused", () => assertFails(deleteDoc(doc(alice, "users/alice/customers/c1"))));
await test("client timestamp refused", () =>
  assertFails(setDoc(doc(alice, "users/alice/customers/c2"), rec({ id: "c2", _updatedAt: new Date() }))));
await test("missing _deleted refused", () => {
  const r = rec({ id: "c3" }); delete r._deleted;
  return assertFails(setDoc(doc(alice, "users/alice/customers/c3"), r));
});
await test("id mismatch refused", () => assertFails(setDoc(doc(alice, "users/alice/customers/c4"), rec({ id: "other" }))));
await test("unknown table refused", () => assertFails(setDoc(doc(alice, "users/alice/secrets/c1"), rec())));
await test("owner can list own table", () => assertSucceeds(getDocs(collection(alice, "users/alice/customers"))));

// ── Recovery ───────────────────────────────────────────────────────────────
const recovery = { encryptedPassword: "abc", v: 2, createdAt: "2026-01-01" };
await test("owner writes recovery doc", () => assertSucceeds(setDoc(doc(alice, "shops/alice/private/recovery"), recovery)));
await test("anyone can get recovery doc", () => assertSucceeds(getDoc(doc(anon, "shops/alice/private/recovery"))));
await test("nobody can list recovery docs", () => assertFails(getDocs(collection(anon, "shops/alice/private"))));
await test("other user cannot overwrite recovery doc", () =>
  assertFails(setDoc(doc(bob, "shops/alice/private/recovery"), recovery)));
await test("extra fields refused in recovery doc", () =>
  assertFails(setDoc(doc(alice, "shops/alice/private/recovery"), { ...recovery, junk: 1 })));
await test("writing the plain phone into the recovery doc is refused", () =>
  assertFails(setDoc(doc(alice, "shops/alice/private/recovery"), { ...recovery, phone: PHONE_A })));
await env.withSecurityRulesDisabled((ctx) =>
  setDoc(doc(ctx.firestore(), "shops/alice/private/recovery"), { ...recovery, v: 1, phone: PHONE_A, rcHash: "x" }));
await test("legacy field cleanup allowed", () =>
  assertSucceeds(updateDoc(doc(alice, "shops/alice/private/recovery"), { rcHash: deleteField(), phone: deleteField() })));

await test("owner claims own phone hash", () =>
  assertSucceeds(setDoc(doc(alice, "recoveryLookup", sha(PHONE_A)), { uid: "alice" })));
await test("owner may rewrite own phone hash", () =>
  assertSucceeds(setDoc(doc(alice, "recoveryLookup", sha(PHONE_A)), { uid: "alice" })));
await test("cannot claim someone else's phone hash", () =>
  assertFails(setDoc(doc(bob, "recoveryLookup", sha(PHONE_A)), { uid: "bob" })));
await test("cannot pre-claim an unregistered number", () =>
  assertFails(setDoc(doc(bob, "recoveryLookup", sha("03110000000")), { uid: "bob" })));
await test("cannot point own hash at another uid", () =>
  assertFails(setDoc(doc(bob, "recoveryLookup", sha(PHONE_B)), { uid: "alice" })));
await test("anyone can get lookup", () => assertSucceeds(getDoc(doc(anon, "recoveryLookup", sha(PHONE_A)))));
await test("nobody can list lookups", () => assertFails(getDocs(collection(anon, "recoveryLookup"))));

// ── Customer balance pages ─────────────────────────────────────────────────
const TOKEN = "AbCdEfGhIjKlMnOpQrStUv";
const page = (owner, extra = {}) => ({
  v: 1, owner, shop: "Madina Store", shopPhone: "03001234567", name: "Ali", balance: 1500, lang: "en", payInfo: "",
  entries: [{ d: "2026-12-01", t: "u", a: 1500, n: "B-1" }], updatedAt: serverTimestamp(), ...extra,
});
await test("shop publishes a balance page", () => assertSucceeds(setDoc(doc(alice, "shared", TOKEN), page("alice"))));
await test("anyone with the link can open it", () => assertSucceeds(getDoc(doc(anon, "shared", TOKEN))));
await test("nobody can list balance pages", () => assertFails(getDocs(collection(anon, "shared"))));
await test("another shop cannot overwrite it", () => assertFails(setDoc(doc(bob, "shared", TOKEN), page("bob"))));
await test("another shop cannot delete it", () => assertFails(deleteDoc(doc(bob, "shared", TOKEN))));
await test("cannot publish as someone else", () => assertFails(setDoc(doc(bob, "shared", "ZZCdEfGhIjKlMnOpQrStUv"), page("alice"))));
await test("signed-out cannot publish", () => assertFails(setDoc(doc(anon, "shared", "YYCdEfGhIjKlMnOpQrStUv"), page("alice"))));
await test("extra fields refused", () => assertFails(setDoc(doc(alice, "shared", TOKEN), page("alice", { phoneOfCustomer: "x" }))));
await test("short token refused", () => assertFails(setDoc(doc(alice, "shared", "short"), page("alice"))));
await test("too many entries refused", () =>
  assertFails(setDoc(doc(alice, "shared", TOKEN), page("alice", { entries: Array.from({ length: 31 }, () => ({ d: "2026-12-01", t: "u", a: 1, n: "" })) }))));
await test("owner updates and stops the page", async () => {
  await assertSucceeds(setDoc(doc(alice, "shared", TOKEN), page("alice", { balance: 0 })));
  await assertSucceeds(deleteDoc(doc(alice, "shared", TOKEN)));
});

// ── Config / legacy / everything else ──────────────────────────────────────
await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), "config/app"), { minVersion: "1.0.0" });
  await setDoc(doc(ctx.firestore(), "backups/alice/tables/customers"), { data: "[]" });
});
await test("anyone can read config", () => assertSucceeds(getDoc(doc(anon, "config/app"))));
await test("nobody can write config", () => assertFails(setDoc(doc(alice, "config/app"), { minVersion: "0" })));
await test("owner reads legacy backup", () => assertSucceeds(getDoc(doc(alice, "backups/alice/tables/customers"))));
await test("legacy backup is read-only", () => assertFails(setDoc(doc(alice, "backups/alice/tables/customers"), { data: "[]" })));
await test("other user cannot read legacy backup", () => assertFails(getDoc(doc(bob, "backups/alice/tables/customers"))));
await test("random path closed", () => assertFails(setDoc(doc(alice, "anything/x"), { a: 1 })));

await env.cleanup();
assert.ok(passed > 0);
console.log(`\n${passed} rules tests passed`);
