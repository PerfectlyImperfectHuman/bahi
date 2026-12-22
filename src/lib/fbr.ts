/**
 * fbr.ts — Pro: FBR "POS integration" for Tier-1 retailers.
 *
 * Each bill is turned into FBR's invoice format and posted to FBR's PostData
 * service (or to FBR's IMS fiscal component on a shop computer). FBR answers
 * with a fiscal invoice number, which goes on the receipt with its QR code.
 *
 * Bills wait in a queue on this phone (fbrQueue) until FBR accepts them, so
 * no bill is lost when the internet is down, and a bill FBR has accepted is
 * never sent twice.
 */
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import type { FbrConfig, Product } from "@/types";
import { db, type FbrQueued } from "@/data/schema";
import { roundMoney } from "@/lib/utils";
import type { ReceiptData } from "@/screens/bill/Receipt";

export const FBR_URLS = {
  live: "https://gw.fbr.gov.pk/imsp/v1/api/Live/PostData",
  sandbox: "https://esp.fbr.gov.pk:8244/FBR/v1/api/Live/PostData",
  local: "http://localhost:8524/api/IMSFiscal/GetInvoiceNumberByModel",
} as const;

export const DEFAULT_FBR: FbrConfig = { enabled: false, env: "sandbox", via: "cloud", posId: "", token: "", pct: "", inclusiveRate: 0 };

export interface FbrItem {
  ItemCode: string;
  ItemName: string;
  Quantity: number;
  PCTCode: string;
  TaxRate: number;
  SaleValue: number;
  TotalAmount: number;
  TaxCharged: number;
  Discount: number;
  FurtherTax: number;
  InvoiceType: 1 | 3;
  RefUSIN: string | null;
}
export interface FbrInvoice {
  InvoiceNumber: string;
  POSID: number;
  USIN: string;
  DateTime: string;
  BuyerNTN: string;
  BuyerCNIC: string;
  BuyerName: string;
  BuyerPhoneNumber: string;
  TotalBillAmount: number;
  TotalQuantity: number;
  TotalSaleValue: number;
  TotalTaxCharged: number;
  Discount: number;
  FurtherTax: number;
  PaymentMode: 1 | 2 | 5;
  RefUSIN: string | null;
  InvoiceType: 1 | 3;
  Items: FbrItem[];
}

