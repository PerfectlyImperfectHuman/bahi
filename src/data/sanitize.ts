/**
 * sanitize.ts — one strict shape per table for records that come from
 * OUTSIDE this device's own code: backup files and cloud documents.
 *
 * A damaged or crafted record must never reach the database as-is: a missing
 * qty makes stock NaN forever, an object where a name should be crashes every
 * screen that renders it, and dozens of junk keys make the record fail the
 * cloud rules (stuck sync). So:
 *   - known fields are type-checked and coerced, strings are length-capped;
 *   - a record missing a required field is rejected (returns null);
 *   - unknown fields from newer app versions are kept only if they are simple
 *     values (forward compatibility), with a cap on how many.
 */
import type { SyncableTable, AnyRecord } from "./schema";
import { roundMoney, MAX_AMOUNT } from "@/lib/utils";
import type { Settings } from "@/types";

type Rec = Record<string, unknown>;
type Field = (v: unknown, rec: Rec) => unknown; // returns undefined to drop; throws Reject for required
class Reject extends Error {}

const MAX_EXTRA_KEYS = 15;
const KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/;

// ── field helpers ────────────────────────────────────────────────────────────

const str =
  (max: number, required = false, fallback = ""): Field =>
  (v) => {
    if (typeof v === "string" || typeof v === "number") {
      const s = String(v).slice(0, max);
      if (required && !s.trim()) throw new Reject();
      return s;
    }
    if (required) throw new Reject();
    return fallback;
  };

const optStr =
  (max: number): Field =>
  (v) =>
    typeof v === "string" && v ? v.slice(0, max) : undefined;

const finite = (v: unknown) => (typeof v === "number" || typeof v === "string") && v !== "" && Number.isFinite(Number(v));

const money =
  (opts: { required?: boolean; min?: number; positive?: boolean; fallback?: number } = {}): Field =>
  (v) => {
    if (!finite(v)) {
      if (opts.required) throw new Reject();
      return opts.fallback ?? 0;
    }
    const n = roundMoney(Number(v));
    if (opts.positive && n <= 0) throw new Reject();
    if (opts.min !== undefined && n < opts.min) {
      if (opts.required) throw new Reject();
      return opts.fallback ?? opts.min;
    }
    return n;
  };

const optMoney: Field = (v) => (finite(v) && Number(v) >= 0 ? roundMoney(Number(v)) : undefined);

const qtyNum =
  (opts: { required?: boolean; nonZero?: boolean } = {}): Field =>
  (v) => {
    if (!finite(v)) {
      if (opts.required) throw new Reject();
      return undefined;
    }
    const n = Math.round(Number(v) * 1000) / 1000;
    if (opts.nonZero && n === 0) throw new Reject();
    return n;
  };

const int =
  (min: number, required = false, fallback = min): Field =>
  (v) => {
    if (!finite(v) || Number(v) < min) {
      if (required) throw new Reject();
      return fallback;
    }
    return Math.floor(Number(v));
  };

const bool =
  (fallback: boolean): Field =>
  (v) =>
    typeof v === "boolean" ? v : fallback;

const isDateLike = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 40 && !Number.isNaN(new Date(v).getTime());

const date =
  (required = false): Field =>
  (v, rec) => {
    if (isDateLike(v)) return v;
    if (required) throw new Reject();
    return isDateLike(rec.createdAt) ? rec.createdAt : new Date().toISOString();
  };

const optDate: Field = (v) => (isDateLike(v) ? v : undefined);

const oneOf =
  <T extends string>(values: readonly T[], required = false, fallback?: T): Field =>
  (v) => {
    if (typeof v === "string" && (values as readonly string[]).includes(v)) return v;
    if (required) throw new Reject();
    return fallback;
  };

const items: Field = (v) => {
  if (!Array.isArray(v)) return undefined;
  const out = v
    .slice(0, 500)
    .filter(
      (i): i is Rec =>
        !!i && typeof i === "object" && typeof (i as Rec).productId === "string" && finite((i as Rec).qty) && Number((i as Rec).qty) > 0,
    )
    .map((i) => {
      const line: Rec = {
        productId: String(i.productId).slice(0, 80),
        name: typeof i.name === "string" ? i.name.slice(0, 120) : "",
        qty: Math.round(Number(i.qty) * 1000) / 1000,
        unitPrice: finite(i.unitPrice) && Number(i.unitPrice) >= 0 ? roundMoney(Number(i.unitPrice)) : 0,
        costPrice: finite(i.costPrice) && Number(i.costPrice) >= 0 ? roundMoney(Number(i.costPrice)) : 0,
      };
      if (typeof i.unit === "string" && i.unit) line.unit = i.unit.slice(0, 20);
      if (typeof i.pack === "string" && i.pack && finite(i.perPack) && Number(i.perPack) > 0) {
        line.pack = i.pack.slice(0, 30);
        line.perPack = Math.round(Number(i.perPack) * 1000) / 1000;
      }
      if (Array.isArray(i.serials)) {
        const codes = i.serials.filter((c): c is string => typeof c === "string" && !!c.trim()).slice(0, 100).map((c) => c.trim().slice(0, 40));
        if (codes.length) line.serials = codes;
      }
      if (typeof i.batch === "string" && i.batch) line.batch = i.batch.slice(0, 40);
      if (typeof i.exp === "string" && /^\d{4}-\d{2}-\d{2}$/.test(i.exp)) line.exp = i.exp;
      return line;
    });
  return out.length ? out : undefined;
};

