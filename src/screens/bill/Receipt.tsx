/**
 * The printed bill (58 / 80 mm thermal) and the same bill as WhatsApp text.
 * Captured when the bill is saved, so printing later never shows a changed cart.
 */
import { formatCurrency, roundMoney } from "@/lib/utils";
import { translate, type TrKey } from "@/lib/tr";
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
        <div className="receipt-title" style={{ fontSize: wide ? 17 : 15, fontWeight: 700 }}>
          {r.shopName || t("app_name")}
        </div>
        {r.shopAddress && <div style={{ fontSize: 9 }}>{r.shopAddress}</div>}
        {r.shopPhone && (
          <div style={{ fontSize: 9 }}>
            {t("rc_phone")}: <bdi dir="ltr">{r.shopPhone}</bdi>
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
              {qtyText(l.qty)}
              {l.unit && l.unit !== "pcs" ? " " + l.unit : ""} x {l.unitPrice.toLocaleString("en-PK")}
            </bdi>
            {n(roundMoney(l.qty * l.unitPrice))}
          </div>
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
      </div>
      {rule("solid")}
      <div className="receipt-total" style={{ ...row, fontWeight: 700, fontSize: wide ? 15 : 13 }}>
        <span>{ur ? t("total") : t("total").toUpperCase()}</span>
        {money(r.totals.total)}
      </div>
      {r.mode === "cash" && r.cashGiven > 0 && (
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
          {r.paidNow > 0 && (
            <div style={row}>
              <span>{t("paid_now")}</span>
              {n(r.paidNow)}
            </div>
          )}
          <div style={{ textAlign: "center", margin: "4px 0", padding: 3, border: "1px dashed #000", fontWeight: 700 }}>{t("rc_udhar")}</div>
          <div style={{ ...row, fontWeight: 700 }}>
            <span>{t("rc_khata_balance")}</span>
            <bdi dir="ltr">{r.balanceAfter < 0 ? `${formatCurrency(-r.balanceAfter)} ${t("advance")}` : formatCurrency(r.balanceAfter)}</bdi>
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
    `*${r.shopName || t("app_name")}*`,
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
