import { fold } from "@/lib/textMatch";

/**
 * Search that learns this shop's own words. When someone searches "khansi wala"
 * and picks Hydryllin, the next "khansi wala" puts Hydryllin first, even if the
 * words alone would not have found it. Kept on this phone only.
 */
const KEY = "munshi.searchPicks.v1";
const MAX_QUERIES = 600;
const MAX_PER_QUERY = 5;

type Picks = Record<string, Record<string, number>>; // query → item id → times picked

let cache: Picks | null = null;
function load(): Picks {
  if (cache) return cache;
  try {
    cache = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Picks;
  } catch {
    cache = {};
  }
  return cache!;
}
function save(p: Picks) {
  cache = p;
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage full or blocked: learning is a bonus */
  }
}

/** The form a query is remembered by: case, spacing and Urdu letter forms do not matter. */
export const pickKey = (query: string) =>
  fold(query)
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * A search that found nothing, kept for a short while: when the item is then
 * found with other words and picked, the first words learn it too.
 */
let missed: { key: string; at: number } | null = null;
const MISS_MS = 60_000;

/** Call when a search shows its results (count = how many). */
export function noteResults(query: string, count: number): void {
  const k = pickKey(query);
  if (count > 0 || k.length < 3) return;
  // While deleting, the shorter words that also find nothing do not replace what was typed.
  if (missed && Date.now() - missed.at < MISS_MS && missed.key.startsWith(k)) return;
  missed = { key: k, at: Date.now() };
}

/** Remember that this item was picked for this search. */
export function rememberPick(query: string, id: string): void {
  if (missed && Date.now() - missed.at < MISS_MS && missed.key !== pickKey(query)) learn(missed.key, id);
  missed = null;
  learn(pickKey(query), id);
}

function learn(k: string, id: string): void {
  if (k.length < 2 || !id) return;
  const p = { ...load() };
  const row = { ...(p[k] ?? {}) };
  row[id] = (row[id] ?? 0) + 1;
  // Keep the few most picked for each search.
  // Newest search last, so the oldest are dropped first.
  delete p[k];
  p[k] = Object.fromEntries(
    Object.entries(row)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_PER_QUERY),
  );
  const keys = Object.keys(p);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_QUERIES))) delete p[old];
  save(p);
}

/**
 * Put the items picked before for this search first, most picked first. An item
 * picked before is shown even when the search would not have found it.
 */
export function withPicks<T>(found: T[], query: string, all: T[], idOf: (x: T) => string): T[] {
  const row = load()[pickKey(query)];
  if (!row) return found;
  const byId = new Map(all.map((x) => [idOf(x), x]));
  const first = Object.entries(row)
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => byId.get(id))
    .filter((x): x is T => x !== undefined);
  if (!first.length) return found;
  return [...first, ...found.filter((x) => !first.includes(x))];
}

/** For tests. */
export function forgetPicks(): void {
  cache = {};
  missed = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