// ── committees ───────────────────────────────────────────────────────────────

export const COMMITTEE_MAX_MEMBERS = 60;
const MEMBER_ID = /^[A-Za-z0-9_-]{1,40}$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Members in turn order: unique ids, a name each; null when fewer than 2 are usable. */
function committeeMembers(v: unknown): Rec[] | null {
  if (!Array.isArray(v)) return null;
  const seen = new Set<string>();
  const out: Rec[] = [];
  for (const m of v.slice(0, COMMITTEE_MAX_MEMBERS)) {
    if (!m || typeof m !== "object" || Array.isArray(m)) continue;
    const r = m as Rec;
    if (typeof r.id !== "string" || !MEMBER_ID.test(r.id) || seen.has(r.id)) continue;
    if (typeof r.name !== "string" || !r.name.trim()) continue;
    seen.add(r.id);
    const one: Rec = { id: r.id, name: r.name.slice(0, 80) };
    if (typeof r.phone === "string" && r.phone.trim()) one.phone = r.phone.slice(0, 30);
    out.push(one);
  }
  return out.length >= 2 ? out : null;
}

/** A month index key ("0" … "N-1") for a committee of N members, or null. */
function monthKey(k: string, n: number): string | null {
  if (!/^\d{1,2}$/.test(k)) return null;
  const i = Number(k);
  return i < n ? String(i) : null;
}

const plainObj = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);

// ── table shapes ─────────────────────────────────────────────────────────────

const common = {
  id: str(80, true),
  createdAt: date(),
  updatedAt: optDate,
};

