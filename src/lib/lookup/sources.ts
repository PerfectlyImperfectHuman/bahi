/**
 * The open product databases Bahi asks, all free and run by the non-profit
 * Open Food Facts. They allow calls straight from the phone (CORS), need no
 * key, and only ever receive the barcode or the typed name — no shop data.
 *
 *   Open Food Facts      food & drink        world.openfoodfacts.org
 *   Open Beauty Facts    soap, shampoo, …    world.openbeautyfacts.org
 *   Open Pet Food Facts  pet food            world.openpetfoodfacts.org
 *   Open Products Facts  everything else     world.openproductsfacts.org
 *   Open Prices          prices people saw   prices.openfoodfacts.org
 *   Search-a-licious     search by name      search.openfoodfacts.org
 */
import { codeVariants } from "./gs1";

export type Database = "food" | "beauty" | "pet" | "products";

export const DATABASE_HOST: Record<Database, string> = {
  food: "https://world.openfoodfacts.org",
  beauty: "https://world.openbeautyfacts.org",
  pet: "https://world.openpetfoodfacts.org",
  products: "https://world.openproductsfacts.org",
};

export interface FactsHit {
  db: Database;
  code: string;
  name: string;
  brand: string;
  size: string;
  tags: string[];
  image?: string;
}

export interface PriceSeen {
  price: number;
  date: string;
  city?: string;
  discounted?: boolean;
}

/** undefined = the call failed (offline, slow, blocked); null = the database doesn't know it. */
async function getJson<T>(url: string, ms: number, outer?: AbortSignal): Promise<T | null | undefined> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const stop = () => ctrl.abort();
  outer?.addEventListener("abort", stop);
  try {
    const res = await fetch(url, { signal: ctrl.signal, credentials: "omit", referrerPolicy: "no-referrer" });
    if (res.status === 404) return null;
    if (!res.ok) return undefined;
    return (await res.json()) as T;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", stop);
  }
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ").trim() : "");
/** "xx:Shan Foods" / "Shan,Shan Foods" → "Shan". */
export const firstBrand = (v: unknown) =>
  text(v)
    .split(",")[0]
    .replace(/^[a-z]{2}:/, "")
    .trim();
const httpsImage = (v: unknown) => {
  const s = text(v);
  return /^https:\/\/images\.open(food|beauty|petfood|products)facts\.org\//.test(s) ? s : undefined;
};

interface FactsProduct {
  product_name?: string;
  product_name_en?: string;
  product_name_ur?: string;
  generic_name?: string;
  brands?: string | string[];
  quantity?: string;
  categories_tags?: string[];
  image_small_url?: string;
  image_front_small_url?: string;
}

export function toHit(db: Database, code: string, p: FactsProduct): FactsHit | null {
  const name = text(p.product_name_en) || text(p.product_name) || text(p.generic_name) || text(p.product_name_ur);
  if (!name) return null;
  return {
    db,
    code,
    name: name.slice(0, 120),
    brand: firstBrand(p.brands).slice(0, 60),
    size: text(p.quantity).slice(0, 30),
    tags: Array.isArray(p.categories_tags) ? p.categories_tags.slice(0, 40) : [],
    image: httpsImage(p.image_front_small_url) ?? httpsImage(p.image_small_url),
  };
}

const FIELDS = "product_name,product_name_en,product_name_ur,generic_name,brands,quantity,categories_tags,image_small_url,image_front_small_url";

/** One database, every spelling of the code (UPC-A with and without the leading 0). */
export async function openFacts(db: Database, code: string, ms = 5000, signal?: AbortSignal): Promise<FactsHit | null | undefined> {
  let failed = false;
  for (const c of codeVariants(code)) {
    const data = await getJson<{ status?: number; product?: FactsProduct }>(
      `${DATABASE_HOST[db]}/api/v2/product/${encodeURIComponent(c)}.json?fields=${FIELDS}`,
      ms,
      signal,
    );
    if (data === undefined) failed = true;
    else if (data && data.status === 1 && data.product) {
      const hit = toHit(db, c, data.product);
      if (hit) return hit;
    }
  }
  return failed ? undefined : null;
}

/** Prices shoppers recorded in Pakistan (rupees only), newest first. */
export async function openPrices(code: string, ms = 5000, signal?: AbortSignal): Promise<PriceSeen[] | undefined> {
  const out: PriceSeen[] = [];
  let failed = false;
  for (const c of codeVariants(code)) {
    const data = await getJson<{ items?: { price?: number; price_is_discounted?: boolean; date?: string; currency?: string; location?: { osm_address_city?: string } }[] }>(
      `https://prices.openfoodfacts.org/api/v1/prices?product_code=${encodeURIComponent(c)}&currency=PKR&order_by=-date&size=30`,
      ms,
      signal,
    );
    if (data === undefined) failed = true;
    for (const it of data?.items ?? []) {
      const price = Number(it.price);
      if (it.currency && it.currency !== "PKR") continue;
      if (!Number.isFinite(price) || price <= 0 || price > 10_000_000) continue;
      out.push({ price, date: String(it.date ?? ""), city: it.location?.osm_address_city || undefined, discounted: !!it.price_is_discounted });
    }
  }
  return failed && !out.length ? undefined : out;
}

/** Search all open databases by name ("tapal danedar"). Pakistani barcodes are listed first. */
export async function searchByName(q: string, ms = 5000, signal?: AbortSignal): Promise<FactsHit[] | undefined> {
  const query = q.trim();
  if (query.length < 3) return [];
  const data = await getJson<{ hits?: (FactsProduct & { code?: string })[] }>(
    `https://search.openfoodfacts.org/search?q=${encodeURIComponent(query)}&page_size=12&fields=code,${FIELDS}`,
    ms,
    signal,
  );
  if (data === undefined) return undefined;
  const hits = (data?.hits ?? [])
    .map((h) => (h.code && /^\d{8,14}$/.test(h.code) ? toHit("food", h.code, h) : null))
    .filter((h): h is FactsHit => !!h);
  return hits.sort((a, b) => Number(b.code.startsWith("896")) - Number(a.code.startsWith("896")));
}
