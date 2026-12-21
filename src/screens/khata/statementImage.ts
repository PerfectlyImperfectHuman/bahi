/**
 * A khata statement drawn as a picture, to send on WhatsApp where a picture
 * opens on any phone (a PDF often doesn't). English left to right, Urdu right
 * to left; amounts are always written left to right.
 */

export interface StatementPicture {
  rtl: boolean;
  shop: string;
  shopPhone: string;
  title: string;
  period: string;
  labels: { date: string; entry: string; plus: string; minus: string; balance: string; opening: string; closing: string; footer: string; payTo: string };
  /** Already formatted for display. */
  rows: { date: string; text: string; plus: string; minus: string; balance: string }[];
  opening: string;
  closing: string;
  plusTotal: string;
  minusTotal: string;
  /** True when the closing balance is owed to the shop (shown in red). */
  closingOwed: boolean;
  paymentInfo: string;
}

const W = 1080;
const PAD = 48;
const INK = "#111827";
const MUTED = "#6b7280";
const RULE = "#e5e7eb";
const RED = "#b42318";
const GREEN = "#067647";
const BAND = "#f3f4f6";
const URDU = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

export async function statementPicture(s: StatementPicture): Promise<Blob> {
  const face = s.rtl ? `"Noto Nastaliq Urdu", "Inter", sans-serif` : `"Inter", system-ui, sans-serif`;
  const nums = `"Inter", system-ui, sans-serif`;
  try {
    await Promise.all([document.fonts.load(`32px ${face}`), document.fonts.load(`bold 32px ${nums}`)]);
  } catch {
    /* draw with what is there */
  }
  const rowH = s.rtl ? 66 : 54;
  const payLines = s.paymentInfo ? s.paymentInfo.split(/\r?\n/).slice(0, 4) : [];
  const H = 330 + (s.rows.length + 1) * rowH + 150 + (payLines.length ? 60 + payLines.length * 40 : 0) + 60;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = Math.min(H, 30000);
  const g = c.getContext("2d");
  if (!g) throw new Error("no canvas");

  // x measured from the start side: mirrored for Urdu.
  const X = (x: number) => (s.rtl ? W - x : x);
  const text = (str: string, x: number, y: number, o: { size: number; bold?: boolean; color?: string; align?: "start" | "end" | "center"; num?: boolean; max?: number }) => {
    g.font = `${o.bold ? "bold " : ""}${o.size}px ${o.num ? nums : face}`;
    g.fillStyle = o.color ?? INK;
    // English words inside an Urdu picture (a note, a name) still read left to right.
    g.direction = o.num || !s.rtl || !URDU.test(str) ? "ltr" : "rtl";
    const align = o.align ?? "start";
    g.textAlign = align === "center" ? "center" : (align === "start") !== s.rtl ? "left" : "right";
    let out = str;
    if (o.max && g.measureText(out).width > o.max) {
      while (out.length > 1 && g.measureText(out + "…").width > o.max) out = out.slice(0, -1);
      out += "…";
    }
    g.fillText(out, align === "center" ? x : X(x), y);
  };
  const line = (y: number, color = RULE) => {
    g.fillStyle = color;
    g.fillRect(PAD, y, W - PAD * 2, 2);
  };

  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, W, c.height);

  // Head
  let y = 78;
  text(s.shop || "Bahi", PAD, y, { size: 44, bold: true, max: W - PAD * 2 });
  if (s.shopPhone) text(s.shopPhone, W - PAD, y - 4, { size: 26, color: MUTED, align: "end", num: true });
  y += 56;
  text(s.title, PAD, y, { size: 32, bold: true, max: W - PAD * 2 });
  y += 44;
  text(s.period, PAD, y, { size: 24, color: MUTED });

  // Three totals
  y += 30;
  const boxW = (W - PAD * 2 - 24) / 3;
  const boxes: [string, string, string][] = [
    [s.labels.plus, s.plusTotal, RED],
    [s.labels.minus, s.minusTotal, GREEN],
    [s.labels.closing, s.closing, s.closingOwed ? RED : INK],
  ];
  boxes.forEach(([label, value, color], i) => {
    const bx = PAD + i * (boxW + 12);
    g.fillStyle = BAND;
    g.beginPath();
    g.roundRect(s.rtl ? W - bx - boxW : bx, y, boxW, 110, 18);
    g.fill();
    text(label, bx + 20, y + 40, { size: 22, color: MUTED, max: boxW - 40 });
    text(value, bx + 20, y + 88, { size: 34, bold: true, color, num: true, max: boxW - 40 });
  });
  y += 150;

  // Table
  const cDate = PAD;
  const cText = PAD + 130;
  const cPlus = W - PAD - 420;
  const cMinus = W - PAD - 220;
  const cBal = W - PAD;
  const head = (yy: number) => {
    text(s.labels.date, cDate, yy, { size: 22, color: MUTED, bold: true });
    text(s.labels.entry, cText, yy, { size: 22, color: MUTED, bold: true });
    text(s.labels.plus, cPlus, yy, { size: 22, color: MUTED, bold: true, align: "end", max: 190 });
    text(s.labels.minus, cMinus, yy, { size: 22, color: MUTED, bold: true, align: "end", max: 190 });
    text(s.labels.balance, cBal, yy, { size: 22, color: MUTED, bold: true, align: "end", max: 190 });
  };
  head(y);
  y += 16;
  line(y, "#9ca3af");
  y += rowH - 14;
  text(s.labels.opening, cText, y, { size: 24, color: MUTED });
  text(s.opening, cBal, y, { size: 24, color: MUTED, align: "end", num: true });
  for (const r of s.rows) {
    y += 14;
    line(y);
    y += rowH - 14;
    text(r.date, cDate, y, { size: 22, color: MUTED });
    text(r.text, cText, y, { size: 24, max: cPlus - cText - 150 });
    if (r.plus) text(r.plus, cPlus, y, { size: 24, color: RED, align: "end", num: true, bold: true });
    if (r.minus) text(r.minus, cMinus, y, { size: 24, color: GREEN, align: "end", num: true, bold: true });
    text(r.balance, cBal, y, { size: 24, align: "end", num: true });
    if (y > c.height - 200) break;
  }
  y += 18;
  line(y, INK);
  y += 60;
  text(s.labels.closing, PAD, y, { size: 30, bold: true });
  text(s.closing, W - PAD, y, { size: 36, bold: true, align: "end", num: true, color: s.closingOwed ? RED : INK });

  if (payLines.length) {
    y += 70;
    text(s.labels.payTo, PAD, y, { size: 24, color: MUTED });
    for (const l of payLines) {
      y += 40;
      text(l, PAD, y, { size: 26, bold: true, max: W - PAD * 2 });
    }
  }
  text(s.labels.footer, W / 2, c.height - 28, { size: 20, color: "#9ca3af", align: "center" });

  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/png"));
}
