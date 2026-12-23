/**
 * accountDelete.ts — delete the signed-in account and everything Bahi keeps
 * online for it (More → Account → Delete my account). Required by Google
 * Play for apps with sign-in. Loaded lazily through cloudEntry.
 *
 * Order matters:
 *  1. Prove it is the owner (Google again, or the account PIN). Deleting a
 *     Firebase account also needs a recent sign-in.
 *  2. Stop syncing, so nothing is uploaded again while deleting.
 *  3. Write shops/{uid}/private/closing. Only for one hour after it do the
 *     rules let the owner hard-delete their own data (normal use never can).
 *  4. Delete every record, the shop details, PIN recovery, balance pages,
 *     shared-catalog entries and old-style backups.
 *  5. Delete the sign-in account itself.
 *  6. This phone forgets the account. The khata stays on the phone unless
 *     the person also chose to erase it.
 */
import { collection, deleteDoc, doc, getDocs, limit, query, serverTimestamp, setDoc, where, writeBatch, type DocumentReference } from "firebase/firestore";
import { deleteUser, type User } from "firebase/auth";
import { auth, firestore } from "./firebase";
import { SYNC_TABLES, db, unlinkDevice, clearDeviceData } from "./db";
import { stopSync } from "./syncService";
import { normalizeCode } from "./lookup/gs1";
import { confirmWithGoogle, googleEmailOf, phoneOfUser, signOutAccount, verifyAccountPin, recoveryLookupId, forgetLocalAccount } from "./authService";

export type DeleteProgress = (done: number) => void;

const bahiError = (code: string, message: string) => Object.assign(new Error(message), { code });

/** Delete documents in batches (Firestore allows 500 writes per batch). */
async function deleteAll(refs: DocumentReference[], onDone: (n: number) => void): Promise<void> {
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(firestore);
    for (const r of refs.slice(i, i + 400)) batch.delete(r);
    await batch.commit();
    onDone(Math.min(400, refs.length - i));
  }
}

/** Every document of one table, a page at a time, deleted as it is read. */
async function deleteTable(uid: string, table: string, onDone: (n: number) => void): Promise<void> {
  for (;;) {
    const snap = await getDocs(query(collection(firestore, "users", uid, table), limit(400)));
    if (snap.empty) return;
    await deleteAll(
      snap.docs.map((d) => d.ref),
      onDone,
    );
    if (snap.size < 400) return;
  }
}

/**
 * Check it is really the owner. Phone accounts need the account PIN, Google
 * accounts pick the same Google account again. Throws auth/user-mismatch or
 * bahi/wrong-pin.
 */
async function proveOwner(user: User, pin?: string): Promise<void> {
  if (googleEmailOf(user)) {
    if (!(await confirmWithGoogle())) throw bahiError("auth/user-mismatch", "Another Google account");
    return;
  }
  if (!pin || !(await verifyAccountPin(pin))) throw bahiError("bahi/wrong-pin", "Wrong PIN");
}

export async function deleteAccount({
  pin,
  eraseThisPhone,
  onProgress,
}: {
  pin?: string;
  eraseThisPhone: boolean;
  onProgress?: DeleteProgress;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw bahiError("bahi/not-signed-in", "Not signed in");
  const uid = user.uid;
  const phone = phoneOfUser(user);
  await proveOwner(user, pin);

  stopSync();
  let done = 0;
  const tick = (n: number) => onProgress?.((done += n));

  await setDoc(doc(firestore, "shops", uid, "private", "closing"), { at: serverTimestamp(), v: 1 });

  for (const t of SYNC_TABLES) await deleteTable(uid, t, tick);

  // Customer balance pages (every page this account made, on any phone) and
  // shared-catalog entries (those whose barcodes are on this phone; they hold
  // no shop or customer details).
  const customers = await db.customers.toArray();
  const tokens = customers.map((c) => c.shareToken).filter((t): t is string => !!t);
  const pages = await getDocs(query(collection(firestore, "shared"), where("owner", "==", uid))).catch(() => null);
  const pageRefs = new Map<string, DocumentReference>(tokens.map((t) => [t, doc(firestore, "shared", t)]));
  pages?.docs.forEach((d) => pageRefs.set(d.id, d.ref));
  await deleteAll([...pageRefs.values()], tick).catch(() => undefined);
  const codes = [...new Set((await db.products.toArray()).map((p) => normalizeCode(p.sku || "")).filter((b) => /^[0-9]{8,14}$/.test(b)))];
  await deleteAll(
    codes.map((c) => doc(firestore, "catalog", c, "shops", uid)),
    () => undefined,
  ).catch(() => undefined);

  // Old-style backups (very old app versions), shop details, PIN recovery.
  const legacy = await getDocs(collection(firestore, "backups", uid, "tables")).catch(() => null);
  if (legacy && !legacy.empty)
    await deleteAll(
      legacy.docs.map((d) => d.ref),
      tick,
    );
  await deleteDoc(doc(firestore, "shops", uid, "profile", "main"));
  await deleteDoc(doc(firestore, "shops", uid, "private", "recovery"));
  if (phone) await deleteDoc(doc(firestore, "recoveryLookup", await recoveryLookupId(phone))).catch(() => undefined);
  await deleteDoc(doc(firestore, "shops", uid, "private", "closing"));

  // The sign-in account itself (the owner was just re-checked above).
  await deleteUser(user);

  // This phone: forget the account, keep or erase the khata as chosen.
  if (phone) forgetLocalAccount(phone);
  await unlinkDevice();
  if (customers.length && tokens.length) {
    await db.customers.bulkPut(customers.filter((c) => c.shareToken).map((c) => ({ ...c, shareToken: undefined })));
  }
  if (eraseThisPhone) await clearDeviceData();
  await signOutAccount().catch(() => undefined);
}
