import { addDaysLocal } from "@/lib/utils";
import { describe, expect, it } from "vitest";
import {
  db,
  addBatch,
  addProduct,
  addSerials,
  addTransaction,
  baseQty,
  batchesLeft,
  expiringSoon,
  findSerial,
  getProductStock,
  orderMessage,
  reorderList,
  sellingBatch,
  serialStates,
  writeOffBatch,
  ValidationError,
} from "@/lib/db";
import { lineFromPack, lineFromProduct, priceFor, repriceCart, toTxnItems } from "@/screens/bill/cart";
import type { Batch, Product, Transaction } from "@/types";

const item = (extra: Partial<Product> = {}) =>
  addProduct({
    name: "Pepsi 250ml",
    sku: "",
    category: "",
    price: 60,
    costPrice: 50,
    stock: 48,
    minStock: 0,
    unit: "pcs",
    description: "",
    isActive: true,
    ...extra,
  } as Parameters<typeof addProduct>[0]);

describe("wholesale and packs", () => {
  it("a carton line counts 12 pieces of stock while its price stays per carton", async () => {
    const p = await item({ packs: [{ name: "Carton", qty: 12, price: 660 }], wholesalePrice: 55 });
    const line = lineFromPack(p, p.packs![0], 2);
    expect(line.unitPrice).toBe(660);
    expect(line.costPrice).toBe(600);
    expect(baseQty(line)).toBe(24);
    await addTransaction({ type: "sale", amount: 1320, items: toTxnItems([line, lineFromProduct(p, 3)]) });
    expect(await getProductStock(p.id)).toBe(48 - 24 - 3);
  });

  it("wholesale prices switch on and off, but a hand-set price stays", async () => {
    const p = await item({ wholesalePrice: 55 });
    expect(priceFor(p, true)).toBe(55);
    expect(priceFor(p, false)).toBe(60);
    const a = lineFromProduct(p, 1, false);
    const b = { ...lineFromProduct(p, 1, false), key: "x", unitPrice: 58, manualPrice: true };
    const out = repriceCart([a, b], [p], true);
    expect(out[0].unitPrice).toBe(55);
    expect(out[1].unitPrice).toBe(58);
  });

  it("bad packs are cleaned; a carton barcode may not belong to another item", async () => {
    const p = await item({
      packs: [
        { name: "Carton", qty: 12, price: 660, sku: "111" },
        { name: "", qty: 6, price: 0 },
        { name: "carton", qty: 24, price: 0 },
      ],
    });
    expect(p.packs).toEqual([{ name: "Carton", qty: 12, price: 660, sku: "111" }]);
    await expect(item({ name: "Other", sku: "111" })).rejects.toThrow(ValidationError);
  });
});

describe("batches and expiry", () => {
  const B = (id: string, expiry: string, qty: number, extra: Partial<Batch> = {}): Batch => ({
    id, productId: "p", batchNo: id, expiry, qty, createdAt: "2026-01-01T00:00:00Z", ...extra,
  });
  it("the oldest expiry is sold first; what is left sits in the newest batches", () => {
    const r = batchesLeft(15, [B("a", "2027-01-01", 10), B("b", "2026-06-01", 10), B("c", "2027-06-01", 10)]);
    expect(r.list.map((x) => [x.id, x.left])).toEqual([["b", 0], ["a", 5], ["c", 10]]);
    expect(sellingBatch(15, [B("a", "2027-01-01", 10), B("b", "2026-06-01", 10), B("c", "2027-06-01", 10)])!.id).toBe("a");
    expect(batchesLeft(25, [B("a", "2027-01-01", 10)]).unknown).toBe(15);
  });

  it("a delivery adds stock; removing an expired batch takes its pieces out", async () => {
    const p = await item({ stock: 0, track: "expiry" });
    await addBatch(p.id, { batchNo: "X1", expiry: "2026-12-01", qty: 10 });
    await addBatch(p.id, { batchNo: "X2", expiry: "2027-12-01", qty: 20 });
    expect(await getProductStock(p.id)).toBe(30);
    const batches = await db.batches.toArray();
    const live = { ...p, stock: 30 };
    const soon = expiringSoon([live], batches, "2026-12-22", 90);
    expect(soon.map((r) => r.batch.batchNo)).toEqual(["X1"]);
    expect(soon[0].days).toBeLessThan(0);
    await writeOffBatch(soon[0].batch.id, soon[0].batch.left);
    expect(await getProductStock(p.id)).toBe(20);
    expect(expiringSoon([{ ...p, stock: 20 }], await db.batches.toArray(), "2026-12-22", 90)).toEqual([]);
  });

  it("refuses a missing expiry", async () => {
    const p = await item({ track: "expiry" });
    await expect(addBatch(p.id, { batchNo: "", expiry: "", qty: 5 })).rejects.toThrow(ValidationError);
  });
});

