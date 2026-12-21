import { describe, it, expect, beforeEach } from "vitest";
import { db, addProduct, addProducts, setPrices, getProductsWithStock } from "@/lib/db";
import { applyRule, cleanBarcode, csvToItems, parseCsv, planImport, planPrices, priceListText, productsToCsv } from "@/lib/itemsFile";
import type { Product } from "@/types";

const P = (o: Partial<Product>): Product => ({
  id: o.id ?? crypto.randomUUID(),
  name: "Item",
  category: "",
  sku: "",
  price: 100,
  costPrice: 80,
  stock: 0,
  unit: "pcs",
  minStock: 0,
  isActive: true,
  createdAt: "",
  updatedAt: "",
  ...o,
});

describe("items file (CSV)", () => {
  it("survives a round trip with Urdu, commas, quotes and long barcodes", () => {
    const list = [
      P({ name: 'Tapal "Danedar", 190g', sku: "8961103600707", category: "Tea", price: 520, costPrice: 470, stock: 12 }),
      P({ name: "چینی", sku: "0012345678905", price: 160, unit: "kg" }),
    ];
    const csv = productsToCsv(list);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const back = csvToItems(parseCsv(csv))!;
    expect(back).toHaveLength(2);
    expect(back[0]).toMatchObject({ name: 'Tapal "Danedar", 190g', sku: "8961103600707", category: "Tea", price: 520, costPrice: 470, stock: 12 });
    expect(back[1]).toMatchObject({ name: "چینی", sku: "0012345678905", unit: "kg" });
  });
  it("stops names from running as Excel formulas", () => {
    const csv = productsToCsv([P({ name: "=HYPERLINK(1)" })]);
    expect(csv).toContain("'=HYPERLINK(1)");
  });
  it("reads files made by other apps", () => {
    const rows = parseCsv("Item Name;Rate;Barcode;Qty\nSurf Excel 1kg;650;8961014000123;5\n;;;\nLux;120;;\n");
    const items = csvToItems(rows)!;
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ name: "Surf Excel 1kg", price: 650, sku: "8961014000123", stock: 5 });
    expect(csvToItems(parseCsv("foo,bar\n1,2"))).toBeNull();
  });
  it("cleans barcodes that went through Excel", () => {
    expect(cleanBarcode('="8961103600707"')).toBe("8961103600707");
    expect(cleanBarcode("'0012345")).toBe("0012345");
    expect(cleanBarcode("8.96E+12")).toBe("");
    expect(cleanBarcode("8961103600707.0")).toBe("8961103600707");
  });
  it("plans an import without touching the shop", () => {
    const shop = [P({ id: "a", name: "Lux", sku: "111", price: 100 }), P({ id: "b", name: "Sugar", sku: "", price: 150 })];
    const plan = planImport(
      [
        { name: "Lux", sku: "111", category: "", price: 120, costPrice: 0, unit: "pcs", stock: 0, minStock: 0 },
        { name: "sugar", sku: "222", category: "", price: 160, costPrice: 0, unit: "kg", stock: 0, minStock: 0 },
        { name: "Tea", sku: "333", category: "", price: 50, costPrice: 0, unit: "pcs", stock: 0, minStock: 0 },
        { name: "Tea copy", sku: "333", category: "", price: 50, costPrice: 0, unit: "pcs", stock: 0, minStock: 0 },
        { name: "", sku: "", category: "", price: 1, costPrice: 0, unit: "pcs", stock: 0, minStock: 0 },
      ],
      shop,
    );
    expect(plan.add.map((i) => i.name)).toEqual(["Tea"]);
    expect(plan.update.map((u) => [u.id, u.price])).toEqual([
      ["a", 120],
      ["b", 160],
    ]);
    expect(plan.skipped).toBe(2);
  });
});

describe("price changes", () => {
  it("raises, lowers and rounds, never to zero", () => {
    expect(applyRule(100, { field: "price", direction: "up", mode: "pct", amount: 10, roundTo: 0 })).toBe(110);
    expect(applyRule(123, { field: "price", direction: "up", mode: "pct", amount: 10, roundTo: 5 })).toBe(135);
    expect(applyRule(50, { field: "price", direction: "down", mode: "rs", amount: 60, roundTo: 0 })).toBe(50);
    expect(applyRule(0, { field: "price", direction: "up", mode: "rs", amount: 10, roundTo: 0 })).toBe(0);
    const plan = planPrices([P({ id: "a", price: 100 }), P({ id: "b", price: 0 })], { field: "price", direction: "up", mode: "rs", amount: 5, roundTo: 0 });
    expect(plan).toEqual([{ id: "a", name: "Item", from: 100, to: 105 }]);
  });
});

describe("price list", () => {
  it("groups by category, leaves out items with no price", () => {
    const text = priceListText([P({ name: "B", category: "Tea", price: 10 }), P({ name: "A", category: "", price: 5, unit: "kg" }), P({ name: "Free", price: 0 })], {
      shopName: "Ali Store",
      title: "Price list",
      date: "1 Jan",
      other: "Other",
      money: (n) => `Rs ${n}`,
      unit: (u) => u,
    });
    expect(text).toBe("*Ali Store* — Price list\n1 Jan\n\n*Tea*\nB — Rs 10\n\n*Other*\nA — Rs 5 / kg");
  });
});

describe("adding and pricing many items", () => {
  beforeEach(async () => {
    await Promise.all([db.products.clear(), db.syncQueue.clear()]);
  });
  const base = { category: "", price: 10, costPrice: 0, unit: "pcs", stock: 0, minStock: 0, isActive: true };

  it("adds all or nothing", async () => {
    await addProduct({ ...base, name: "Old", sku: "111" });
    await expect(addProducts([{ ...base, name: "New", sku: "222" }, { ...base, name: "Clash", sku: "111" }])).rejects.toThrow();
    expect(await db.products.count()).toBe(1);
    await expect(addProducts([{ ...base, name: "A", sku: "9" }, { ...base, name: "B", sku: "9" }])).rejects.toThrow();
    const made = await addProducts([{ ...base, name: "A", sku: "222", stock: 4, imageUrl: "https://images.openfoodfacts.org/x.jpg" }, { ...base, name: "B", sku: "" }]);
    expect(made).toHaveLength(2);
    const all = await getProductsWithStock();
    expect(all.find((p) => p.name === "A")?.stock).toBe(4);
    expect(all.find((p) => p.name === "A")?.imageUrl).toBe("https://images.openfoodfacts.org/x.jpg");
  });
  it("refuses photo links from other sites", async () => {
    const [p] = await addProducts([{ ...base, name: "X", sku: "", imageUrl: "https://evil.example/x.jpg" }]);
    expect(p.imageUrl).toBeUndefined();
  });
  it("changes many prices in one step", async () => {
    const a = await addProduct({ ...base, name: "A", sku: "" });
    const b = await addProduct({ ...base, name: "B", sku: "", price: 20 });
    expect(await setPrices([{ id: a.id, price: 12 }, { id: b.id, price: 20 }])).toBe(1);
    expect((await db.products.get(a.id))?.price).toBe(12);
    await expect(setPrices([{ id: a.id, price: 15 }, { id: b.id, price: -1 }])).rejects.toThrow();
    expect((await db.products.get(a.id))?.price).toBe(12);
  });
});
