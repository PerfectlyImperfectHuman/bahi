/**
 * drawReceipt.ts — draw a bill onto a canvas exactly as many dots wide as the
 * thermal printer, ready for escpos.packBits. Urdu is drawn by the browser's
 * own text engine, so it prints correctly (printer fonts have no Urdu).
 */
import { formatCurrency, roundMoney } from "@/lib/utils";
import { translate, type TrKey } from "@/lib/tr";
import { lineExtra, lineQty, payText, type ReceiptData } from "@/screens/bill/Receipt";
import { lineAmount } from "@/screens/bill/cart";
import { DOTS, type PaperWidth } from "./escpos";
import { qrMatrix } from "@/lib/qr";
import { loadedLogo } from "@/lib/logo";

type Op =
  | { k: "text"; text: string; size: number; bold?: boolean; align: "start" | "center" }
  | { k: "row"; left: string; right: string; size: number; bold?: boolean }
  | { k: "rule"; dashed: boolean }
  | { k: "box"; text: string; size: number }
  | { k: "gap"; h: number }
  | { k: "qr"; text: string; dot: number }
  | { k: "img"; img: HTMLImageElement };

const URDU_FONT = "'Noto Nastaliq Urdu', 'Noto Naskh Arabic', sans-serif";
const LATIN_FONT = "'Inter', system-ui, sans-serif";

/** The receipt as a list of drawing steps (kept apart from drawing so both passes agree). */
function ops(r: ReceiptData, lang: "en" | "ur", s: number): Op[] {
  const t = (k: TrKey, v?: Record<string, string | number>) => translate(lang, k, v);
  const n = (v: number) => v.toLocaleString("en-PK");
  const d = new Date(r.at);
  const o: Op[] = [];
  const logo = loadedLogo(r.logo);
  if (logo) o.push({ k: "img", img: logo }, { k: "gap", h: 6 * s });
  o.push({ k: "text", text: r.shopName || t("app_name"), size: 34 * s, bold: true, align: "center" });
  if (r.shopAddress) o.push({ k: "text", text: r.shopAddress, size: 19 * s, align: "center" });
  if (r.shopPhone) o.push({ k: "text", text: `${t("rc_phone")}: ${r.shopPhone}`, size: 19 * s, align: "center" });
  if (r.taxIds) o.push({ k: "text", text: r.taxIds, size: 18 * s, align: "center" });
  o.push({ k: "rule", dashed: false });
  o.push({
    k: "row",
    left: `${d.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" })} ${d.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" })}`,
    right: r.receiptNo,
    size: 19 * s,
  });
  if (r.returning) o.push({ k: "text", text: t("receipt_return") + (r.returnOf ? ` · ${r.returnOf}` : ""), size: 24 * s, bold: true, align: "center" });
  if (r.customerName) o.push({ k: "text", text: `${t("rc_customer")}: ${r.customerName}`, size: 21 * s, align: "start" });
  o.push({ k: "rule", dashed: true });
  for (const l of r.lines) {
    o.push({ k: "text", text: l.name, size: 23 * s, align: "start" });
    o.push({ k: "row", left: `${lineQty(l)} x ${n(l.unitPrice)}`, right: n(lineAmount(l)), size: 21 * s });
    const extra = lineExtra(l);
    if (extra) o.push({ k: "text", text: extra, size: 17 * s, align: "start" });
    o.push({ k: "gap", h: 4 * s });
  }
  o.push({ k: "rule", dashed: true });
  o.push({ k: "row", left: t("rc_subtotal", { n: r.lines.length }), right: n(r.totals.subtotal), size: 21 * s });
  if (r.totals.discount > 0) o.push({ k: "row", left: t("discount"), right: `-${n(r.totals.discount)}`, size: 21 * s });
  if (r.totals.tax > 0) o.push({ k: "row", left: `${t("tax")} (${r.taxRate}%)`, right: n(r.totals.tax), size: 21 * s });
  if (r.totals.roundOff) o.push({ k: "row", left: t("rc_round"), right: n(r.totals.roundOff), size: 21 * s });
  o.push({ k: "rule", dashed: false });
  o.push({ k: "row", left: r.returning ? t("refund_total") : lang === "ur" ? t("total") : t("total").toUpperCase(), right: formatCurrency(r.totals.total), size: 30 * s, bold: true });
  const pay = payText(r, t);
  if (pay && (r.returning || r.mode === "online")) o.push({ k: "text", text: pay, size: 20 * s, align: "start" });
  if (!r.returning && r.mode === "cash" && r.cashGiven > 0) {
    o.push({ k: "row", left: t("rc_cash"), right: n(r.cashGiven), size: 21 * s });
    o.push({ k: "row", left: t("rc_change"), right: n(Math.max(0, r.change)), size: 21 * s, bold: true });
  }
  if (r.mode === "udhar") {
    if (!r.returning && r.paidNow > 0) o.push({ k: "row", left: t("paid_now"), right: n(r.paidNow), size: 21 * s });
    if (!r.returning) o.push({ k: "box", text: t("rc_udhar"), size: 22 * s });
    o.push({
      k: "row",
      left: t("rc_khata_balance"),
      right: r.balanceAfter < 0 ? `${formatCurrency(-r.balanceAfter)} ${t("advance")}` : formatCurrency(r.balanceAfter),
      size: 22 * s,
      bold: true,
    });
  }
  o.push({ k: "rule", dashed: true });
  if (r.fbrNo === "pending") o.push({ k: "text", text: t("fbr_pending_rc"), size: 18 * s, align: "center" });
  else if (r.fbrNo) {
    o.push({ k: "text", text: t("fbr_invoice_no"), size: 18 * s, align: "center" });
    o.push({ k: "text", text: r.fbrNo, size: 21 * s, bold: true, align: "center" });
    o.push({ k: "qr", text: r.fbrNo, dot: Math.round(5 * s) });
    o.push({ k: "gap", h: 8 * s });
  }
  if (r.paymentInfo && !r.returning) for (const line of r.paymentInfo.split("\n")) o.push({ k: "text", text: line, size: 19 * s, align: "center" });
  if (r.footer) o.push({ k: "text", text: r.footer, size: 21 * s, bold: true, align: "center" });
  return o;
}

