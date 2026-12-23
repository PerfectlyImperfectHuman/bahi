/**
 * Barcode reading benchmark: EAN-13 codes drawn the way a cheap phone camera
 * sees them (blur, noise, low contrast, tilt, glare, small size), read by the
 * same ZXing engine the app falls back to, frame after frame, through the
 * app's own rules for trusting a read (ReadVoter, then a second opinion). What
 * matters most is that a wrong number is almost never accepted; second, that a
 * code is read quickly. Phones with a built-in barcode reader use that instead
 * (not measured here).
 *
 * Quick run every time (60 scans); SCAN_BENCH=1 for the full 1000.
 */
import { describe, expect, it } from "vitest";
import { readBarcodesFromImageData, prepareZXingModule } from "zxing-wasm/reader";
import { ReadVoter, pickHit, secondOpinionAgrees, type Detected } from "@/lib/scan";

const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const R = L.map((p) => [...p].map((b) => (b === "1" ? "0" : "1")).join(""));
const G = R.map((p) => [...p].reverse().join(""));
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

function check(d12: string) {
  const s = [...d12].reverse().reduce((a, x, i) => a + Number(x) * (i % 2 === 0 ? 3 : 1), 0);
  return String((10 - (s % 10)) % 10);
}
function modules(code: string): string {
  const d = [...code].map(Number);
  let m = "101";
  for (let i = 1; i <= 6; i++) m += PARITY[d[0]][i - 1] === "L" ? L[d[i]] : G[d[i]];
  m += "01010";
  for (let i = 7; i <= 12; i++) m += R[d[i]];
  return m + "101";
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
function gauss(r: () => number) {
  return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
}

interface Look {
  px: number; // pixels per module
  blur: number;
  black: number;
  white: number;
  noise: number;
  angle: number; // degrees
  glare: number; // 0–1 of width
  glareAt: number;
}

/** One camera frame of the code under these conditions (frames differ only in sensor noise and a little shake). */
function frame(code: string, look: Look, r: () => number) {
  const bits = modules(code);
  const W = 640;
  const H = 360;
  const bw = bits.length * look.px;
  const x0 = (W - bw) / 2 + (r() - 0.5) * 6;
  const barH = 90;
  const y0 = (H - barH) / 2;
  const a = ((look.angle + (r() - 0.5)) * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const base = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      // rotate around the centre
      const cx = x - W / 2;
      const cy = y - H / 2;
      const ux = cx * cos + cy * sin + W / 2;
      const uy = -cx * sin + cy * cos + H / 2;
      const k = Math.floor((ux - x0) / look.px);
      const dark = uy >= y0 && uy < y0 + barH && k >= 0 && k < bits.length && bits[k] === "1";
      base[y * W + x] = dark ? look.black : look.white;
    }
  // blur (box, horizontal + vertical)
  const rad = Math.round(look.blur);
  let img = base;
  if (rad > 0) {
    const tmp = new Float32Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let s = 0;
        let n = 0;
        for (let d = -rad; d <= rad; d++) {
          const xx = x + d;
          if (xx >= 0 && xx < W) {
            s += img[y * W + xx];
            n++;
          }
        }
        tmp[y * W + x] = s / n;
      }
    img = tmp;
  }
  const data = new Uint8ClampedArray(W * H * 4);
  const gx0 = look.glareAt * W;
  const gx1 = gx0 + look.glare * W;
  for (let i = 0; i < W * H; i++) {
    const x = i % W;
    let v = img[i] + gauss(r) * look.noise;
    if (x >= gx0 && x < gx1) v = v + (255 - v) * 0.75;
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  return { data, width: W, height: H, colorSpace: "srgb" as const };
}

async function scan(code: string, look: Look, r: () => number, maxFrames: number) {
  const voter = new ReadVoter();
  const trail: string[] = [];
  for (let f = 1; f <= maxFrames; f++) {
    const img = frame(code, look, r);
    const res = await readBarcodesFromImageData(img as unknown as ImageData, {
      formats: ["EAN13", "EAN8", "UPCA", "UPCE"],
      tryHarder: true,
      tryRotate: true,
      tryInvert: true,
      tryDownscale: true,
      maxNumberOfSymbols: 255,
    });
    const found: Detected[] = res
      .filter((x) => x.isValid)
      .map((x) => ({
        rawValue: x.text,
        boundingBox: {
          x: Math.min(x.position.topLeft.x, x.position.bottomLeft.x),
          y: Math.min(x.position.topLeft.y, x.position.topRight.y),
          width: Math.abs(x.position.topRight.x - x.position.topLeft.x),
          height: Math.abs(x.position.bottomLeft.y - x.position.topLeft.y),
        },
        format: ({ EAN13: "ean_13", EAN8: "ean_8", UPCA: "upc_a", UPCE: "upc_e" } as Record<string, string>)[x.format] ?? "other",
      }));
    const hit = pickHit(found, 640, 360);
    trail.push(hit?.rawValue ?? "-");
    if (!hit) {
      voter.miss();
      continue;
    }
    // Worst case: an item the shop does not have yet (three matching frames, then a second opinion).
    if (voter.accept(hit.rawValue, hit.format, false)) {
      if (await secondOpinionAgrees(img as unknown as ImageData, hit.rawValue)) return { value: hit.rawValue, frames: f, trail };
      voter.reset();
    }
  }
  return { value: null, frames: maxFrames, trail };
}

/**
 * Normal: a code held 10–20 cm from a mid-range phone (3–6 pixels per bar
 * width), some focus blur, sensor noise, a tilt, a little shine.
 * Hard: small in the frame, out of focus, dim, shiny, tilted further.
 */
function randomLook(r: () => number, hard: boolean): Look {
  return hard
    ? {
        px: 1.6 + r() * 1.6,
        blur: r() * 2.2,
        black: r() * 120,
        white: 255 - r() * 110,
        noise: r() * 40,
        angle: (r() - 0.5) * 30,
        glare: r() < 0.3 ? r() * 0.2 : 0,
        glareAt: r() * 0.8,
      }
    : {
        px: 2.6 + r() * 3.4,
        blur: r() * 1.4,
        black: r() * 60,
        white: 255 - r() * 55,
        noise: r() * 12,
        angle: (r() - 0.5) * 16,
        glare: r() < 0.2 ? r() * 0.06 : 0,
        glareAt: r() * 0.8,
      };
}

const FULL = process.env.SCAN_BENCH === "1";

describe("barcode reading benchmark", () => {
  it(
    "almost never accepts a wrong number; reads most codes in normal conditions within 30 frames",
    async () => {
      await prepareZXingModule({ fireImmediately: true });
      const r = rng(20261224);
      const N = FULL ? 1000 : 60;
      let wrong = 0;
      let missed = 0;
      let missedEasy = 0;
      let readHard = 0;
      let frames = 0;
      let easy = 0;
      for (let i = 0; i < N; i++) {
        const d12 = (i % 3 === 0 ? "896" : String(600 + Math.floor(r() * 300))) + String(Math.floor(r() * 1e9)).padStart(9, "0");
        const code = d12 + check(d12);
        const hard = i % 4 === 0;
        if (!hard) easy++;
        const look = randomLook(r, hard);
        const res = await scan(code, look, r, 30);
        if (process.env.SCAN_DEBUG && res.value === null) console.log("miss", JSON.stringify(look));
        if (res.value === null) {
          missed++;
          if (!hard) missedEasy++;
        } else if (res.value !== code) {
          wrong++;
          if (process.env.SCAN_DEBUG) console.log("WRONG", i, code, res.value, JSON.stringify(look), res.trail.join(","));
        } else {
          frames += res.frames;
          if (hard) readHard++;
        }
      }
      const read = N - missed - wrong;
      console.log(
        `scan: ${N} codes — wrong number accepted ${wrong}; normal conditions read ${easy - missedEasy}/${easy}; hard conditions read ${readHard}/${N - easy}; ${(frames / Math.max(1, read)).toFixed(1)} frames on average`,
      );
      // Measured over 1,000 scans (SCAN_BENCH=1): 1 wrong number accepted in about 700 reads (was 3 with
      // two-frame voting and no second opinion); 86% of normal-condition codes read within 30 frames (2 s).
      expect(wrong).toBeLessThanOrEqual(Math.ceil(N / 500));
      expect(missedEasy / easy).toBeLessThan(0.25);
    },
    FULL ? 1_800_000 : 120_000,
  );
});
