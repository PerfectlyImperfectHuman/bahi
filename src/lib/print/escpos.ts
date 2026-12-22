/**
 * escpos.ts — turn a picture of a receipt into ESC/POS bytes for a thermal
 * printer.
 *
 * The receipt is printed as a raster image (GS v 0), not as printer text: the
 * printer's own fonts have no Urdu, and an image looks the same on every
 * 58/80 mm printer. Pure functions only, so they are unit-tested.
 */

/** Dots across the paper: 58 mm printers print 384 dots, 80 mm print 576. */
export const DOTS = { "58mm": 384, "80mm": 576 } as const;
export type PaperWidth = keyof typeof DOTS;

const ESC = 0x1b;
const GS = 0x1d;

/**
 * RGBA pixels (as from canvas getImageData) → 1 bit per dot, rows padded to
 * whole bytes, most significant bit first, 1 = black. Light grey turns white,
 * so anti-aliased text stays crisp.
 */
export function packBits(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, threshold = 160): Uint8Array {
  const rowBytes = Math.ceil(width / 8);
  const out = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = rgba[i + 3] / 255;
      // Transparent counts as white paper.
      const lum = (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) * a + 255 * (1 - a);
      if (lum < threshold) out[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}

/** Rows that are blank at the bottom are not sent (saves paper and time). */
export function trimBottom(bits: Uint8Array, rowBytes: number): number {
  let h = bits.length / rowBytes;
  while (h > 0) {
    const row = bits.subarray((h - 1) * rowBytes, h * rowBytes);
    if (row.some((b) => b !== 0)) break;
    h--;
  }
  return h;
}

export interface JobOptions {
  /** Blank lines fed after the receipt so it can be torn off. */
  feed?: number;
  /** Send a paper cut (printers without a cutter ignore it). */
  cut?: boolean;
  /** Pulse the cash drawer connected to the printer. */
  drawer?: boolean;
  /** Rows per GS v 0 block; small blocks suit printers with small buffers. */
  band?: number;
}

/** A full print job: reset, the image in bands, feed, cut, drawer. */
export function rasterJob(bits: Uint8Array, width: number, height: number, opts: JobOptions = {}): Uint8Array {
  const rowBytes = Math.ceil(width / 8);
  const h = Math.min(height, trimBottom(bits, rowBytes));
  const band = Math.max(1, Math.min(opts.band ?? 120, 255));
  const parts: number[][] = [];
  parts.push([ESC, 0x40]); // ESC @: reset
  parts.push([ESC, 0x61, 0x01]); // centre (narrow images sit in the middle)
  for (let y = 0; y < h; y += band) {
    const rows = Math.min(band, h - y);
    // GS v 0 m xL xH yL yH d1…dk
    parts.push([GS, 0x76, 0x30, 0x00, rowBytes & 0xff, (rowBytes >> 8) & 0xff, rows & 0xff, (rows >> 8) & 0xff]);
    parts.push(Array.from(bits.subarray(y * rowBytes, (y + rows) * rowBytes)));
  }
  parts.push([ESC, 0x64, Math.max(0, Math.min(opts.feed ?? 4, 255))]); // ESC d n: feed n lines
  if (opts.cut) parts.push([GS, 0x56, 0x42, 0x00]); // GS V B 0: partial cut after feeding
  if (opts.drawer) parts.push([ESC, 0x70, 0x00, 0x19, 0xfa]); // ESC p 0: drawer kick, pin 2
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Only the drawer pulse (for "Open drawer" without printing). */
export function drawerPulse(): Uint8Array {
  return new Uint8Array([ESC, 0x40, ESC, 0x70, 0x00, 0x19, 0xfa]);
}

/** Split bytes into pieces a Bluetooth link accepts in one write. */
export function chunks(data: Uint8Array, size: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let i = 0; i < data.length; i += size) out.push(data.subarray(i, i + size));
  return out;
}

export function toBase64(data: Uint8Array): string {
  let s = "";
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}
