/**
 * Product lookup: ask every source about a barcode AT THE SAME TIME and show
 * what is known as soon as anything answers.
 *
 *   1. This phone's saved answers (instant, offline)
 *   2. The built-in Pakistan list (instant, offline)
 *   3. Other Bahi shops (shared catalog: names, and prices shops chose to share)
 *   4. Open Food / Beauty / Pet Food / Products Facts (names, sizes, photos)
 *   5. Open Prices (prices shoppers recorded in Pakistan)
 *
 * The barcode number alone also says where the brand registered it (896 =
 * Pakistan) and whether it is the shop's own scale label.
 */
import { db } from "@/data/schema";
import { loadCloud } from "@/lib/cloud";
import type { CatalogEntry } from "@/lib/catalogCloud";
import { isInStoreCode, isLookupable, normalizeCode } from "./gs1";
import { seedLookup, seedSearch } from "./seed";
import { openFacts, openPrices, searchByName, type Database, type FactsHit, type PriceSeen } from "./sources";
import { shelfFor } from "./categories";

export type SourceName = "saved" | "seed" | "bahi" | Database | "prices";

export interface PriceHint {
  /** The middle value: half of the shops are above it, half below. */
  value: number;
  low: number;
  high: number;
  count: number;
  /** Newest observation (ms), 0 when unknown. */
  latest: number;
}

export interface ProductInfo {
  code: string;
  /** Full shelf name, brand and size included ("Tapal Danedar 190 g"). */
  name: string;
  brand: string;
  size: string;
  /** Category tags and the database they came from, turned into a shelf name by categoryOf(). */
  tags: string[];
  db: Database;
  /** A category other Bahi shops gave it (already a shelf name). */
  shopCategory?: string;
  image?: string;
  /** Sources that knew this product. */
  sources: SourceName[];
  /** What Bahi shops sell it for, and buy it for. */
  sell?: PriceHint;
  buy?: PriceHint;
  /** Prices shoppers recorded on Open Prices (rupees). */
  seen?: PriceHint;
  /** How many shops named it (shared catalog). */
  shops: number;
}

export interface LookupProgress {
  info: ProductInfo | null;
  /** Sources still being asked. */
  pending: SourceName[];
  /** True when nothing could be reached and nothing was saved: probably offline. */
  offline: boolean;
}

// ── merging helpers (exported for tests) ─────────────────────────────────────

/** "Danedar" + "Tapal" + "190 g" → "Tapal Danedar 190 g" (no repeats). */
export function displayName(name: string, brand: string, size: string): string {
  const n = name.trim();
  const low = n.toLowerCase();
  const withBrand = brand && !low.includes(brand.toLowerCase()) ? `${brand} ${n}` : n;
  const sizeLow = size.toLowerCase().replace(/\s+/g, "");
  const has = withBrand.toLowerCase().replace(/\s+/g, "").includes(sizeLow);
  return (size && !has ? `${withBrand} ${size}` : withBrand).replace(/\s+/g, " ").slice(0, 120);
}

/**
 * The middle price of a list, ignoring values that are clearly typos
 * (under half or over double the middle).
 */