const pad = (n: number) => String(n).padStart(2, "0");
/** "2026-12-22 14:05:09" in the shop's local time, as FBR expects. */
export function fbrDateTime(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * A saved bill → FBR invoice. The bill discount is shared over the lines by
 * value; tax is either added on top (the shop's tax rate) or, when prices
 * already include it, taken out of them. Rounding is put on the last line, so
 * the lines always add up to the bill exactly.
 */
export function buildFbrInvoice(
  r: ReceiptData,
  cfg: FbrConfig,
  opts: { products?: Map<string, Pick<Product, "pct" | "sku">>; buyerCnic?: string; buyerNtn?: string } = {},
): FbrInvoice {
  const type: 1 | 3 = r.returning ? 3 : 1;
  const ref = r.returning && r.returnOf ? r.returnOf : null;
  const addOn = r.totals.tax > 0;
  const rate = addOn ? r.taxRate : Math.max(0, Math.min(100, cfg.inclusiveRate || 0));
  const subtotal = r.totals.subtotal || 1;
  let discLeft = r.totals.discount;

  const items: FbrItem[] = r.lines.map((l, i) => {
    const gross = roundMoney(l.qty * l.unitPrice);
    const last = i === r.lines.length - 1;
    const disc = last ? roundMoney(discLeft) : roundMoney((r.totals.discount * gross) / subtotal);
    discLeft = roundMoney(discLeft - disc);
    const net = roundMoney(gross - disc);
    const sale = addOn ? net : rate > 0 ? roundMoney(net / (1 + rate / 100)) : net;
    const tax = addOn ? roundMoney((net * rate) / 100) : roundMoney(net - sale);
    const p = opts.products?.get(l.productId);
    return {
      ItemCode: (p?.sku || l.productId).slice(0, 50),
      ItemName: l.name.slice(0, 150),
      Quantity: l.qty,
      PCTCode: p?.pct || cfg.pct || "",
      TaxRate: rate,
      SaleValue: sale,
      TotalAmount: roundMoney(sale + tax),
      TaxCharged: tax,
      Discount: disc,
      FurtherTax: 0,
      InvoiceType: type,
      RefUSIN: ref,
    };
  });

  // Paisa dropped to make the bill whole rupees: a discount on the last line, tax untouched.
  const ro = r.totals.roundOff && r.totals.roundOff < 0 ? r.totals.roundOff : 0;
  if (ro && items.length) {
    const li = items[items.length - 1];
    li.SaleValue = roundMoney(li.SaleValue + ro);
    li.Discount = roundMoney(li.Discount - ro);
    li.TotalAmount = roundMoney(li.SaleValue + li.TaxCharged);
  }
  // The lines must add up to the bill: put any paisa left over on the last line.
  const total = r.totals.total;
  const sum = roundMoney(items.reduce((n, it) => n + it.TotalAmount, 0));
  if (items.length && sum !== total) {
    const lastItem = items[items.length - 1];
    lastItem.TaxCharged = roundMoney(lastItem.TaxCharged + (total - sum));
    lastItem.TotalAmount = roundMoney(lastItem.SaleValue + lastItem.TaxCharged);
  }

  return {
    InvoiceNumber: "",
    POSID: Number(cfg.posId) || 0,
    USIN: r.receiptNo,
    DateTime: fbrDateTime(r.at),
    BuyerNTN: (opts.buyerNtn ?? "").replace(/\D/g, ""),
    BuyerCNIC: (opts.buyerCnic ?? "").replace(/\D/g, ""),
    BuyerName: r.customerName,
    BuyerPhoneNumber: r.customerPhone,
    TotalBillAmount: total,
    TotalQuantity: roundMoney(r.lines.reduce((n, l) => n + l.qty, 0)),
    TotalSaleValue: roundMoney(items.reduce((n, it) => n + it.SaleValue, 0)),
    TotalTaxCharged: roundMoney(items.reduce((n, it) => n + it.TaxCharged, 0)),
    Discount: roundMoney(r.totals.discount - ro),
    FurtherTax: 0,
    PaymentMode: r.mode === "online" ? 2 : r.mode === "udhar" ? 5 : 1,
    RefUSIN: ref,
    InvoiceType: type,
    Items: items,
  };
}

/** What is missing before bills can be sent (empty = ready). */
export function fbrProblems(cfg: FbrConfig | undefined): ("posId" | "token" | "pct")[] {
  if (!cfg) return ["posId", "token"];
  const out: ("posId" | "token" | "pct")[] = [];
  if (!/^\d{1,10}$/.test(cfg.posId.trim())) out.push("posId");
  if (cfg.via === "cloud" && cfg.token.trim().length < 8) out.push("token");
  if (cfg.pct && !/^\d{4}\.\d{4}$/.test(cfg.pct)) out.push("pct");
  return out;
}

export class FbrError extends Error {
  constructor(
    public kind: "network" | "rejected" | "blocked",
    msg: string,
  ) {
    super(msg);
  }
}

/** Sends one invoice; returns FBR's invoice number or throws FbrError. */
export async function postFbrInvoice(inv: FbrInvoice, cfg: FbrConfig, timeoutMs = 12_000): Promise<string> {
  const url = cfg.via === "local" ? FBR_URLS.local : FBR_URLS[cfg.env];
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.via === "cloud") headers.Authorization = `Bearer ${cfg.token.trim()}`;
  let status = 0;
  let data: unknown;
  try {
    if (Capacitor.isNativePlatform()) {
      // The phone app talks to FBR directly (browsers are blocked by FBR's server rules).
      const res = await CapacitorHttp.post({ url, headers, data: inv, connectTimeout: timeoutMs, readTimeout: timeoutMs });
      status = res.status;
      data = typeof res.data === "string" ? safeJson(res.data) : res.data;
    } else {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(inv), signal: ctl.signal });
        status = res.status;
        data = safeJson(await res.text());
      } finally {
        clearTimeout(timer);
      }
    }
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    // In a browser, a refused cross-site call looks like a network error.
    if (!Capacitor.isNativePlatform() && cfg.via === "cloud" && navigator.onLine) throw new FbrError("blocked", msg);
    throw new FbrError("network", msg);
  }
  const body = (data ?? {}) as { InvoiceNumber?: string; Code?: string | number; Response?: string; Errors?: unknown };
  if (String(body.Code) === "100" && body.InvoiceNumber) return String(body.InvoiceNumber);
  if (status === 401 || status === 403) throw new FbrError("rejected", "FBR did not accept the POS ID or token");
  if (status >= 500 || status === 0) throw new FbrError("network", `FBR server error ${status}`);
  const why = [body.Response, typeof body.Errors === "string" ? body.Errors : body.Errors ? JSON.stringify(body.Errors) : ""].filter(Boolean).join(" · ");
  throw new FbrError("rejected", why || `FBR answered ${status}`);
}

