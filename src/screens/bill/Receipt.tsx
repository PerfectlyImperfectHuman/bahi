/**
 * The printed bill (58 / 80 mm thermal) and the same bill as WhatsApp text.
 * Captured when the bill is saved, so printing later never shows a changed cart.
 */
import { formatCurrency, roundMoney, sumMoney } from "@/lib/utils";
import { translate, type TrKey } from "@/lib/tr";
import type { Settings, Transaction } from "@/types";
import { lineAmount, lineFromItem, type CartLine, type Totals } from "./cart";
import { qrDataUrl } from "@/lib/qr";

export interface ReceiptData {
  receiptNo: string;
  at: string;
  lines: CartLine[];
  totals: Totals;
  /** How it was paid. For a return: how the money went back ("udhar" = off the khata). */
  mode: "cash" | "online" | "udhar";
  /** Online: JazzCash/Easypaisa or bank. */
  method?: "wallet" | "bank";
  /** Goods brought back (a refund slip, not a bill). */
  returning?: boolean;
  /** Receipt number of the bill the goods came from. */
  returnOf?: string;
  customerId?: string;
  cashGiven: number;
  change: number;
  paidNow: number;
  customerName: string;
  customerPhone: string;
  /** Customer khata balance after this bill (udhar only). */
  balanceAfter: number;
  shopName: string;
  shopPhone: string;
  shopAddress: string;
  footer: string;
  paymentInfo: string;
  taxRate: number;
  /** Pro FBR: the fiscal invoice number, or "pending" while it waits to be sent. */
  fbrNo?: string;
  /** The shop's logo (black-and-white PNG data URL). */
  logo?: string;
  /** "NTN 1234567-8 · STRN 32-77-…" (Pro). */
  taxIds?: string;
}

/** The shop's tax numbers as one line, or "" (Pro). */
export const taxIdsOf = (s?: { ntn?: string; strn?: string } | null): string =>
  [s?.ntn ? `NTN ${s.ntn}` : "", s?.strn ? `STRN ${s.strn}` : ""].filter(Boolean).join(" · ");

const qtyText = (n: number) => (Math.round(n * 1000) / 1000).toLocaleString("en-PK");
/** "2 Carton", "1.5 kg", "3" on a printed line. */
export const lineQty = (l: CartLine) => `${qtyText(l.qty)}${l.pack ? " " + l.pack : l.unit && l.unit !== "pcs" ? " " + l.unit : ""}`;
/** IMEIs, batch and expiry printed under a line (Pro). */
export const lineExtra = (l: CartLine) =>
  [l.serials?.length ? `IMEI ${l.serials.join(", ")}` : "", l.batch ? `B ${l.batch}` : "", l.exp ? `Exp ${l.exp}` : ""].filter(Boolean).join(" · ");