export function priceHint(values: { price: number; at: number }[]): PriceHint | undefined {
  const xs = values.filter((v) => Number.isFinite(v.price) && v.price > 0);
  if (!xs.length) return undefined;
  const mid = (arr: number[]) => {
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const rough = mid(xs.map((v) => v.price));
  const kept = xs.filter((v) => v.price >= rough / 2 && v.price <= rough * 2);
  const prices = kept.map((v) => v.price);
  return {
    value: Math.round(mid(prices)),
    low: Math.min(...prices),
    high: Math.max(...prices),
    count: kept.length,
    latest: Math.max(0, ...kept.map((v) => v.at)),
  };
}

const foldName = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** The name most shops agree on (newest wins a tie) and how many named it that way. */
export function majorityName(entries: Pick<CatalogEntry, "name" | "at">[]): { name: string; votes: number } | null {
  const groups = new Map<string, { name: string; votes: number; at: number }>();
  for (const e of entries) {
    const k = foldName(e.name);
    if (!k) continue;
    const g = groups.get(k);
    if (g) {
      g.votes++;
      if (e.at > g.at) Object.assign(g, { name: e.name, at: e.at });
    } else groups.set(k, { name: e.name, votes: 1, at: e.at });
  }
  let best: { name: string; votes: number; at: number } | null = null;
  for (const g of groups.values()) if (!best || g.votes > best.votes || (g.votes === best.votes && g.at > best.at)) best = g;
  return best ? { name: best.name, votes: best.votes } : null;
}

const YEAR = 365 * 24 * 3600 * 1000;

interface Parts {
  seed?: { name: string; brand: string; size: string; tags: string[]; db?: Database } | null;
  facts: FactsHit[];
  bahi?: CatalogEntry[];
  seen?: PriceSeen[];
}

/** Combine whatever has answered so far into one result. */
export function merge(code: string, parts: Parts, now = Date.now()): ProductInfo | null {
  const sources: SourceName[] = [];
  const fact = parts.facts[0];
  const fresh = (parts.bahi ?? []).filter((e) => !e.at || now - e.at < YEAR);
  const vote = majorityName(fresh);
  let name = "";
  let brand = "";
  let size = "";
  let tags: string[] = [];
  let dbName: Database = "food";
  let image: string | undefined;

  // Names: two or more shops agreeing beat the databases (they use the names
  // Pakistani customers ask for); otherwise the databases, then the built-in list.
  if (vote && vote.votes >= 2) name = vote.name;
  if (fact) {
    if (!name) name = displayName(fact.name, fact.brand, fact.size);
    brand = fact.brand;
    size = fact.size;
    tags = fact.tags;
    dbName = fact.db;
    image = fact.image;
  }
  if (parts.seed) {
    if (!name) name = displayName(parts.seed.name, parts.seed.brand, parts.seed.size);
    brand ||= parts.seed.brand;
    size ||= parts.seed.size;
    if (!tags.length) tags = parts.seed.tags;
    if (!fact && parts.seed.db) dbName = parts.seed.db;
    sources.push("seed");
  }
  if (!name && vote) name = vote.name;
  if (fresh.length) sources.push("bahi");
  for (const f of parts.facts) if (!sources.includes(f.db)) sources.push(f.db);
  if (!name) return null;

  const shopCategory = (() => {
    const counts = new Map<string, number>();
    for (const e of fresh) if (e.category) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
    let best = "";
    let n = 0;
    for (const [c, k] of counts) if (k > n) [best, n] = [c, k];
    return best || undefined;
  })();

  const seenPrices = (parts.seen ?? []).filter((p) => !p.discounted);
  if (seenPrices.length) sources.push("prices");
  return {
    code,
    name,
    brand: brand || fresh.find((e) => e.brand)?.brand || "",
    size: size || fresh.find((e) => e.size)?.size || "",
    tags,
    db: dbName,
    shopCategory,
    image,
    sources,
    sell: priceHint(fresh.filter((e) => e.price).map((e) => ({ price: e.price!, at: e.at }))),
    buy: priceHint(fresh.filter((e) => e.cost).map((e) => ({ price: e.cost!, at: e.at }))),
    seen: priceHint(seenPrices.map((p) => ({ price: p.price, at: Date.parse(p.date) || 0 }))),
    shops: fresh.length,
  };
}

/** The shelf name to suggest, in the app's language. */
export function categoryOf(info: ProductInfo, lang: "en" | "ur"): string {
  return info.shopCategory || shelfFor(info.tags, info.db, lang);
}

// ── cache ────────────────────────────────────────────────────────────────────

const HIT_FRESH_MS = 3 * 24 * 3600 * 1000; // prices move: ask again after a few days
const MISS_FRESH_MS = 24 * 3600 * 1000; // a product may be added to a database any day

async function readCache(code: string): Promise<{ info: ProductInfo | null; fresh: boolean } | null> {
  try {
    const row = await db.lookupCache.get(code);
    if (!row) return null;
    const age = Date.now() - row.at;
    const info = (row.result as ProductInfo | null) ?? null;
    return { info, fresh: age < (info ? HIT_FRESH_MS : MISS_FRESH_MS) };
  } catch {
    return null;
  }
}

async function writeCache(code: string, info: ProductInfo | null) {
  try {
    await db.lookupCache.put({ code, at: Date.now(), result: info });
    // Keep the cache small: the oldest answers go first.
    const n = await db.lookupCache.count();
    if (n > 3000) {
      const old = await db.lookupCache.orderBy("at").limit(n - 2500).primaryKeys();
      await db.lookupCache.bulkDelete(old);
    }
  } catch {
    /* the cache is a nicety */
  }
}

// ── the lookup ───────────────────────────────────────────────────────────────

const DATABASES: Database[] = ["food", "beauty", "products", "pet"];

/**
 * Look a barcode up everywhere at once. `onUpdate` is called every time a
 * source answers, so the screen can fill in as results arrive.
 */
export async function lookupProduct(
  rawCode: string,
  opts: { onUpdate?: (p: LookupProgress) => void; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<LookupProgress> {
  const code = normalizeCode(rawCode);
  const { onUpdate, signal } = opts;
  const ms = opts.timeoutMs ?? 6000;
  if (!isLookupable(code)) return { info: null, pending: [], offline: false };

  const cached = await readCache(code);
  const parts: Parts = { facts: [] };
  const pending = new Set<SourceName>();
  let reached = false;
  let last: ProductInfo | null = cached?.info ?? null;

  const emit = () => {
    if (signal?.aborted) return;
    const merged = merge(code, parts);
    // Keep the saved answer on screen until something better arrives.
    const info = merged ?? last;
    onUpdate?.({ info, pending: [...pending], offline: false });
  };

  if (cached?.info) onUpdate?.({ info: cached.info, pending: cached.fresh ? [] : ["bahi"], offline: false });
  if (cached?.fresh) return { info: cached.info, pending: [], offline: false };

  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  const task = <T,>(name: SourceName, p: Promise<T>, apply: (v: T) => void) => {
    pending.add(name);
    return p
      .then((v) => {
        apply(v);
      })
      .catch(() => {})
      .finally(() => {
        pending.delete(name);
        emit();
      });
  };

  const jobs: Promise<void>[] = [
    task("seed", seedLookup(code), (v) => {
      parts.seed = v;
    }),
  ];
  if (online) {
    for (const d of DATABASES)
      jobs.push(
        task(d, openFacts(d, code, ms, signal), (hit) => {
          if (hit !== undefined) reached = true;
          if (hit) {
            parts.facts.push(hit);
            // Food first, then beauty, household, pet: the likeliest shelf wins ties.
            parts.facts.sort((a, b) => DATABASES.indexOf(a.db) - DATABASES.indexOf(b.db));
          }
        }),
      );
    jobs.push(
      task("prices", openPrices(code, ms, signal), (v) => {
        if (v !== undefined) {
          reached = true;
          parts.seen = v;
        }
      }),
    );
    jobs.push(
      task(
        "bahi",
        withTimeout(loadCloud().then((c) => c.readCatalog(code)), ms + 2000),
        (v) => {
          reached = true;
          parts.bahi = v;
        },
      ),
    );
  }
  emit();
  await Promise.all(jobs);

  const info = merge(code, parts);
  if (signal?.aborted) return { info: info ?? last, pending: [], offline: false };
  // Only remember an answer that actually reached the internet.
  if (reached) {
    await writeCache(code, info);
    last = info;
  }
  const result = { info: info ?? (reached ? null : last), pending: [], offline: !reached && !info && !last };
  onUpdate?.(result);
  return result;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))]);
}

