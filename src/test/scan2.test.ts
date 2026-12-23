import { describe, expect, it } from "vitest";
import { gtinKeys, innerGtin, parseGs1, pickHit, ReadVoter, gs1CheckDigitOk } from "@/lib/scan";
import { readScaleLabel } from "@/screens/bill/cart";
import { splitSale } from "@/data/batches";
import type { Batch } from "@/types";

describe("one product, many barcode spellings", () => {
  it("UPC-E on a can finds the product saved as UPC-A", () => {
    expect(gtinKeys("01234565")).toContain(gtinKeys("012345000065")[0]);
  });
  it("EAN-8 and padded forms match", () => {
    expect(gtinKeys("96385074")[0]).toBe("00000096385074");
    expect(gtinKeys("4006381333931")[0]).toBe(gtinKeys("04006381333931")[0]);
  });
  it("a carton's GTIN-14 points to the item inside", () => {
    // 1 + 896… body + new check digit
    let item = "";
    for (let d = 0; d <= 9; d++) if (gs1CheckDigitOk("896101400001" + d)) item = "896101400001" + d;
    expect(gs1CheckDigitOk(item)).toBe(true);
    const body = "1" + item.slice(0, 12);
    let carton = "";
    for (let d = 0; d <= 9; d++) if (gs1CheckDigitOk(body + d)) carton = body + d;
    expect(innerGtin(carton)).toBe(item.padStart(14, "0"));
  });
});

describe("medicine 2D codes (GS1)", () => {
  it("reads GTIN, expiry, batch and serial from the raw form", () => {
    expect(parseGs1("]d2010896123456789017261231" + "10AB12\u001d21XYZ")).toEqual({ gtin: "08961234567890", exp: "2026-12-31", batch: "AB12", serial: "XYZ" });
  });
  it("reads the printed (01)(17)(10) form and day 00 = end of month", () => {
    expect(parseGs1("(01)08961234567890(17)270200(10)B9")).toEqual({ gtin: "08961234567890", exp: "2027-02-28", batch: "B9" });
  });
  it("plain text is not GS1", () => {
    expect(parseGs1("hello")).toBeNull();
  });
});

describe("camera reads", () => {
  it("takes the code nearest the middle, not the first found", () => {
    const f = (v: string, x: number) => ({ rawValue: v, format: "ean_13", boundingBox: { x, y: 40, width: 20, height: 20 } });
    expect(pickHit([f("4006381333931", 0), f("96385074", 90)], 200, 100)?.rawValue).toBe("96385074");
  });
  it("needs three matching frames for unknown or short codes, with no other number between", () => {
    const v = new ReadVoter();
    expect(v.accept("4006381333931", "ean_13", true)).toBe(true);
    const u = new ReadVoter();
    expect(u.accept("4006381333931", "ean_13", false)).toBe(false);
    expect(u.accept("4006381333931", "ean_13", false)).toBe(false);
    expect(u.accept("4006381333931", "ean_13", false)).toBe(true);
    const s = new ReadVoter();
    expect(s.accept("96385074", "ean_8", true)).toBe(false);
    const c = new ReadVoter();
    c.accept("4006381333931", "ean_13", false);
    c.accept("5901234123457", "ean_13", false);
    c.accept("4006381333931", "ean_13", false);
    expect(c.accept("4006381333931", "ean_13", false)).toBe(false); // a different number was seen in between
  });
  it("uses a code with no position box", () => {
    expect(pickHit([{ rawValue: "4006381333931", format: "ean_13" }], 200, 100)?.rawValue).toBe("4006381333931");
  });
});

describe("weighing-scale stickers", () => {
  const withCheck = (body: string) => {
    for (let d = 0; d <= 9; d++) if (gs1CheckDigitOk(body + d)) return body + d;
    return "";
  };
  it("refuses a sticker whose check digit is wrong", () => {
    const good = withCheck("200001201375");
    expect(readScaleLabel(good, "weight")).toEqual({ itemCode: "12", value: 1375 });
    const bad = good.slice(0, 12) + String((Number(good[12]) + 1) % 10);
    expect(readScaleLabel(bad, "weight")).toBeNull();
  });
  it("reads prices printed with paisa", () => {
    expect(readScaleLabel(withCheck("200001213750"), "price2")).toEqual({ itemCode: "12", value: 137.5 });
  });
});

describe("medicine batches on a bill", () => {
  const b = (id: string, expiry: string, qty: number) => ({ id, productId: "p", batchNo: id, expiry, qty, createdAt: "2026-01-01" }) as Batch;
  it("takes from two batches when the first runs out, skipping expired", () => {
    const r = splitSale(13, [b("A", "2027-01-31", 3), b("B", "2027-03-31", 10)], 5, "2026-12-22");
    expect(r.parts.map((p) => [p.batch.id, p.qty])).toEqual([["A", 3], ["B", 2]]);
    const x = splitSale(13, [b("A", "2026-11-30", 3), b("B", "2027-03-31", 10)], 2, "2026-12-22");
    expect(x.parts.map((p) => p.batch.id)).toEqual(["B"]);
    expect(x.skippedExpired.map((p) => p.id)).toEqual(["A"]);
  });
});