export function ReceiptDoc({ r, width, lang = "en" }: { r: ReceiptData; width: "58mm" | "80mm"; lang?: "en" | "ur" }) {
  const t = (k: TrKey, v?: Record<string, string | number>) => translate(lang, k, v);
  const ur = lang === "ur";
  const wide = width === "80mm";
  const n = (v: number) => <bdi dir="ltr">{v.toLocaleString("en-PK")}</bdi>;
  const money = (v: number) => <bdi dir="ltr">{formatCurrency(v)}</bdi>;
  const row = { display: "flex", justifyContent: "space-between", gap: 6 } as const;
  const rule = (style: "dashed" | "solid") => <div style={{ borderTop: `1px ${style} #000`, margin: "5px 0" }} />;
  const d = new Date(r.at);
  return (
    <div
      dir={ur ? "rtl" : "ltr"}
      className={wide ? "receipt-80" : "receipt-58"}
      style={{ fontFamily: ur ? undefined : "ui-monospace, monospace", fontSize: wide ? 12 : 11, maxWidth: width, margin: "0 auto", padding: "3mm 2mm", color: "#000" }}
    >
      <div style={{ textAlign: "center" }}>
        {r.logo && <img src={r.logo} alt="" style={{ display: "block", margin: "0 auto 3px", maxWidth: "70%", maxHeight: wide ? 72 : 56}} />}
        <div className="receipt-title" style={{ fontSize: wide ? 17 : 15, fontWeight: 700 }}>
          {r.shopName || t("app_name")}
        </div>
        {r.shopAddress && <div style={{ fontSize: 9 }}>{r.shopAddress}</div>}
        {r.shopPhone && (
          <div style={{ fontSize: 9 }}>
            {t("rc_phone")}: <bdi dir="ltr">{r.shopPhone}</bdi>
          </div>
        )}
        {r.taxIds && (
          <div style={{ fontSize: 9 }}>
            <bdi dir="ltr">{r.taxIds}</bdi>
          </div>
        )}
      </div>
      {rule("solid")}
      <div style={{ ...row, fontSize: 9 }}>
        <bdi dir="ltr">
          {d.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" })} {d.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" })}
        </bdi>
        <bdi dir="ltr">{r.receiptNo}</bdi>
      </div>
      {r.returning && (
        <div style={{ textAlign: "center", fontWeight: 700, margin: "3px 0" }}>
          {t("receipt_return")}
          {r.returnOf && (
            <span style={{ fontWeight: 400, fontSize: 9 }}>
              {" "}
              · <bdi dir="ltr">{r.returnOf}</bdi>
            </span>
          )}
        </div>
      )}
      {r.customerName && (
        <div style={{ fontSize: 10 }}>
          {t("rc_customer")}: <bdi>{r.customerName}</bdi>
        </div>
      )}
      {rule("dashed")}
      {r.lines.map((l) => (
        <div key={l.key} style={{ marginBottom: 2 }}>
          <div dir="auto" style={{ wordBreak: "break-word" }}>
            {l.name}
          </div>
          <div style={{ ...row, fontSize: 10 }}>
            <bdi dir="ltr">
              {lineQty(l)} x {l.unitPrice.toLocaleString("en-PK")}
            </bdi>
            {n(lineAmount(l))}
          </div>
          {lineExtra(l) && (
            <div dir="ltr" style={{ fontSize: 8, wordBreak: "break-all" }}>
              {lineExtra(l)}
            </div>
          )}
        </div>
      ))}
      {rule("dashed")}
      <div style={{ fontSize: 10 }}>
        <div style={row}>
          <span>{t("rc_subtotal", { n: r.lines.length })}</span>
          {n(r.totals.subtotal)}
        </div>
        {r.totals.discount > 0 && (
          <div style={row}>
            <span>{t("discount")}</span>
            <bdi dir="ltr">-{r.totals.discount.toLocaleString("en-PK")}</bdi>
          </div>
        )}
        {r.totals.tax > 0 && (
          <div style={row}>
            <span>
              {t("tax")} (<bdi dir="ltr">{r.taxRate}%</bdi>)
            </span>
            {n(r.totals.tax)}
          </div>
        )}
        {!!r.totals.roundOff && (
          <div style={row}>
            <span>{t("rc_round")}</span>
            {n(r.totals.roundOff)}
          </div>
        )}
      </div>
      {rule("solid")}
      <div className="receipt-total" style={{ ...row, fontWeight: 700, fontSize: wide ? 15 : 13 }}>
        <span>{r.returning ? t("refund_total") : ur ? t("total") : t("total").toUpperCase()}</span>
        {money(r.totals.total)}
      </div>
      {r.returning && <div style={{ fontSize: 10, marginTop: 3 }}>{payText(r, t)}</div>}
      {!r.returning && r.mode === "online" && <div style={{ fontSize: 10, marginTop: 3 }}>{payText(r, t)}</div>}
      {!r.returning && r.mode === "cash" && r.cashGiven > 0 && (
        <div style={{ fontSize: 10, marginTop: 3 }}>
          <div style={row}>
            <span>{t("rc_cash")}</span>
            {n(r.cashGiven)}
          </div>
          <div style={{ ...row, fontWeight: 700 }}>
            <span>{t("rc_change")}</span>
            {n(Math.max(0, r.change))}
          </div>
        </div>
      )}
      {r.mode === "udhar" && (
        <div style={{ fontSize: 10, marginTop: 4 }}>
          {!r.returning && r.paidNow > 0 && (
            <div style={row}>
              <span>{t("paid_now")}</span>
              {n(r.paidNow)}
            </div>
          )}
          {!r.returning && <div style={{ textAlign: "center", margin: "4px 0", padding: 3, border: "1px dashed #000", fontWeight: 700 }}>{t("rc_udhar")}</div>}
          <div style={{ ...row, fontWeight: 700 }}>
            <span>{t("rc_khata_balance")}</span>
            <bdi dir="ltr">{r.balanceAfter < 0 ? `${formatCurrency(-r.balanceAfter)} ${t("advance")}` : formatCurrency(r.balanceAfter)}</bdi>
          </div>
        </div>
      )}
      {rule("dashed")}
      {r.fbrNo && <FbrBlock no={r.fbrNo} t={t} />}
      {r.paymentInfo && !r.returning && <div style={{ fontSize: 9, whiteSpace: "pre-wrap", textAlign: "center", marginBottom: 4 }}>{r.paymentInfo}</div>}
      <div style={{ textAlign: "center", fontSize: 9, fontWeight: 700 }}>{r.footer}</div>
    </div>
  );
}

