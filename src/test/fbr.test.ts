import { afterEach, describe, expect, it, vi } from "vitest";
import { buildFbrInvoice, fbrDateTime, fbrProblems, sendFbrQueue, fiscalise, DEFAULT_FBR, FBR_URLS } from "@/lib/fbr";
import { db, addTransaction, addCustomer } from "@/lib/db";
import { cleanPct } from "@/data/inventory";
import type { ReceiptData } from "@/screens/bill/Receipt";
import type { FbrConfig } from "@/types";

const cfg: FbrConfig = { ...DEFAULT_FBR, enabled: true, posId: "123456", token: "abcdefgh12345678", pct: "2106.9090" };

function bill(over: Partial<ReceiptData> = {}): ReceiptData {
  return {
    receiptNo: "B-TEST1",
    at: "2026-12-22T09:05:09.000Z",
    lines: [
      { key: "a", productId: "p1", name: "Tea 950g", unit: "pcs", qty: 2, unitPrice: 1250, costPrice: 0 },
      { key: "b", productId: "custom:x", name: "Bag", unit: "pcs", qty: 1, unitPrice: 33.33, costPrice: 0 },
    ],
    totals: { subtotal: 2533.33, discount: 0, tax: 0, total: 2533.33, count: 2 },
    mode: "cash",
    cashGiven: 3000,
    change: 466.67,
    paidNow: 0,
    customerName: "",
    customerPhone: "",
    balanceAfter: 0,
    shopName: "S",
    shopPhone: "",
    shopAddress: "",
    footer: "",
    paymentInfo: "",
    taxRate: 0,
    ...over,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("FBR invoice", () => {
  it("writes the date in shop time and checks setup", () => {
    expect(fbrDateTime("2026-12-22T09:05:09.000Z")).toBe("2026-12-22 14:05:09");
    expect(fbrProblems(cfg)).toEqual([]);
    expect(fbrProblems({ ...cfg, posId: "12a" })).toContain("posId");
    expect(fbrProblems({ ...cfg, token: "" })).toContain("token");
    expect(fbrProblems({ ...cfg, via: "local", token: "" })).toEqual([]);
    expect(cleanPct("21069090")).toBe("2106.9090");
    expect(cleanPct("2106.909")).toBeUndefined();
  });

  it("adds tax on top when the bill has tax; lines add up to the bill", () => {
    const r = bill({ totals: { subtotal: 2533.33, discount: 33.33, tax: 450, total: 2950, count: 2 }, taxRate: 18 });
    const inv = buildFbrInvoice(r, cfg, { products: new Map([["p1", { pct: "0902.3000", sku: "896000" }]]) });
    expect(inv.POSID).toBe(123456);
    expect(inv.USIN).toBe("B-TEST1");
    expect(inv.InvoiceType).toBe(1);
    expect(inv.PaymentMode).toBe(1);
    expect(inv.Items[0]).toMatchObject({ ItemCode: "896000", PCTCode: "0902.3000", TaxRate: 18, Quantity: 2 });
    expect(inv.Items[1].PCTCode).toBe("2106.9090");
    const sum = (k: "SaleValue" | "TaxCharged" | "TotalAmount" | "Discount") => Math.round(inv.Items.reduce((n, i) => n + i[k], 0) * 100) / 100;
    expect(sum("Discount")).toBe(33.33);
    expect(sum("SaleValue")).toBe(2500);
    expect(sum("TotalAmount")).toBe(2950);
    expect(inv.TotalBillAmount).toBe(2950);
    expect(inv.TotalTaxCharged).toBe(450);
    expect(inv.TotalSaleValue + inv.TotalTaxCharged).toBe(2950);
  });

  it("splits tax out of prices that include it", () => {
    const inv = buildFbrInvoice(bill({ lines: [{ key: "a", productId: "p1", name: "X", unit: "pcs", qty: 1, unitPrice: 118, costPrice: 0 }], totals: { subtotal: 118, discount: 0, tax: 0, total: 118, count: 1 } }), { ...cfg, inclusiveRate: 18 });
    expect(inv.Items[0]).toMatchObject({ SaleValue: 100, TaxCharged: 18, TotalAmount: 118, TaxRate: 18 });
  });

  it("a return is a credit note pointing at the first bill", () => {
    const inv = buildFbrInvoice(bill({ returning: true, returnOf: "B-OLD", mode: "online", method: "wallet" }), cfg);
    expect(inv.InvoiceType).toBe(3);
    expect(inv.RefUSIN).toBe("B-OLD");
    expect(inv.Items.every((i) => i.InvoiceType === 3 && i.RefUSIN === "B-OLD")).toBe(true);
    expect(inv.PaymentMode).toBe(2);
  });

  it("gets FBR's number, stamps the bill, and never sends it twice", async () => {
    const c = await addCustomer({ name: "Ali", phone: "03001234567", address: "", notes: "", isActive: true, creditLimit: 0, cnic: "35202-1234567-1", email: "" });
    await addTransaction({ type: "sale", customerId: c.id, amount: 2533.33, receiptNo: "B-TEST1", items: [], description: "" } as never);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ InvoiceNumber: "123456FBR0001", Code: "100", Response: "ok" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const no = await fiscalise(bill({ customerId: c.id, customerName: "Ali" }), cfg);
    expect(no).toBe("123456FBR0001");
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe(FBR_URLS.sandbox);
    expect((call[1].headers as Record<string, string>).Authorization).toBe("Bearer abcdefgh12345678");
    expect(JSON.parse(String(call[1].body)).BuyerCNIC).toBe("3520212345671");
    expect((await db.transactions.where("receiptNo").equals("B-TEST1").first())?.fbrNo).toBe("123456FBR0001");
    expect(await sendFbrQueue(cfg)).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps a bill waiting when offline and sends it later; a refused bill is marked with FBR's words", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    vi.stubGlobal("navigator", { onLine: false });
    expect(await fiscalise(bill(), cfg)).toBeNull();
    expect((await db.fbrQueue.get("B-TEST1"))?.status).toBe("pending");

    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
      const usin = JSON.parse(String(init.body)).USIN;
      return usin === "B-BAD"
        ? new Response(JSON.stringify({ Code: "401", Response: "Invalid PCT code" }), { status: 200 })
        : new Response(JSON.stringify({ InvoiceNumber: "N-" + usin, Code: 100 }), { status: 200 });
    }));
    expect(await fiscalise(bill({ receiptNo: "B-BAD" }), cfg)).toBeNull();
    expect(await db.fbrQueue.get("B-BAD")).toMatchObject({ status: "failed", error: "Invalid PCT code" });
    expect(await sendFbrQueue(cfg)).toBe(1);
    expect(await db.fbrQueue.get("B-TEST1")).toMatchObject({ status: "done", fbrNo: "N-B-TEST1" });
    expect((await db.fbrQueue.get("B-BAD"))?.status).toBe("failed");
  });
});
