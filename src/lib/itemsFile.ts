/**
 * Items as a spreadsheet (CSV), a price list to send on WhatsApp, and price
 * changes for many items at once. Pure functions: no database, easy to test.
 */
import type { Product } from "@/types";
import { roundMoney } from "./utils";

// ── CSV ──────────────────────────────────────────────────────────────────────

const COLUMNS = ["name", "barcode", "category", "price", "cost", "unit", "stock", "low_alert"] as const;

export function cell(v: string | number): string {
  let s = String(v ?? "");
  // A cell starting with = + - @ would run as a formula in Excel: make it text.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Every item as CSV. Barcodes are written as text so Excel keeps all digits. */
export function productsToCsv(products: Product[]): string {
  const rows = products.map((p) =>
    [
      p.name,
      // ="…" keeps long barcodes from turning into 8.96E+12 in Excel.
      p.sku ? `="${p.sku}"` : "",
      p.category || "",
      p.price || 0,
      p.costPrice || 0,
      p.unit || "pcs",
      Math.round((p.stock || 0) * 1000) / 1000,
      p.minStock || 0,
    ]
      .map((v, i) => (i === 1 ? (v ? `"${String(v).replace(/"/g, '""')}"` : "") : cell(v)))
      .join(","),
  );
  // BOM so Excel reads Urdu names correctly.
  return "\uFEFF" + [COLUMNS.join(","), ...rows].join("\r\n") + "\r\n";
}

/** Split CSV text into rows of cells (quotes, commas and new lines inside quotes). */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, "");
  const sep = guessSeparator(t);
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"') {
        if (t[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      row.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = "";
    } else cur += ch;
  }
  if (cur !== "" || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

function guessSeparator(t: string): string {
  const first = t.split(/\r?\n/, 1)[0] ?? "";
  const count = (c: string) => first.split(c).length - 1;
  return count(";") > count(",") ? ";" : count("\t") > count(",") ? "\t" : ",";
}

const HEADER_ALIASES: Record<(typeof COLUMNS)[number], RegExp> = {
  name: /^(name|item|item name|product|product name|description|نام|آئٹم|چیز)$/i,
  barcode: /^(barcode|bar code|sku|code|ean|upc|gtin|بارکوڈ|کوڈ)$/i,
  category: /^(category|group|type|department|قسم|کیٹیگری)$/i,
  price: /^(price|sale price|selling price|rate|retail|mrp|sale|قیمت|ریٹ|فروخت)$/i,
  cost: /^(cost|cost price|purchase price|buy price|purchase|trade price|tp|خرید|لاگت)$/i,
  unit: /^(unit|uom|اکائی|یونٹ)$/i,
  stock: /^(stock|qty|quantity|on hand|اسٹاک|تعداد)$/i,
  low_alert: /^(low_alert|low alert|min|min stock|minimum|reorder|reorder level|کم اسٹاک)$/i,
};

export interface CsvItem {
  name: string;
  sku: string;
  category: string;
  price: number;
  costPrice: number;
  unit: string;
  stock: number;
  minStock: number;
}

const num = (s: string | undefined) => {
  const n = Number(String(s ?? "").replace(/[^\d.\-]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Clean a barcode cell: Excel's ="…", a leading ', spaces and "8.96E+12" forms. */
export function cleanBarcode(raw: string | undefined): string {
  let s = String(raw ?? "").trim().replace(/^="?|"$/g, "").replace(/^'/, "").trim();
  if (/^\d+(\.\d+)?e\+\d+$/i.test(s)) return ""; // already lost its digits in Excel
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, "");
  return s.replace(/\s+/g, "").slice(0, 60);
}

/** Rows → items. Needs a header row with at least a name column. */
export function csvToItems(rows: string[][]): CsvItem[] | null {
  if (rows.length < 2) return null;
  const head = rows[0].map((h) => h.trim().replace(/^"|"$/g, ""));
  const col = {} as Record<(typeof COLUMNS)[number], number>;
  for (const k of COLUMNS) col[k] = head.findIndex((h) => HEADER_ALIASES[k].test(h));
  if (col.name < 0) return null;
  const get = (r: string[], k: (typeof COLUMNS)[number]) => (col[k] >= 0 ? (r[col[k]] ?? "").trim() : "");
  return rows.slice(1).map((r) => ({
    name: get(r, "name").replace(/^'/, "").slice(0, 120),
    sku: cleanBarcode(get(r, "barcode")),
    category: get(r, "category").slice(0, 60),
    price: roundMoney(num(get(r, "price"))),
    costPrice: roundMoney(num(get(r, "cost"))),
    unit: get(r, "unit").slice(0, 20) || "pcs",
    stock: Math.round(num(get(r, "stock")) * 1000) / 1000,
    minStock: num(get(r, "low_alert")),
  }));
}

export interface ImportPlan {
  add: CsvItem[];
  /** Items already in the shop (same barcode, or same name when there is no barcode). */
  update: { id: string; name: string; price: number; costPrice: number; oldPrice: number; oldCost: number }[];
  skipped: number;
}

/** Decide what a file would add and change, before anything is saved. */
export function planImport(items: CsvItem[], existing: Product[]): ImportPlan {
  const bySku = new Map(existing.filter((p) => p.sku).map((p) => [p.sku, p]));
  const byName = new Map(existing.map((p) => [p.name.trim().toLocaleLowerCase(), p]));
  const plan: ImportPlan = { add: [], update: [], skipped: 0 };
  const seenSku = new Set<string>();
  const seenName = new Set<string>();
  for (const it of items) {
    const key = it.name.trim().toLocaleLowerCase();
    if (!key || (it.sku && seenSku.has(it.sku)) || (!it.sku && seenName.has(key))) {
      plan.skipped++;
      continue;
    }
    if (it.sku) seenSku.add(it.sku);
    seenName.add(key);
    const match = (it.sku && bySku.get(it.sku)) || (!it.sku ? byName.get(key) : undefined);
    if (match) {
      plan.update.push({
        id: match.id,
        name: match.name,
        price: it.price || match.price,
        costPrice: it.costPrice || match.costPrice,
        oldPrice: match.price,
        oldCost: match.costPrice,
      });
    } else if (it.sku && byName.get(key) && !byName.get(key)!.sku) {
      // Same name, the shop's item has no barcode yet: treat as the same item.
      const m = byName.get(key)!;
      plan.update.push({ id: m.id, name: m.name, price: it.price || m.price, costPrice: it.costPrice || m.costPrice, oldPrice: m.price, oldCost: m.costPrice });
    } else plan.add.push(it);
  }
  return plan;
}

// ── Price list ───────────────────────────────────────────────────────────────

/** A WhatsApp-ready price list, grouped by category. */
export function priceListText(
  products: Product[],
  opts: { shopName: string; date: string; other: string; title: string; money: (n: number) => string; unit: (u: string) => string },
): string {
  const groups = new Map<string, Product[]>();
  for (const p of products) {
    if (!(p.price > 0)) continue;
    const c = p.category?.trim() || opts.other;
    const list = groups.get(c) ?? [];
    list.push(p);
    groups.set(c, list);
  }
  const cats = [...groups.keys()].sort((a, b) => (a === opts.other ? 1 : b === opts.other ? -1 : a.localeCompare(b)));
  const lines = [`*${opts.shopName}* — ${opts.title}`, opts.date];
  for (const c of cats) {
    lines.push("", `*${c}*`);
    for (const p of groups.get(c)!.sort((a, b) => a.name.localeCompare(b.name))) {
      const per = p.unit && p.unit !== "pcs" ? ` / ${opts.unit(p.unit)}` : "";
      lines.push(`${p.name} — ${opts.money(p.price)}${per}`);
    }
  }
  return lines.join("\n");
}

// ── Many prices at once ──────────────────────────────────────────────────────

export interface PriceRule {
  field: "price" | "costPrice";
  direction: "up" | "down";
  mode: "pct" | "rs";
  amount: number;
  /** Round the new price to the nearest 1, 5 or 10 rupees (0 = to paisa). */
  roundTo: 0 | 1 | 5 | 10;
}

export function applyRule(old: number, r: PriceRule): number {
  if (!(old > 0) || !(r.amount > 0)) return old;
  const sign = r.direction === "up" ? 1 : -1;
  let n = r.mode === "pct" ? old * (1 + (sign * r.amount) / 100) : old + sign * r.amount;
  if (r.roundTo) n = Math.round(n / r.roundTo) * r.roundTo;
  n = roundMoney(n);
  return n > 0 ? n : old; // never take a price to zero or below
}

export function planPrices(products: Product[], r: PriceRule): { id: string; name: string; from: number; to: number }[] {
  const out: { id: string; name: string; from: number; to: number }[] = [];
  for (const p of products) {
    const from = p[r.field];
    const to = applyRule(from, r);
    if (to !== from) out.push({ id: p.id, name: p.name, from, to });
  }
  return out;
}
