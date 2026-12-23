import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The shared Bahi catalog needs Firebase; stand in for it.
const catalog = vi.hoisted(() => ({ fail: false, entries: [] as { name: string; price?: number; cost?: number; category?: string; at: number }[] }));
vi.mock("@/lib/cloud", () => ({
  loadCloud: async () => ({
    readCatalog: async () => {
      if (catalog.fail) throw new Error("unavailable");
      return catalog.entries;
    },
    shareToCatalog: async () => true,
  }),
}));

import { db } from "@/data/schema";
import { normalizeCode, isLookupable, isInStoreCode, originOf, codeVariants } from "@/lib/lookup/gs1";
import { shelfFor } from "@/lib/lookup/categories";
import { displayName, majorityName, merge, priceHint, lookupProduct, categoryOf } from "@/lib/lookup";
import { seedLookup, seedSearch, seedSize } from "@/lib/lookup/seed";
import { fillFromLookup } from "@/lib/lookup/fill";
import { sharingOf } from "@/lib/lookup/share";
import { toHit } from "@/lib/lookup/sources";

describe("barcode numbers", () => {
  it("treats UPC-A and EAN-13 spellings as one code", () => {
    expect(normalizeCode("012345678905")).toBe("0012345678905");
    expect(codeVariants("0012345678905")).toEqual(["0012345678905", "012345678905"]);
  });
  it("only looks up real product barcodes", () => {
    expect(isLookupable("8961103600707")).toBe(true); // Tapal Danedar
    expect(isLookupable("8961103600708")).toBe(false); // wrong check digit
    expect(isLookupable("2012345000017")).toBe(false); // shop scale label
    expect(isLookupable("12345")).toBe(false);
    expect(isInStoreCode("2012345000017")).toBe(true);
  });
  it("knows where a barcode was issued", () => {
    expect(originOf("8961103600707", "en")).toBe("Pakistan");
    expect(originOf("8961103600707", "ur")).toBe("پاکستان");
    expect(originOf("8901030865237", "en")).toBe("India");
    expect(originOf("6291041500213", "en")).toMatch(/Emirates|UAE/);
  });
});

describe("shelves", () => {
  it("maps database categories to a shop shelf, most specific first", () => {
    expect(shelfFor(["en:beverages", "en:hot-beverages", "en:teas", "en:black-teas"], "food", "en")).toBe("Tea");
    expect(shelfFor(["en:snacks", "en:sweet-snacks", "en:biscuits-and-cakes", "en:biscuits"], "food", "en")).toBe("Biscuits");
    expect(shelfFor([], "beauty", "en")).toBe("Personal care");
    expect(shelfFor(["en:teas"], "food", "ur")).not.toBe("Tea");
  });
});

describe("merging answers", () => {
  it("builds a shelf name without repeating the brand or size", () => {
    expect(displayName("Danedar", "Tapal", "190 g")).toBe("Tapal Danedar 190 g");
    expect(displayName("Tapal Danedar 190g", "Tapal", "190 g")).toBe("Tapal Danedar 190g");
  });
  it("takes the middle price and ignores typos", () => {
    const h = priceHint([500, 520, 510, 5200, 50].map((price) => ({ price, at: 1 })))!;
    expect(h.value).toBe(510);
    expect(h.count).toBe(3);
    expect([h.low, h.high]).toEqual([500, 520]);
    expect(priceHint([])).toBeUndefined();
  });
  it("picks the name most shops agree on", () => {
    const m = majorityName([
      { name: "Tapal Danedar 190g", at: 1 },
      { name: "tapal danedar 190 g", at: 3 },
      { name: "Chai", at: 5 },
    ]);
    expect(m).toEqual({ name: "tapal danedar 190 g", votes: 2 });
  });
  it("prefers two agreeing shops over a database, and one shop under it", () => {
    const fact = { db: "food" as const, code: "x", name: "Danedar Loose Tea", brand: "Tapal", size: "", tags: ["teas"] };
    const two = merge("x", { facts: [fact], bahi: [{ name: "Tapal Danedar 95g", at: Date.now() }, { name: "Tapal Danedar 95g", at: Date.now() }] });
    expect(two?.name).toBe("Tapal Danedar 95g");
    const one = merge("x", { facts: [fact], bahi: [{ name: "chai", at: Date.now(), price: 260 }] });
    expect(one?.name).toBe("Tapal Danedar Loose Tea");
    expect(one?.sell?.value).toBe(260);
    expect(one?.sources).toEqual(["bahi", "food"]);
  });
  it("ignores shop entries older than a year", () => {
    const old = Date.now() - 400 * 864e5;
    expect(merge("x", { facts: [], bahi: [{ name: "Old name", at: old, price: 10 }] })).toBeNull();
  });
  it("keeps only https product photos from the open databases", () => {
    const hit = toHit("food", "1", { product_name: "A", image_front_small_url: "http://evil.example/x.jpg" });
    expect(hit?.image).toBeUndefined();
    const ok = toHit("food", "1", { product_name: "A", image_front_small_url: "https://images.openfoodfacts.org/images/products/1.jpg" });
    expect(ok?.image).toMatch(/^https:\/\/images\.openfoodfacts/);
  });
});