const hasUrdu = (s: string) => /[\u0600-\u06FF]/.test(s);

/** Break text into lines that fit `max` pixels (on spaces; long words are cut). */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width <= max) {
        line = next;
        continue;
      }
      if (line) out.push(line);
      line = word;
      // A single word wider than the paper (an IMEI list, a long code).
      while (ctx.measureText(line).width > max && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > max) cut--;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    out.push(line);
  }
  return out;
}

/** Draws the receipt; returns a canvas `DOTS[width]` wide and just as tall as needed. */
export function drawReceipt(r: ReceiptData, width: PaperWidth, lang: "en" | "ur"): HTMLCanvasElement {
  const W = DOTS[width];
  const s = W / 384;
  const pad = Math.round(6 * s);
  const steps = ops(r, lang, s);
  const rtl = lang === "ur";

  const run = (ctx: CanvasRenderingContext2D, draw: boolean): number => {
    let y = pad;
    const font = (size: number, bold: boolean | undefined, text: string) => {
      const family = hasUrdu(text) ? URDU_FONT : LATIN_FONT;
      ctx.font = `${bold ? "700" : "400"} ${Math.round(size)}px ${family}`;
    };
    // Nastaliq needs much more room per line than Latin text.
    const lh = (size: number, text: string) => Math.round(size * (hasUrdu(text) ? 2.15 : 1.3));
    const base = (h: number, text: string) => y + h * (hasUrdu(text) ? 0.64 : 0.74);
    /**
     * Draws one line. Each string runs in its own direction (Urdu right to
     * left, numbers and English left to right) so "1 x 640" never flips;
     * `side` is where it sits: the reading side of the receipt, the other
     * side, or the middle.
     */
    const put = (text: string, side: "read" | "other" | "center", h: number, inset = 0, lineOf = text) => {
      ctx.direction = hasUrdu(text) ? "rtl" : "ltr";
      const right = side === "read" ? rtl : side === "other" ? !rtl : false;
      ctx.textAlign = side === "center" ? "center" : right ? "right" : "left";
      const x = side === "center" ? W / 2 : right ? W - pad - inset : pad + inset;
      ctx.fillText(text, x, base(h, lineOf));
    };
    for (const op of steps) {
      if (op.k === "gap") {
        y += op.h;
      } else if (op.k === "img") {
        // Already black and white; drawn dot for dot (never wider than the paper).
        const sc = Math.min(1, (W - 2 * pad) / op.img.naturalWidth);
        const w = Math.round(op.img.naturalWidth * sc);
        const h = Math.round(op.img.naturalHeight * sc);
        if (draw) {
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(op.img, Math.round((W - w) / 2), y, w, h);
        }
        y += h;
      } else if (op.k === "qr") {
        const m = qrMatrix(op.text);
        const size = m.length * op.dot;
        const x0 = Math.round((W - size) / 2);
        if (draw) {
          ctx.fillStyle = "#000";
          m.forEach((row, ry) => row.forEach((dark, cx) => dark && ctx.fillRect(x0 + cx * op.dot, y + ry * op.dot, op.dot, op.dot)));
        }
        y += size;
      } else if (op.k === "rule") {
        y += Math.round(6 * s);
        if (draw) {
          ctx.fillStyle = "#000";
          if (op.dashed) for (let x = pad; x < W - pad; x += 12 * s) ctx.fillRect(x, y, 6 * s, 2 * s);
          else ctx.fillRect(pad, y, W - 2 * pad, 2 * s);
        }
        y += Math.round(8 * s);
      } else if (op.k === "text" || op.k === "box") {
        font(op.size, op.k === "box" || (op.k === "text" && op.bold), op.text);
        const boxPad = op.k === "box" ? Math.round(8 * s) : 0;
        const lines = wrap(ctx, op.text, W - 2 * pad - 2 * boxPad);
        const h = lh(op.size, op.text);
        const top = y;
        y += boxPad;
        for (const line of lines) {
          if (draw) put(line, op.k === "box" || op.align === "center" ? "center" : "read", h, boxPad);
          y += h;
        }
        y += boxPad;
        if (op.k === "box" && draw) {
          ctx.strokeStyle = "#000";
          ctx.lineWidth = 2 * s;
          ctx.setLineDash([8 * s, 6 * s]);
          ctx.strokeRect(pad + 1, top + 1, W - 2 * pad - 2, y - top - 2);
          ctx.setLineDash([]);
        }
      } else {
        // A row: label on the reading side, amount on the other, never overlapping.
        font(op.size, op.bold, op.right);
        const rw = ctx.measureText(op.right).width;
        font(op.size, op.bold, op.left);
        const lines = wrap(ctx, op.left, W - 2 * pad - rw - 12 * s);
        const h = Math.max(lh(op.size, op.left), lh(op.size, op.right));
        lines.forEach((line, i) => {
          if (draw) {
            font(op.size, op.bold, line);
            put(line, "read", h);
            if (i === 0) {
              font(op.size, op.bold, op.right);
              // Same baseline as the label beside it.
              put(op.right, "other", h, 0, line);
            }
          }
          y += h;
        });
      }
    }
    return y + pad;
  };

  const measure = document.createElement("canvas").getContext("2d")!;
  const H = Math.ceil(run(measure, false));
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#000";
  ctx.textBaseline = "alphabetic";
  run(ctx, true);
  return canvas;
}

/** A short test page: shop name, both scripts, a ruler — to check the printer works. */
export function drawTestPage(shopName: string, width: PaperWidth): HTMLCanvasElement {
  const now = new Date().toISOString();
  return drawReceipt(
    {
      receiptNo: "TEST",
      at: now,
      lines: [
        { key: "a", productId: "", name: "Munshi printer test · منشی پرنٹر ٹیسٹ", qty: 1, unitPrice: 100, unit: "pcs" } as never,
        { key: "b", productId: "", name: "چائے کی پتی 950 گرام", qty: 2, unitPrice: 1250, unit: "pcs" } as never,
      ],
      totals: { subtotal: 2600, discount: 0, tax: 0, total: 2600 } as never,
      mode: "cash",
      cashGiven: 3000,
      change: 400,
      paidNow: 3000,
      customerName: "",
      customerPhone: "",
      balanceAfter: 0,
      shopName,
      shopPhone: "",
      shopAddress: "",
      footer: "✓ OK",
      paymentInfo: "",
      taxRate: 0,
    },
    width,
    "en",
  );
}