/** FBR's invoice number with its QR code, as FBR asks on every receipt. */
function FbrBlock({ no, t }: { no: string; t: (k: TrKey) => string }) {
  if (no === "pending") return <div style={{ textAlign: "center", fontSize: 9, margin: "3px 0" }}>{t("fbr_pending_rc")}</div>;
  return (
    <div style={{ textAlign: "center", margin: "4px 0" }}>
      <div style={{ fontSize: 9 }}>{t("fbr_invoice_no")}</div>
      <div dir="ltr" style={{ fontSize: 10, fontWeight: 700, wordBreak: "break-all" }}>
        {no}
      </div>
      <img src={qrDataUrl(no)} alt="" style={{ width: 90, height: 90, margin: "3px auto 0", imageRendering: "pixelated" }} />
    </div>
  );
}

/** The bill as a WhatsApp message. */
export function receiptText(r: ReceiptData, lang: "en" | "ur"): string {
  const t = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate(lang, k, v);
  const lines = r.lines.map(
    (l) =>
      `${l.name}  ${lineQty(l)} × ${l.unitPrice.toLocaleString("en-PK")} = ${lineAmount(l).toLocaleString("en-PK")}` +
      (lineExtra(l) ? `\n   ${lineExtra(l)}` : ""),
  );
  const out: (string | null)[] = [
    `*${r.shopName || t("app_name")}*`,
    r.taxIds || null,
    `${t("receipt_no")}: ${r.receiptNo}`,
    r.returning ? `*${t("receipt_return")}*${r.returnOf ? ` · ${r.returnOf}` : ""}` : null,
    "",
    ...lines,
    "———",
    r.totals.discount > 0 ? `${t("discount")}: −${formatCurrency(r.totals.discount)}` : null,
    r.totals.tax > 0 ? `${t("tax")}: ${formatCurrency(r.totals.tax)}` : null,
    r.totals.roundOff ? `${t("rc_round")}: ${r.totals.roundOff.toLocaleString("en-PK")}` : null,
    `*${t(r.returning ? "refund_total" : "total")}: ${formatCurrency(r.totals.total)}*`,
  ];
  if (r.returning || r.mode === "online") out.push(payText(r, t));
  if (r.returning) {
    if (r.mode === "udhar") out.push(t("msg_total_due", { amount: formatCurrency(r.balanceAfter) }));
  } else if (r.mode === "udhar") {
    if (r.paidNow > 0) out.push(`${t("paid_now")}: ${formatCurrency(r.paidNow)}`);
    out.push(t("msg_total_due", { amount: formatCurrency(r.balanceAfter) }));
    if (r.paymentInfo && r.balanceAfter > 0) out.push("", t("msg_pay_to"), r.paymentInfo);
  }
  if (r.fbrNo && r.fbrNo !== "pending") out.push("", `${t("fbr_invoice_no")}: ${r.fbrNo}`);
  if (r.footer) out.push("", r.footer);
  return out.filter((l): l is string => l !== null).join("\n");
}

