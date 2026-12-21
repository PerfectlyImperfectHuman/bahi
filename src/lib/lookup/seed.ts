/**
 * The built-in Pakistan product list: products with Pakistani barcodes (896…)
 * or sold in Pakistan, taken from the Open Food Facts database (ODbL — see
 * src/data/seed/README.md). It ships inside the app, so these are found
 * instantly and with no internet. Downloaded only when first needed.
 */
import { normalizeCode } from "./gs1";

/** [code, name, brand, size, categoryTags (comma separated, most specific last)] */
type Row = [string, string, string, string, string];

export interface SeedItem {
  code: string;
  name: string;
  brand: string;
  size: string;
  tags: string[];
}

let loading: Promise<Map<string, SeedItem>> | null = null;

function load(): Promise<Map<string, SeedItem>> {
  return (loading ??= import("@/data/seed/pk-products.json")
    .then((m) => {
      const rows = (m.default as unknown as { items: Row[] }).items;
      const map = new Map<string, SeedItem>();
      for (const [code, name, brand, size, tags] of rows)
        map.set(normalizeCode(code), { code, name, brand, size, tags: tags ? tags.split(",") : [] });
      return map;
    })
    .catch((e) => {
      loading = null;
      throw e;
    }));
}

export async function seedLookup(code: string): Promise<SeedItem | null> {
  try {
    return (await load()).get(normalizeCode(code)) ?? null;
  } catch {
    return null;
  }
}

const fold = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Products whose name or brand contains every typed word. Best matches first. */
export async function seedSearch(q: string, max = 8): Promise<SeedItem[]> {
  const words = fold(q).split(" ").filter((w) => w.length >= 2);
  if (!words.length) return [];
  let map: Map<string, SeedItem>;
  try {
    map = await load();
  } catch {
    return [];
  }
  const scored: [number, SeedItem][] = [];
  for (const it of map.values()) {
    const hay = fold(`${it.brand} ${it.name} ${it.size}`);
    if (!words.every((w) => hay.includes(w))) continue;
    const name = fold(it.name);
    const score = (name.startsWith(words[0]) ? 4 : 0) + (fold(it.brand).startsWith(words[0]) ? 2 : 0) - name.length / 100;
    scored.push([score, it]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, max).map(([, it]) => it);
}

export async function seedSize(): Promise<number> {
  try {
    return (await load()).size;
  } catch {
    return 0;
  }
}
