import { describe, expect, it } from "vitest";
import { packBits, rasterJob, trimBottom, chunks, toBase64, drawerPulse } from "@/lib/print/escpos";

/** w×h RGBA image, black where fn(x, y) is true. */
function img(w: number, h: number, fn: (x: number, y: number) => boolean) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = fn(x, y) ? 0 : 255;
      d.set([v, v, v, 255], i);
    }
  return d;
}

/** Reads GS v 0 blocks back into rows of bits (what the printer would print). */
function decode(job: Uint8Array) {
  const rows: Uint8Array[] = [];
  let width = 0;
  for (let i = 0; i < job.length; i++) {
    if (job[i] === 0x1d && job[i + 1] === 0x76 && job[i + 2] === 0x30) {
      const xb = job[i + 4] | (job[i + 5] << 8);
      const yb = job[i + 6] | (job[i + 7] << 8);
      width = xb;
      let o = i + 8;
      for (let r = 0; r < yb; r++, o += xb) rows.push(job.slice(o, o + xb));
      i = o - 1;
    }
  }
  return { rows, width };
}

describe("ESC/POS raster", () => {
  it("packs black dots MSB first and leaves white and transparent blank", () => {
    const d = img(10, 1, (x) => x === 0 || x === 9);
    const bits = packBits(d, 10, 1);
    expect(Array.from(bits)).toEqual([0b10000000, 0b01000000]);
    const clear = new Uint8ClampedArray(8 * 4); // all zero = transparent black
    expect(Array.from(packBits(clear, 8, 1))).toEqual([0]);
    const grey = img(8, 1, () => false).map((v, i) => (i % 4 === 3 ? 255 : 200));
    expect(Array.from(packBits(grey, 8, 1))).toEqual([0]);
  });

  it("builds a job that prints back the same picture, in bands, then feeds", () => {
    const w = 384, h = 300;
    const d = img(w, h, (x, y) => (x + y) % 7 === 0);
    const bits = packBits(d, w, h);
    const job = rasterJob(bits, w, h, { band: 100, feed: 3 });
    expect(Array.from(job.subarray(0, 2))).toEqual([0x1b, 0x40]);
    const back = decode(job);
    expect(back.width).toBe(48);
    expect(back.rows.length).toBe(300);
    expect(back.rows.map((r) => Array.from(r)).flat()).toEqual(Array.from(bits));
    // Three blocks of at most 100 rows.
    let blocks = 0;
    for (let i = 0; i < job.length - 2; i++) if (job[i] === 0x1d && job[i + 1] === 0x76 && job[i + 2] === 0x30) blocks++;
    expect(blocks).toBe(3);
    expect(Array.from(job.subarray(job.length - 3))).toEqual([0x1b, 0x64, 3]);
  });

  it("drops blank rows at the bottom and adds cut and drawer when asked", () => {
    const w = 16, h = 10;
    const bits = packBits(img(w, h, (_x, y) => y < 4), w, h);
    expect(trimBottom(bits, 2)).toBe(4);
    const job = rasterJob(bits, w, h, { cut: true, drawer: true, feed: 2 });
    expect(decode(job).rows.length).toBe(4);
    const tail = Array.from(job.subarray(job.length - 12));
    expect(tail).toEqual([0x1b, 0x64, 2, 0x1d, 0x56, 0x42, 0x00, 0x1b, 0x70, 0x00, 0x19, 0xfa]);
    expect(Array.from(drawerPulse())).toEqual([0x1b, 0x40, 0x1b, 0x70, 0x00, 0x19, 0xfa]);
  });

  it("splits into link-sized pieces and base64-encodes large jobs", () => {
    const data = new Uint8Array(100_001).map((_, i) => i & 0xff);
    const parts = chunks(data, 180);
    expect(parts.length).toBe(Math.ceil(100_001 / 180));
    expect(parts.reduce((n, p) => n + p.length, 0)).toBe(100_001);
    const b64 = toBase64(data);
    expect(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))).toEqual(data);
  });
});
