/**
 * catalogCloud.ts — the Bahi shared product catalog (Firestore).
 *
 * catalog/{barcode}/shops/{uid}: what ONE signed-in shop calls this barcode,
 * and — only if that shop chose to share — the price it sells at and buys at.
 * No shop name, no customer, no quantity, nothing else. Every shop can only
 * write its own document; anyone can read (a shop that never signed in still
 * benefits). The app takes the name most shops agree on and the middle price,
 * so one wrong or mischievous entry can't take over.
 *
 * Loaded lazily through cloud.ts (it needs Firebase).
 */
import { collection, deleteField, doc, getDocs, limit, query, serverTimestamp, setDoc, Timestamp } from "firebase/firestore";
import { auth, firestore } from "./firebase";

export interface CatalogEntry {
  name: string;
  brand?: string;
  size?: string;
  category?: string;
  price?: number;
  cost?: number;
  /** ms since epoch */
  at: number;
}

const CODE = /^\d{8,14}$/;

export async function readCatalog(code: string): Promise<CatalogEntry[]> {
  if (!CODE.test(code)) return [];
  const snap = await getDocs(query(collection(firestore, "catalog", code, "shops"), limit(60)));
  const out: CatalogEntry[] = [];
  snap.forEach((d) => {
    const x = d.data() as Record<string, unknown>;
    if (typeof x.name !== "string" || !x.name.trim()) return;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    out.push({
      name: x.name.trim(),
      brand: str(x.brand),
      size: str(x.size),
      category: str(x.category),
      price: num(x.price),
      cost: num(x.cost),
      at: x.at instanceof Timestamp ? x.at.toMillis() : 0,
    });
  });
  return out;
}

/** Share this shop's view of a product. Does nothing when not signed in. */
export async function shareToCatalog(
  code: string,
  entry: { name: string; brand?: string; size?: string; category?: string; price?: number; cost?: number },
): Promise<boolean> {
  const uid = auth.currentUser?.uid;
  if (!uid || !CODE.test(code) || !entry.name.trim()) return false;
  const clip = (s: string | undefined, n: number) => (s && s.trim() ? s.trim().slice(0, n) : deleteField());
  const money = (v: number | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 10_000_000 ? Math.round(v * 100) / 100 : deleteField());
  await setDoc(
    doc(firestore, "catalog", code, "shops", uid),
    {
      name: entry.name.trim().slice(0, 120),
      brand: clip(entry.brand, 60),
      size: clip(entry.size, 30),
      category: clip(entry.category, 40),
      price: money(entry.price),
      cost: money(entry.cost),
      at: serverTimestamp(),
    },
    { merge: true },
  );
  return true;
}
