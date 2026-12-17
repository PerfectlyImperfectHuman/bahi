/**
 * Name suggestion for a new barcode, from Open Food Facts (a free, open
 * product database with many Pakistani packaged goods). Only the barcode
 * number is sent. Offline, slow or unknown → null, and the shopkeeper just
 * types the name. Never blocks saving.
 */
export interface LookupResult {
  name: string;
  brand: string;
  size: string;
}

const cache = new Map<string, LookupResult | null>();

export async function lookupBarcode(code: string, timeoutMs = 4500): Promise<LookupResult | null> {
  const c = code.trim();
  if (!/^\d{8,14}$/.test(c)) return null;
  if (cache.has(c)) return cache.get(c)!;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${c}.json?fields=product_name,product_name_en,brands,quantity`,
      { signal: ctrl.signal, credentials: "omit", referrerPolicy: "no-referrer" },
    );
    if (!res.ok) {
      if (res.status === 404) cache.set(c, null);
      return null;
    }
    const data = (await res.json()) as {
      status?: number;
      product?: { product_name?: string; product_name_en?: string; brands?: string; quantity?: string };
    };
    const p = data.product;
    const rawName = (p?.product_name_en || p?.product_name || "").trim();
    if (data.status !== 1 || !p || !rawName) {
      cache.set(c, null);
      return null;
    }
    const brand = (p.brands ?? "").split(",")[0].trim();
    const size = (p.quantity ?? "").trim();
    const withBrand = brand && !rawName.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${rawName}` : rawName;
    const name = (size && !withBrand.toLowerCase().includes(size.toLowerCase()) ? `${withBrand} ${size}` : withBrand).slice(0, 120);
    const out = { name, brand, size };
    cache.set(c, out);
    return out;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