// ── search by name ───────────────────────────────────────────────────────────

export interface NameSuggestion {
  code: string;
  name: string;
  brand: string;
  size: string;
  tags: string[];
  db: Database;
  image?: string;
  from: "seed" | "online";
}

/** Products whose name matches what is being typed: built-in list first, then online. */
export async function suggestByName(q: string, opts: { signal?: AbortSignal; online?: boolean } = {}): Promise<NameSuggestion[]> {
  const local = (await seedSearch(q, 6)).map<NameSuggestion>((s) => ({
    code: s.code,
    name: displayName(s.name, s.brand, s.size),
    brand: s.brand,
    size: s.size,
    tags: s.tags,
    db: "food",
    from: "seed",
  }));
  if (opts.online === false || (typeof navigator !== "undefined" && navigator.onLine === false)) return local;
  const remote = (await searchByName(q, 5000, opts.signal)) ?? [];
  const seen = new Set(local.map((s) => normalizeCode(s.code)));
  const extra = remote
    .filter((h) => !seen.has(normalizeCode(h.code)) && !isInStoreCode(h.code))
    .map<NameSuggestion>((h) => ({
      code: h.code,
      name: displayName(h.name, h.brand, h.size),
      brand: h.brand,
      size: h.size,
      tags: h.tags,
      db: h.db,
      image: h.image,
      from: "online",
    }));
  return [...local, ...extra].slice(0, 10);
}

export { originOf, isInStoreCode, isLookupable, normalizeCode } from "./gs1";
export { shelfFor } from "./categories";

/** Drop the saved answer for a code (after this shop shared a better one). */
export async function forgetLookup(code: string): Promise<void> {
  try {
    await db.lookupCache.delete(normalizeCode(code));
  } catch {
    /* ignore */
  }
}
