/**
 * Give back to the shared Bahi product list after an item is saved, so the
 * next shop that scans the same barcode gets the name (and, if this shop
 * chose to share them, the prices) in a flash.
 *
 * Only for signed-in shops, only real product barcodes (never the shop's own
 * scale labels or made-up codes), and never blocking: failures are ignored.
 */
import { getSyncStatus } from "@/lib/syncStatus";
import { loadCloud } from "@/lib/cloud";
import type { Product, Settings } from "@/types";
import { isLookupable, normalizeCode } from "./gs1";
import { forgetLookup } from "./index";

/** Defaults: names on, prices off, costs off. */
export function sharingOf(s: Pick<Settings, "shareNames" | "sharePrices" | "shareCosts"> | undefined) {
  const names = s?.shareNames !== false;
  return { names, prices: names && s?.sharePrices === true, costs: names && s?.shareCosts === true };
}

export function canShare(): boolean {
  return !!getSyncStatus().uid;
}

export async function shareProduct(
  p: Pick<Product, "sku" | "name" | "category" | "price" | "costPrice">,
  settings: Pick<Settings, "shareNames" | "sharePrices" | "shareCosts"> | undefined,
  extra: { brand?: string; size?: string } = {},
): Promise<boolean> {
  const share = sharingOf(settings);
  const code = normalizeCode(p.sku || "");
  if (!share.names || !canShare() || !isLookupable(code) || !p.name.trim()) return false;
  try {
    const cloud = await loadCloud();
    const ok = await cloud.shareToCatalog(code, {
      name: p.name,
      brand: extra.brand,
      size: extra.size,
      category: p.category && p.category !== "General" ? p.category : undefined,
      price: share.prices && p.price > 0 ? p.price : undefined,
      cost: share.costs && p.costPrice > 0 ? p.costPrice : undefined,
    });
    if (ok) void forgetLookup(code);
    return ok;
  } catch {
    return false;
  }
}
