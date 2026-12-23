/**
 * Offline product lists from the Open Food Facts family of open databases
 * (ODbL — see src/data/seed/README.md):
 *
 *   - The Pakistan list: products with Pakistani barcodes (896…) or sold in
 *     Pakistan. Built into the app; found instantly and searchable by name.
 *   - Import lists (public/barcodes/): products registered in the countries
 *     Pakistani shops import from. Split by the first digits of the barcode;
 *     only the one small file a scanned code needs is opened. Inside the
 *     Android app they are on the phone, so they work with no internet.
 */
import { normalizeCode } from "./gs1";

/** [code, name, brand, size, categoryTags (comma separated, most specific last), database letter?] */
type Row = [string, string, string, string, string, string?];

export interface SeedItem {
  code: string;
  name: string;
  brand: string;
  size: string;
  tags: string[];
  /** Which open database it came from, when not Open Food Facts. */
  db?: "beauty" | "pet" | "products";
}

const DB_OF: Record<string, SeedItem["db"]> = { b: "beauty", p: "pet", o: "products" };
const toItem = ([code, name, brand, size, tags, d]: Row): SeedItem => ({ code, name, brand, size, tags: tags ? tags.split(",") : [], db: d ? DB_OF[d] : undefined });

let loading: Promise<Map<string, SeedItem>> | null = null;

function load(): Promise<Map<string, SeedItem>> {
  return (loading ??= import("@/data/seed/pk-products.json")
    .then((m) => {
      const rows = (m.default as unknown as { items: Row[] }).items;
      const map = new Map<string, SeedItem>();
      for (const r of rows) map.set(normalizeCode(r[0]), toItem(r));
      return map;
    })
    .catch((e) => {
      loading = null;
      throw e;
    }));
}

// ── import lists, one small file per barcode prefix ──────────────────────────

const BASE = (typeof import.meta !== "undefined" && import.meta.env?.BASE_URL) || "/";
let shardIndex: Promise<Set<string> | null> | null = null;
const shards = new Map<string, Promise<Map<string, SeedItem> | null>>();
const MAX_SHARDS = 6;

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${BASE}barcodes/${path}`, { credentials: "omit" });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

function indexOfShards(): Promise<Set<string> | null> {
  return (shardIndex ??= getJson<{ shards?: string[] }>("index.json").then((x) => {
    if (!x?.shards) {
      shardIndex = null; // offline on the web: try again next time
      return null;
    }
    return new Set(x.shards);
  }));
}

/** The file holding this code, if there is one ("62810" before "6281"). */
export function shardFor(code: string, keys: Set<string>): string | null {
  for (const n of [5, 4]) if (code.length >= n && keys.has(code.slice(0, n))) return code.slice(0, n);
  return null;
}

async function shardLookup(code: string): Promise<SeedItem | null> {
  if (!/^\d{13}$/.test(code)) return null;
  const keys = await indexOfShards();
  const key = keys && shardFor(code, keys);
  if (!key) return null;
  let p = shards.get(key);
  if (!p) {
    p = getJson<{ items: Row[] }>(`${key}.json`).then((x) => {
      if (!x?.items) {
        shards.delete(key);
        return null;
      }
      return new Map(x.items.map((r) => [normalizeCode(r[0]), toItem(r)]));
    });
    shards.set(key, p);
    // Keep memory small on cheap phones: forget the oldest file.
    if (shards.size > MAX_SHARDS) shards.delete(shards.keys().next().value as string);
  }
  return (await p)?.get(code) ?? null;
}

/** Offline answer for a barcode: the Pakistan list first, then the import lists. */
export async function seedLookup(code: string): Promise<SeedItem | null> {
  const c = normalizeCode(code);
  try {
    const hit = (await load()).get(c);
    if (hit) return hit;
  } catch {
    /* fall through to the import lists */
  }
  return shardLookup(c);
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
