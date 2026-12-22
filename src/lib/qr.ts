/** QR codes for receipts (FBR invoice number). */
import qrcode from "qrcode-generator";

/** The QR as a grid of dark (true) modules. */
export function qrMatrix(text: string): boolean[][] {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => q.isDark(r, c)));
}

/** A small PNG/GIF data URL of the QR, for the printed (HTML) receipt. */
export function qrDataUrl(text: string): string {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return q.createDataURL(4, 2);
}