const SHAPES: Record<SyncableTable, Record<string, Field>> = {
  customers: {
    ...common,
    name: str(120, true),
    phone: str(40),
    address: str(300),
    notes: str(1000),
    isActive: bool(true),
    creditLimit: money({ min: 0 }),
    cnic: str(30),
    email: str(120),
    promiseDate: (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined),
    remindedAt: optDate,
    priceList: oneOf(["wholesale"] as const),
    shareToken: (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(v) ? v : undefined),
  },
  suppliers: {
    ...common,
    name: str(120, true),
    phone: str(40),
    address: str(300),
    notes: str(1000),
    isActive: bool(true),
    openingBalance: money(),
    promiseDate: (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined),
  },
  products: {
    ...common,
    name: str(120, true),
    category: str(60),
    sku: str(60),
    price: money({ min: 0 }),
    costPrice: money({ min: 0 }),
    stock: (v) => (finite(v) ? Math.round(Number(v) * 1000) / 1000 : 0),
    openingStock: qtyNum(),
    unit: str(20, false, "pcs"),
    minStock: (v) => (finite(v) && Number(v) >= 0 ? Number(v) : 0),
    isActive: bool(true),
    imageUrl: (v) => (typeof v === "string" && v.length <= 300 && /^https:\/\/images\.open(food|beauty|petfood|products)facts\.org\//.test(v) ? v : undefined),
    wholesalePrice: (v) => (finite(v) && Number(v) > 0 ? roundMoney(Number(v)) : undefined),
    pct: (v) => (typeof v === "string" && /^\d{4}\.\d{4}$/.test(v) ? v : undefined),
    packs: (v) => {
      if (!Array.isArray(v)) return undefined;
      const out = v
        .filter((x): x is Rec => !!x && typeof x === "object" && typeof (x as Rec).name === "string" && finite((x as Rec).qty) && Number((x as Rec).qty) > 0)
        .slice(0, 6)
        .map((x) => {
          const pk: Rec = {
            name: String(x.name).slice(0, 30),
            qty: Math.round(Number(x.qty) * 1000) / 1000,
            price: finite(x.price) && Number(x.price) >= 0 ? roundMoney(Number(x.price)) : 0,
          };
          if (typeof x.sku === "string" && x.sku) pk.sku = x.sku.slice(0, 60);
          return pk;
        });
      return out.length ? out : undefined;
    },
    track: oneOf(["expiry", "serial"] as const),
    supplierId: optStr(80),
    orderedAt: optDate,
  },
  transactions: {
    ...common,
    type: oneOf(["credit", "payment", "sale", "purchase", "supplier_payment", "return"] as const, true),
    amount: money({ required: true, min: 0 }),
    date: date(true),
    customerId: str(80),
    supplierId: optStr(80),
    partyType: oneOf(["customer", "supplier"] as const),
    description: str(500),
    items,
    discount: optMoney,
    tax: optMoney,
    receiptNo: optStr(40),
    method: oneOf(["cash", "cheque", "bank", "wallet"] as const),
    opening: (v) => (v === true ? true : undefined),
    toKhata: (v, rec) => (v === true && rec.type === "return" ? true : undefined),
    by: optStr(80),
    branchId: optStr(40),
    fbrNo: optStr(60),
    returnOf: optStr(40),
    editedAt: optDate,
    productId: optStr(80),
    quantity: qtyNum(),
  },
  expenses: {
    ...common,
    amount: money({ required: true, min: 0 }),
    date: date(),
    category: str(60, false, "Other"),
    note: str(500),
    method: oneOf(["cash", "bank", "wallet"] as const),
    by: optStr(80),
    branchId: optStr(40),
  },
  kists: {
    ...common,
    customerId: str(80, true),
    totalAmount: money({ required: true, positive: true }),
    installmentAmount: money({ min: 0 }),
    totalInstallments: int(1, true),
    paidInstallments: int(0),
    frequency: oneOf(["weekly", "biweekly", "monthly"] as const, true),
    startDate: date(true),
    description: str(300),
    status: oneOf(["active", "completed", "cancelled"] as const, false, "active"),
  },
  kistInstallments: {
    ...common,
    kistPlanId: str(80, true),
    customerId: str(80, true),
    installmentNumber: int(1, true),
    dueDate: date(true),
    amount: money({ required: true, min: 0 }),
    isPaid: bool(false),
    paidDate: optDate,
    transactionId: optStr(80),
  },
  cheques: {
    ...common,
    type: oneOf(["received", "issued"] as const, true),
    partyName: str(120),
    partyId: optStr(80),
    partyType: oneOf(["customer", "supplier", "other"] as const),
    amount: money({ required: true, positive: true }),
    chequeNo: str(40),
    bankName: str(80),
    chequeDate: date(true),
    status: oneOf(["pending", "deposited", "cleared", "bounced", "cancelled"] as const, false, "pending"),
    notes: str(500),
    clearedTransactionId: optStr(80),
    clearedAt: optDate,
    bounces: (v) => (finite(v) && Number(v) > 0 ? Math.floor(Number(v)) : undefined),
    bouncedAt: optDate,
  },
  dayCash: {
    ...common,
    id: (v) => {
      // A day, or a day at another branch ("YYYY-MM-DD__branchId").
      if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}(__[A-Za-z0-9_-]{1,40})?$/.test(v)) return v;
      throw new Reject();
    },
    opening: optMoney,
    counted: optMoney,
    countedExpected: (v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 100) / 100 : undefined),
    countedAt: optDate,
    countNotes: optStr(200),
  },
  cashMoves: {
    ...common,
    date: date(),
    direction: oneOf(["in", "out"] as const, true),
    amount: money({ required: true, positive: true }),
    note: str(300),
    branchId: optStr(40),
  },
  batches: {
    ...common,
    productId: str(80, true),
    batchNo: str(40),
    expiry: (v) => {
      if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
      throw new Reject();
    },
    qty: (v) => {
      if (!finite(v) || Number(v) <= 0) throw new Reject();
      return Math.round(Number(v) * 1000) / 1000;
    },
    writtenOff: (v) => (v === true ? true : undefined),
  },
  staff: {
    ...common,
    name: str(80, true),
    // Anything unknown becomes the most limited role.
    role: (v) => (v === "manager" ? "manager" : "cashier"),
    pinHash: (v) => (typeof v === "string" && /^[0-9a-f]{64}$/.test(v) ? v : undefined),
    pinSalt: (v) => (typeof v === "string" && /^[0-9a-f]{32}$/.test(v) ? v : undefined),
    isActive: bool(true),
  },
  serials: {
    ...common,
    productId: str(80, true),
    code: str(40, true),
    note: str(200),
  },
  stockAdjustments: {
    ...common,
    productId: str(80, true),
    delta: qtyNum({ required: true, nonZero: true }),
    setTo: qtyNum(),
    reason: str(200),
    date: date(),
    branchId: optStr(40),
    transferId: optStr(80),
  },
  branches: {
    ...common,
    name: str(80, true),
    address: optStr(200),
    phone: optStr(30),
    isActive: bool(true),
  },
  committees: {
    ...common,
    name: str(80, true),
    amount: (v) => {
      if (!finite(v)) throw new Reject();
      const n = roundMoney(Number(v));
      if (n <= 0 || n > MAX_AMOUNT) throw new Reject();
      return n;
    },
    startMonth: (v) => {
      if (typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return v;
      throw new Reject();
    },
    members: (v) => {
      const m = committeeMembers(v);
      if (!m) throw new Reject();
      return m;
    },
    paid: (v, rec) => {
      const members = committeeMembers(rec.members) ?? [];
      const ids = new Set(members.map((m) => m.id as string));
      const out: Rec = {};
      if (!plainObj(v)) return out;
      for (const [k, list] of Object.entries(v)) {
        const key = monthKey(k, members.length);
        if (key === null || !Array.isArray(list)) continue;
        const clean = Array.from(new Set(list.filter((x): x is string => typeof x === "string" && ids.has(x))));
        if (clean.length) out[key] = clean;
      }
      return out;
    },
    paidAt: (v, rec) => {
      if (!plainObj(v)) return undefined;
      const members = committeeMembers(rec.members) ?? [];
      const ids = new Set(members.map((m) => m.id as string));
      const out: Rec = {};
      let n = 0;
      for (const [k, d] of Object.entries(v)) {
        if (n >= COMMITTEE_MAX_MEMBERS * COMMITTEE_MAX_MEMBERS) break;
        const [month, member, ...rest] = k.split(":");
        if (rest.length || monthKey(month ?? "", members.length) === null || !ids.has(member ?? "")) continue;
        if (typeof d !== "string" || !YMD.test(d)) continue;
        out[`${Number(month)}:${member}`] = d;
        n++;
      }
      return Object.keys(out).length ? out : undefined;
    },
    given: (v, rec) => {
      const n = (committeeMembers(rec.members) ?? []).length;
      const out: Rec = {};
      if (!plainObj(v)) return out;
      for (const [k, d] of Object.entries(v)) {
        const key = monthKey(k, n);
        if (key !== null && isDateLike(d)) out[key] = d;
      }
      return out;
    },
    notes: optStr(500),
    isActive: bool(true),
  },
};