type T = (k: TrKey, v?: Record<string, string | number>) => string;

/** One line on how the money moved: paid online, cash back, off the khata. */
export function payText(r: ReceiptData, t: T): string {
  const via = r.method === "bank" ? t("online_bank") : t("method_wallet");
  if (r.returning) return r.mode === "udhar" ? t("refunded_to_khata") : r.mode === "online" ? `${t("refund_total")} · ${via}` : t("refunded_cash");
  return r.mode === "online" ? t("paid_online_via", { method: via }) : "";
}

/**
 * Rebuild a receipt from saved entries (a bill from the Recent bills list):
 * the bill entry with its items, plus the part paid on it.
 */
export function receiptFromEntries(
  entries: Transaction[],
  opts: { customerName?: string; customerPhone?: string; balanceAfter?: number; settings?: Settings; branch?: { address?: string; phone?: string } },
): ReceiptData | null {
  const bill = entries.find((t) => t.items?.length && (t.type === "sale" || t.type === "credit" || t.type === "return"));
  if (!bill) return null;
  const lines: CartLine[] = (bill.items ?? []).map((i, n) => ({ ...lineFromItem(i, n), key: `${i.productId}#${n}` }));
  const returning = bill.type === "return";
  const tax = bill.tax ?? 0;
  // A return refunds what was paid: its lines already have the discount shared in.
  const subtotal = returning ? roundMoney(bill.amount - tax) : sumMoney(lines.map((l) => roundMoney(l.qty * l.unitPrice)));
  const discount = returning ? 0 : (bill.discount ?? 0);
  const base = roundMoney(subtotal - discount);
  // Paisa dropped to make the bill whole rupees (bills from before this was saved: 0).
  const ro = returning ? 0 : roundMoney(bill.amount - (base + tax));
  const roundOff = ro < 0 && ro > -1 ? ro : 0;
  const paidNow = sumMoney(entries.filter((t) => t.type === "payment").map((t) => t.amount));
  const online = bill.method === "wallet" || bill.method === "bank";
  const mode: ReceiptData["mode"] = returning ? (bill.toKhata ? "udhar" : online ? "online" : "cash") : bill.type === "credit" ? "udhar" : online ? "online" : "cash";
  const s = opts.settings;
  return {
    receiptNo: bill.receiptNo ?? "",
    at: bill.date,
    lines,
    totals: { subtotal, discount, tax, roundOff, total: bill.amount, count: lines.length },
    mode,
    method: online ? (bill.method as "wallet" | "bank") : undefined,
    returning: returning || undefined,
    returnOf: bill.returnOf,
    customerId: bill.customerId,
    cashGiven: 0,
    change: 0,
    paidNow,
    customerName: opts.customerName ?? "",
    customerPhone: opts.customerPhone ?? "",
    balanceAfter: opts.balanceAfter ?? 0,
    shopName: s?.shopName ?? "",
    shopPhone: opts.branch?.phone || s?.phone || "",
    shopAddress: opts.branch?.address || s?.address || "",
    footer: s?.receiptFooter ?? "",
    paymentInfo: s?.paymentInfo ?? "",
    taxRate: tax > 0 && base > 0 ? Math.round((tax / base) * 10000) / 100 : 0,
    fbrNo: bill.fbrNo,
    logo: s?.logo,
    taxIds: taxIdsOf(s) || undefined,
  };
}
