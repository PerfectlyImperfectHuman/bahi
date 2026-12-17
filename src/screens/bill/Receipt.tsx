/**
 * The printed bill (58 / 80 mm thermal) and the same bill as WhatsApp text.
 * Captured when the bill is saved, so printing later never shows a changed cart.
 */
import { formatCurrency, roundMoney } from "@/lib/utils";
import { translate } from "@/lib/tr";
import type { CartLine, Totals } from "./cart";

export interface ReceiptData {
  receiptNo: string;
  at: string;
  lines: CartLine[];
  totals: Totals;
  mode: "cash" | "udhar";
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
}

const qtyText = (n: number) => (Math.round(n * 1000) / 1000).toLocaleString("en-PK");

export function ReceiptDoc({ r, width }: { r: ReceiptData; width: "58mm" | "80mm" }) {
  const wide = width === "80mm";
  const row = { display: "flex", justifyContent: "space-between", gap: 6 } as const;
  const rule = (style: "dashed" | "solid") => <div style={{ borderTop: `1px ${style} #000`, margin: "5px 0" }} />;
  const d = new Date(r.at);
  return (
    <div className={wide ? "receipt-80" : "receipt-58"} style={{ fontFamily: "ui-monospace, monospace", fontSize: wide ? 12 : 11, maxWidth: width, margin: "0 auto", padding: "3mm 2mm", color: "#000" }}>
      <div style={{ textAlign: "center" }}>
        <div className="receipt-title" style={{ fontSize: wide ? 17 : 15, fontWeight: 700 }}>
          {r.shopName || "Bahi"}
        </div>
        {r.shopAddress && <div style={{ fontSize: 9 }}>{r.shopAddress}</div>}
        {r.shopPhone && <div style={{ fontSize: 9 }}>Ph: {r.shopPhone}</div>}
      </div>
      {rule("solid")}
      <div style={{ ...row, fontSize: 9 }}>
        <span>
          {d.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" })} {d.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" })}
        </span>
        <span>{r.receiptNo}</span>
      </div>
      {r.customerName && <div style={{ fontSize: 10 }}>Customer: {r.customerName}</div>}
      {rule("dashed")}
      {r.lines.map((l) => (
        <div key={l.key} style={{ marginBottom: 2 }}>
          <div style={{ wordBreak: "break-word" }}>{l.name}</div>
          <div style={{ ...row, fontSize: 10 }}>
            <span>
              {qtyText(l.qty)}
              {l.unit && l.unit !== "pcs" ? " " + l.unit : ""} x {l.unitPrice.toLocaleString("en-PK")}
            </span>
            <span>{roundMoney(l.qty * l.unitPrice).toLocaleString("en-PK")}</span>
          </div>
        </div>
      ))}
      {rule("dashed")}
      <div style={{ fontSize: 10 }}>
        <div style={row}>
          <span>Subtotal ({r.lines.length})</span>
          <span>{r.totals.subtotal.toLocaleString("en-PK")}</span>
        </div>
        {r.totals.discount > 0 && (
          <div style={row}>
            <span>Discount</span>
            <span>-{r.totals.discount.toLocaleString("en-PK")}</span>
          </div>
        )}
        {r.totals.tax > 0 && (
          <div style={row}>
            <span>Tax ({r.taxRate}%)</span>
            <span>{r.totals.tax.toLocaleString("en-PK")}</span>
          </div>
        )}
      </div>
      {rule("solid")}
      <div className="receipt-total" style={{ ...row, fontWeight: 700, fontSize: wide ? 15 : 13 }}>
        <span>TOTAL</span>
        <span>{formatCurrency(r.totals.total)}</span>
      </div>
      {r.mode === "cash" && r.cashGiven > 0 && (
        <div style={{ fontSize: 10, marginTop: 3 }}>
          <div style={row}>
            <span>Cash</span>
            <span>{r.cashGiven.toLocaleString("en-PK")}</span>
          </div>
          <div style={{ ...row, fontWeight: 700 }}>
            <span>Change</span>
            <span>{Math.max(0, r.change).toLocaleString("en-PK")}</span>
          </div>
        </div>
      )}
      {r.mode === "udhar" && (
        <div style={{ fontSize: 10, marginTop: 4 }}>
          {r.paidNow > 0 && (
            <div style={row}>
              <span>Paid now</span>
              <span>{r.paidNow.toLocaleString("en-PK")}</span>
            </div>
          )}
          <div style={{ textAlign: "center", margin: "4px 0", padding: 3, border: "1px dashed #000", fontWeight: 700 }}>UDHAR</div>
          <div style={{ ...row, fontWeight: 700 }}>
            <span>Khata balance</span>
            <span>{formatCurrency(r.balanceAfter)}</span>
          </div>
        </div>
      )}
      {rule("dashed")}
      {r.paymentInfo && <div style={{ fontSize: 9, whiteSpace: "pre-wrap", textAlign: "center", marginBottom: 4 }}>{r.paymentInfo}</div>}
      <div style={{ textAlign: "center", fontSize: 9, fontWeight: 700 }}>{r.footer}</div>
    </div>
  );
}

/** The bill as a WhatsApp message. */
export function receiptText(r: ReceiptData, lang: "en" | "ur"): string {
  const t = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate(lang, k, v);
  const lines = r.lines.map((l) => `${l.name}  ${qtyText(l.qty)} × ${l.unitPrice.toLocaleString("en-PK")} = ${roundMoney(l.qty * l.unitPrice).toLocaleString("en-PK")}`);
  const out: (string | null)[] = [
    `*${r.shopName || "Bahi"}*`,
    `${t("receipt_no")}: ${r.receiptNo}`,
    "",
    ...lines,
    "———",
    r.totals.discount > 0 ? `${t("discount")}: −${formatCurrency(r.totals.discount)}` : null,
    r.totals.tax > 0 ? `${t("tax")}: ${formatCurrency(r.totals.tax)}` : null,
    `*${t("total")}: ${formatCurrency(r.totals.total)}*`,
  ];
  if (r.mode === "udhar") {
    if (r.paidNow > 0) out.push(`${t("paid_now")}: ${formatCurrency(r.paidNow)}`);
    out.push(t("msg_total_due", { amount: formatCurrency(r.balanceAfter) }));
    if (r.paymentInfo && r.balanceAfter > 0) out.push("", t("msg_pay_to"), r.paymentInfo);
  }
  if (r.footer) out.push("", r.footer);
  return out.filter((l): l is string => l !== null).join("\n");
}