describe("built-in Pakistan list", () => {
  it("is loaded and searchable offline", async () => {
    expect(await seedSize()).toBeGreaterThan(1000);
    const hit = await seedLookup("8961103600707");
    expect(hit?.brand).toBe("Tapal");
    const found = await seedSearch("tapal danedar");
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((f) => /tapal/i.test(f.brand + f.name))).toBe(true);
  });
});

describe("form filling", () => {
  const info = merge("8961103600707", {
    facts: [{ db: "food", code: "8961103600707", name: "Danedar", brand: "Tapal", size: "190 g", tags: ["teas"] }],
    bahi: [
      { name: "x", price: 520, cost: 470, at: Date.now() },
      { name: "y", price: 530, cost: 480, at: Date.now() },
    ],
  })!;
  it("fills empty fields and never overwrites what was typed", () => {
    const blank = { name: "", category: "", price: "", cost: "", unit: "pcs" };
    const a = fillFromLookup(blank, {}, info, "en", ["tea"]);
    expect(a.f).toMatchObject({ name: "Tapal Danedar 190 g", category: "tea", price: "525", cost: "475", unit: "pcs" });
    const typed = fillFromLookup({ ...blank, price: "550" }, {}, info, "en", []);
    expect(typed.f.price).toBe("550");
    expect(typed.auto.price).toBeUndefined();
    // A second, better result may replace what the first result filled.
    const again = fillFromLookup(a.f, a.auto, { ...info, name: "Tapal Danedar 190g Pouch" }, "en", []);
    expect(again.f.name).toBe("Tapal Danedar 190g Pouch");
  });
  it("uses the category shops gave it, else the shelf", () => {
    expect(categoryOf({ ...info, shopCategory: "Chai" }, "en")).toBe("Chai");
    expect(categoryOf(info, "en")).toBe("Tea");
  });
});

describe("sharing defaults", () => {
  it("shares names unless turned off, prices only when turned on", () => {
    expect(sharingOf(undefined)).toEqual({ names: true, prices: false, costs: false });
    expect(sharingOf({ sharePrices: true })).toEqual({ names: true, prices: true, costs: false });
    expect(sharingOf({ shareNames: false, sharePrices: true, shareCosts: true })).toEqual({ names: false, prices: false, costs: false });
  });
});