function safeJson(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    return { Response: t.slice(0, 200) };
  }
}

// ── The queue ───────────────────────────────────────────────────────────────

const nowIso = () => new Date().toISOString();

export async function queueFbrInvoice(inv: FbrInvoice): Promise<void> {
  const cur = await db.fbrQueue.get(inv.USIN);
  if (cur?.status === "done") return;
  const now = nowIso();
  await db.fbrQueue.put({ id: inv.USIN, payload: inv as unknown as Record<string, unknown>, status: "pending", tries: cur?.tries ?? 0, createdAt: cur?.createdAt ?? now, updatedAt: now });
}

/** Writes FBR's number onto the bill's entries (they sync to the shop's other phones). */
async function stampBill(receiptNo: string, fbrNo: string) {
  const { stampFbrNumber } = await import("@/data/fbrStamp");
  await stampFbrNumber(receiptNo, fbrNo);
}

let running: Promise<number> | null = null;

/**
 * Sends waiting bills, oldest first. Stops at the first network problem (the
 * rest would fail too); a bill FBR refuses is marked failed with FBR's words
 * and skipped. Returns how many were accepted.
 */
export function sendFbrQueue(cfg: FbrConfig | undefined, onlyId?: string): Promise<number> {
  if (!cfg?.enabled || fbrProblems(cfg).length) return Promise.resolve(0);
  if (running) return running;
  running = (async () => {
    let ok = 0;
    const list = (await db.fbrQueue.where("status").anyOf("pending", onlyId ? "failed" : "pending").sortBy("createdAt")).filter((q) => !onlyId || q.id === onlyId);
    for (const q of list) {
      try {
        const no = await postFbrInvoice({ ...(q.payload as unknown as FbrInvoice), POSID: Number(cfg.posId) || 0 }, cfg);
        await db.fbrQueue.update(q.id, { status: "done", fbrNo: no, error: undefined, tries: q.tries + 1, updatedAt: nowIso() });
        await stampBill(q.id, no);
        ok++;
      } catch (e) {
        const err = e as FbrError;
        await db.fbrQueue.update(q.id, { status: err.kind === "rejected" ? "failed" : "pending", error: err.message.slice(0, 300), tries: q.tries + 1, updatedAt: nowIso() });
        if (err.kind !== "rejected") break;
      }
    }
    return ok;
  })().finally(() => {
    running = null;
  });
  return running;
}

/**
 * Right after a bill is saved: queue it and try once, briefly, so the number
 * can go on the printed receipt. Returns FBR's number, or null (it stays queued).
 */
export async function fiscalise(r: ReceiptData, cfg: FbrConfig): Promise<string | null> {
  const ids = r.lines.map((l) => l.productId).filter((id) => !id.startsWith("custom:"));
  const prods = await db.products.bulkGet(ids);
  const map = new Map(prods.filter((p): p is Product => !!p).map((p) => [p.id, p]));
  const cust = r.customerId ? await db.customers.get(r.customerId) : undefined;
  const inv = buildFbrInvoice(r, cfg, { products: map, buyerCnic: cust?.cnic });
  await queueFbrInvoice(inv);
  if (fbrProblems(cfg).length) return null;
  try {
    const no = await postFbrInvoice(inv, cfg, 8_000);
    await db.fbrQueue.update(inv.USIN, { status: "done", fbrNo: no, error: undefined, tries: 1, updatedAt: nowIso() });
    await stampBill(inv.USIN, no);
    return no;
  } catch (e) {
    const err = e as FbrError;
    await db.fbrQueue.update(inv.USIN, { status: err.kind === "rejected" ? "failed" : "pending", error: err.message.slice(0, 300), tries: 1, updatedAt: nowIso() });
    return null;
  }
}

export type { FbrQueued };