describe("IMEI", () => {
  it("adds stock per code, refuses a code twice, and knows what is sold", async () => {
    const p = await item({ stock: 0, track: "serial", name: "Phone" });
    expect(await addSerials(p.id, ["3569 3803 5643 809", "356938035643810", "356938035643810"], "")).toBe(2);
    expect(await getProductStock(p.id)).toBe(2);
    await expect(addSerials(p.id, ["356938035643809"])).rejects.toThrow(ValidationError);

    const line = { ...lineFromProduct(p, 1), serials: ["356938035643809"] };
    await addTransaction({ type: "sale", amount: 60, items: toTxnItems([line]) });
    expect(await getProductStock(p.id)).toBe(1);
    const found = await findSerial("356938035643809");
    expect(found?.state?.sold).toBe(true);
    // The same phone cannot be sold twice.
    await expect(addTransaction({ type: "sale", amount: 60, items: toTxnItems([line]) })).rejects.toThrow(ValidationError);
    // A return brings it back.
    await addTransaction({ type: "return", amount: 60, items: toTxnItems([line]) });
    const states = serialStates(await db.transactions.toArray());
    expect(states.get("356938035643809")?.sold).toBe(false);
  });
});

describe("reorder list", () => {
  const P = (id: string, stock: number, minStock: number, extra: Partial<Product> = {}): Product =>
    ({ id, name: id, sku: "", category: "", price: 10, costPrice: 8, stock, minStock, unit: "pcs", description: "", isActive: true, createdAt: "", updatedAt: "", ...extra }) as Product;
  const sale = (pid: string, qty: number, day: string, perPack?: number): Transaction =>
    ({ id: crypto.randomUUID(), type: "sale", amount: 1, date: new Date(`${day}T12:00:00`).toISOString(), items: [{ productId: pid, name: pid, qty, unitPrice: 1, costPrice: 0, perPack }] }) as Transaction;

  const days = (n: number, from = "2026-12-22") => Array.from({ length: n }, (_, i) => addDaysLocal(from, -i));
  const purchase = (pid: string, qty: number, day: string, supplierId = "s1"): Transaction =>
    ({ id: crypto.randomUUID(), type: "purchase", supplierId, amount: 1, date: new Date(`${day}T12:00:00`).toISOString(), items: [{ productId: pid, name: pid, qty, unitPrice: 1, costPrice: 1 }] }) as Transaction;

  it("lists low and fast-selling items, rounds to cartons, and finds the supplier", () => {
    // Sells 3 a day, every day for 8 weeks; 10 left.
    const txns = [...days(56).map((d) => sale("fast", 3, d)), purchase("fast", 200, "2026-10-01")];
    const list = reorderList(
      [P("fast", 10, 0, { packs: [{ name: "Carton", qty: 12, price: 0 }] }), P("low", 2, 5), P("fine", 100, 5), P("untracked", 0, 0)],
      txns,
      "2026-12-22",
    );
    expect(list.map((l) => l.product.id)).toEqual(["low", "fast"]);
    const fast = list.find((l) => l.product.id === "fast")!;
    expect(fast.perDay).toBe(3);
    expect(fast.supplierId).toBe("s1");
    expect(fast.leadDays).toBe(3); // nothing learnt yet: the default
    expect(fast.safety).toBe(0); // perfectly even sales need no extra
    // Up to 3/day × (3 days to arrive + 14 to cover) = 51 → 41 more → 4 cartons.
    expect(fast.packs).toEqual({ name: "Carton", n: 4, per: 12 });
    expect(fast.qty).toBe(48);
  });

  it("leaves out days the shelf was empty (a plain average would say it stopped selling)", () => {
    // Sold 4 a day until 30 days ago, then ran out: nothing sold since.
    const txns = days(26, "2026-11-22").map((d) => sale("rice", 4, d));
    const [line] = reorderList([P("rice", 0, 0, { openingStock: 104 })], txns, "2026-12-22");
    expect(line.why).toBe("out");
    expect(line.perDay).toBe(4);
    expect(line.qty).toBe(68); // 4 × (3 + 14)
  });

  it("uses Croston/SBA for an item that sells now and then", () => {
    // One sold every 10 days.
    const txns = ["2026-10-28", "2026-11-07", "2026-11-17", "2026-11-27", "2026-12-07", "2026-12-17"].map((d) => sale("oil", 1, d));
    const [line] = reorderList([P("oil", 0, 1, { openingStock: 6 })], txns, "2026-12-22");
    expect(line.slow).toBe(true);
    expect(line.perDay).toBeGreaterThan(0.08);
    expect(line.perDay).toBeLessThan(0.11);
  });

  it("keeps extra for uneven sales", () => {
    const txns = days(56).map((d, i) => sale("milk", i % 2 ? 1 : 9, d));
    const [line] = reorderList([P("milk", 12, 0)], txns, "2026-12-22");
    expect(line.safety).toBeGreaterThan(8); // 1.65 × σ(≈4) × √3
    expect(line.why).toBe("running");
  });

  it("learns how many days the supplier takes", () => {
    const txns = [...days(56).map((d) => sale("ghee", 1, d)), purchase("ghee", 30, "2026-12-08", "s9")];
    const [line] = reorderList([P("ghee", 5, 0, { supplierId: "s9", orderedAt: new Date("2026-12-01T10:00:00").toISOString() })], txns, "2026-12-22");
    expect(line.leadDays).toBe(7);
    expect(line.leadLearnt).toBe(true);
  });

  it("writes the WhatsApp order", () => {
    const text = orderMessage("en", "Ali Store", [{ name: "Pepsi", qty: 24, unit: "pcs", pack: { name: "Carton", n: 2, per: 12 } }, { name: "Rice", qty: 10, unit: "kg" }]);
    expect(text).toContain("Ali Store");
    expect(text).toContain("1. Pepsi — 2 Carton (24 pcs)");
    expect(text).toContain("2. Rice — 10 kg");
  });
});