describe("lookupProduct", () => {
  const realFetch = globalThis.fetch;
  let calls: string[] = [];
  beforeEach(async () => {
    calls = [];
    catalog.entries = [];
    catalog.fail = false;
    await db.lookupCache.clear();
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      calls.push(u);
      if (u.startsWith("https://world.openfoodfacts.org") && u.includes("8961103600707"))
        return new Response(
          JSON.stringify({
            status: 1,
            product: { product_name: "Danedar Loose Tea", brands: "Tapal", quantity: "95 g", categories_tags: ["en:teas"], image_front_small_url: "https://images.openfoodfacts.org/a.jpg" },
          }),
          { status: 200 },
        );
      if (u.startsWith("https://prices.openfoodfacts.org")) return new Response(JSON.stringify({ items: [{ price: 300, currency: "PKR", date: "2026-01-02" }] }), { status: 200 });
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("asks every source, reports progress, and remembers the answer", async () => {
    catalog.entries = [{ name: "Tapal Danedar 95g", price: 290, cost: 260, at: Date.now() }];
    const updates: number[] = [];
    const r = await lookupProduct("8961103600707", { onUpdate: (p) => updates.push(p.pending.length) });
    expect(r.info?.name).toBe("Tapal Danedar Loose Tea 95 g");
    expect(r.info?.sell?.value).toBe(290);
    expect(r.info?.buy?.value).toBe(260);
    expect(r.info?.seen?.value).toBe(300);
    expect(r.info?.image).toBe("https://images.openfoodfacts.org/a.jpg");
    expect(r.info?.sources).toEqual(expect.arrayContaining(["seed", "bahi", "food", "prices"]));
    expect(updates.length).toBeGreaterThan(2);
    expect(updates[updates.length - 1]).toBe(0);
    // All four product databases were asked.
    for (const host of ["openfoodfacts", "openbeautyfacts", "openpetfoodfacts", "openproductsfacts"]) expect(calls.some((c) => c.includes(`world.${host}`))).toBe(true);

    const before = calls.length;
    const again = await lookupProduct("8961103600707");
    expect(again.info?.name).toBe(r.info?.name);
    expect(calls.length).toBe(before); // from this phone's saved answers
  });

  it("does not ask the internet about shop labels or mistyped codes", async () => {
    expect((await lookupProduct("2012345000017")).info).toBeNull();
    expect((await lookupProduct("8961103600708")).info).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("still answers from the built-in list when offline", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("offline");
    }) as typeof fetch;
    catalog.fail = true;
    const r = await lookupProduct("8961103600707");
    expect(r.info?.brand).toBe("Tapal");
    expect(r.info?.sources).toContain("seed");
    expect(await db.lookupCache.count()).toBe(0); // an offline answer isn't remembered
  });
});

describe("import lists (one file per barcode prefix)", () => {
  it("picks the longest matching file", async () => {
    const { shardFor } = await import("@/lib/lookup/seed");
    const keys = new Set(["6281", "62810", "8690"]);
    expect(shardFor("6281012345678", keys)).toBe("62810");
    expect(shardFor("6281912345678", keys)).toBe("6281");
    expect(shardFor("8961103600707", keys)).toBeNull();
  });
  it("finds an imported product from its file, offline lists only", async () => {
    const fs = await import("node:fs");
    const files = fs.readdirSync("public/barcodes").filter((f) => /^\d+\.json$/.test(f));
    const key = files[0].replace(".json", "");
    const row = JSON.parse(fs.readFileSync(`public/barcodes/${key}.json`, "utf8")).items[0];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      const name = String(url).split("/barcodes/")[1];
      if (!name || !fs.existsSync(`public/barcodes/${name}`)) return new Response("", { status: 404 });
      return new Response(fs.readFileSync(`public/barcodes/${name}`, "utf8"), { status: 200 });
    }) as typeof fetch;
    try {
      const hit = await seedLookup(row[0]);
      expect(hit?.name).toBe(row[1]);
      expect(await seedLookup("6299999999992")).toBeNull();
    } finally {
      globalThis.fetch = real;
    }
  });
  it("every row has a valid check digit and a readable name", async () => {
    const fs = await import("node:fs");
    const ok = (c: string) => {
      const d = [...c].map(Number);
      const sum = d.slice(0, -1).reverse().reduce((s, x, i) => s + x * (i % 2 === 0 ? 3 : 1), 0);
      return (10 - (sum % 10)) % 10 === d[d.length - 1];
    };
    const pk = JSON.parse(fs.readFileSync("src/data/seed/pk-products.json", "utf8")).items as string[][];
    const rows = [...pk];
    for (const f of fs.readdirSync("public/barcodes").filter((f) => /^\d+\.json$/.test(f)).slice(0, 40))
      rows.push(...JSON.parse(fs.readFileSync(`public/barcodes/${f}`, "utf8")).items);
    for (const r of rows) {
      expect(ok(r[0]), r[0]).toBe(true);
      expect(r[1].length).toBeGreaterThan(1);
    }
  });
});