/** Clean one record for `table`, or null if it is unusable. */
export function sanitizeRecord(table: SyncableTable, raw: unknown): AnyRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Rec;
  const shape = SHAPES[table];
  const out: Rec = {};
  try {
    for (const [key, field] of Object.entries(shape)) {
      const v = field(rec[key], rec);
      if (v !== undefined) out[key] = v;
    }
  } catch (e) {
    if (e instanceof Reject) return null;
    throw e;
  }
  // Forward compatibility: keep a few simple extra fields from newer versions.
  let extra = 0;
  for (const [key, v] of Object.entries(rec)) {
    if (key in shape || extra >= MAX_EXTRA_KEYS || !KEY_RE.test(key) || key.startsWith("_")) continue;
    if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.length <= 500)) {
      out[key] = v;
      extra++;
    }
  }
  if (table === "transactions" && !out.partyType) {
    out.partyType = out.type === "purchase" || out.type === "supplier_payment" ? "supplier" : "customer";
  }
  return out as AnyRecord;
}

/** Only the shop fields a backup may restore; device/security fields are never imported. */
export function sanitizeImportedSettings(raw: unknown): Partial<Settings> {
  if (!raw || typeof raw !== "object") return {};
  const s = raw as Rec;
  const out: Partial<Settings> = {};
  const text = (k: keyof Settings, max: number) => {
    if (typeof s[k] === "string") (out as Rec)[k] = (s[k] as string).slice(0, max);
  };
  text("shopName", 120);
  text("ownerName", 120);
  text("phone", 40);
  text("address", 300);
  text("currency", 10);
  text("receiptFooter", 300);
  text("paymentInfo", 300);
  text("ntn", 20);
  text("strn", 20);
  // Only a small PNG made by the app's logo tool (never a link or other content).
  if (typeof s.logo === "string" && s.logo.length < 200_000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s.logo)) out.logo = s.logo;
  if (finite(s.taxRate)) out.taxRate = Math.min(100, Math.max(0, Number(s.taxRate)));
  if (s.language === "en" || s.language === "ur") out.language = s.language;
  if (s.printerWidth === "58mm" || s.printerWidth === "80mm") out.printerWidth = s.printerWidth;
  if (typeof s.autoBackup === "boolean") out.autoBackup = s.autoBackup;
  if (s.scaleLabels === "off" || s.scaleLabels === "weight" || s.scaleLabels === "price" || s.scaleLabels === "price2") out.scaleLabels = s.scaleLabels;
  if (["simple", "advanced", "pro", "kiryana"].includes(s.shopType as string)) {
    out.shopType = s.shopType as Settings["shopType"];
    if (typeof s.modeScheme === "number") out.modeScheme = s.modeScheme;
  }
  return out;
}