describe("customer balance page", () => {
  it("holds only the customer's balance and recent entries, newest last", async () => {
    const { buildSharedPage, newShareToken, pageSignature, TOKEN_RE } = await import("@/lib/db");
    const T = (type: Transaction["type"], amount: number, day: string, extra: Partial<Transaction> = {}) =>
      ({ id: crypto.randomUUID(), type, amount, customerId: "c", description: "", date: `${day}T07:00:00.000Z`, createdAt: `${day}T07:00:00.000Z`, updatedAt: "", ...extra }) as Transaction;
    const txns = [
      T("credit", 2000, "2026-10-01", { opening: true }),
      T("credit", 500, "2026-12-01", { receiptNo: "B-7", items: [{ productId: "x", name: "Sugar", qty: 1, unitPrice: 500, costPrice: 0 }] }),
      T("payment", 1200, "2026-12-10"),
      T("return", 100, "2026-12-11", { toKhata: true }),
      T("sale", 999, "2026-12-12"), // a cash sale is not on the khata
    ];
    const p = buildSharedPage({ name: "Ali" }, txns, { shopName: "Madina", phone: "0300", paymentInfo: "JazzCash 0300" }, "ur");
    expect(p.balance).toBe(1200);
    expect(p.entries.map((e) => e.t)).toEqual(["o", "u", "p", "r"]);
    expect(p.entries[1].n).toBe("B-7 · Sugar");
    expect(JSON.stringify(p)).not.toContain("999");
    const many = Array.from({ length: 50 }, (_, i) => T("credit", 1, `2026-11-${String((i % 28) + 1).padStart(2, "0")}`));
    expect(buildSharedPage({ name: "A" }, many, undefined, "en").entries).toHaveLength(30);
    expect(pageSignature(p)).toBe(pageSignature(buildSharedPage({ name: "Ali" }, txns, { shopName: "Madina", phone: "0300", paymentInfo: "JazzCash 0300" }, "ur")));
    const tok = newShareToken();
    expect(TOKEN_RE.test(tok)).toBe(true);
    expect(tok).not.toBe(newShareToken());
  });
});
