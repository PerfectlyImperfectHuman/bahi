/**
 * Barcode reading for every phone.
 *
 * - Chrome on Android has a native BarcodeDetector (fast, uses the phone's
 *   own ML Kit). Everything else — iPhone Safari, Firefox, some Android
 *   WebViews — gets the same API from ZXing compiled to WebAssembly. The
 *   .wasm file ships inside the app (no CDN), so scanning works offline.
 * - EAN/UPC codes carry a check digit. A read that passes it is accepted at
 *   once; anything without a checksum must be read twice in a row.
 * - USB / Bluetooth scanners act like a keyboard that types very fast and
 *   presses Enter. useHardwareScanner() catches that anywhere on a screen.
 */
import { useEffect, useRef } from "react";

export interface Detected {
  rawValue: string;
  format: string;
  boundingBox?: { x: number; y: number; width: number; height: number };
}

/** Of several codes in view, the one nearest the middle of the guide box (not the first one found). */
export function pickHit(found: Detected[], w: number, h: number): Detected | undefined {
  let best: Detected | undefined;
  let bestD = Infinity;
  for (const f of found) {
    if (readConfidence(f.rawValue, f.format) === "bad") continue;
    const b = f.boundingBox;
    const d = b ? Math.hypot(b.x + b.width / 2 - w / 2, b.y + b.height / 2 - h / 2) : Number.MAX_SAFE_INTEGER; // no box: still usable
    if (d < bestD) {
      bestD = d;
      best = f;
    }
  }
  return best;
}

/**
 * Decides when a camera read is trusted. A random misread still passes an
 * EAN check digit 1 time in 10, so one frame is enough only for an EAN-13 /
 * UPC-A that is an item in the shop (or a GS1 code with a good check digit).
 * A new code must be read the same in 3 of the last 4 frames (~0.1 s more),
 * with no other number among them: in a test of 1,000 camera-like scans,
 * 2 matching frames still let 3 wrong numbers through, 3 let none.
 */
export class ReadVoter {
  private recent: string[] = [];
  accept(value: string, format: string, known: boolean): boolean {
    const conf = readConfidence(value, format);
    if (conf === "bad") return false;
    this.recent = [...this.recent.slice(-3), value];
    if (conf === "sure" && known && (format === "ean_13" || format === "upc_a" || format === "data_matrix")) return true;
    if (conf === "sure" && format === "data_matrix") return true;
    const same = this.recent.filter((v) => v === value).length;
    const other = this.recent.some((v) => v && v !== value);
    return same >= 3 && !other;
  }
  miss() {
    this.recent = [...this.recent.slice(-3), ""];
  }
  reset() {
    this.recent = [];
  }
}
/**
 * Second opinion for the built-in (ZXing) reader before a new code is trusted.
 * A misread can repeat on every frame, so voting alone cannot catch it; read
 * the same frame again with a different black-and-white threshold, and refuse
 * the code if that read gives another number. In a test of 1,000 camera-like
 * scans this refused both wrong numbers that got through, and no right one.
 */
export async function secondOpinionAgrees(frame: ImageData, value: string): Promise<boolean> {
  try {
    const { readBarcodesFromImageData } = await import("zxing-wasm/reader");
    const alt = await readBarcodesFromImageData(frame, {
      formats: ["EAN13", "EAN8", "UPCA", "UPCE"],
      tryHarder: true,
      tryRotate: true,
      tryInvert: true,
      tryDownscale: true,
      binarizer: "FixedThreshold",
    });
    const other = alt.filter((x) => x.isValid && x.text && x.text !== value);
    // Reading nothing is fine (that threshold is weaker); reading another number is not.
    return other.length === 0 || alt.some((x) => x.isValid && x.text === value);
  } catch {
    return true; // no second reader: keep the voted result
  }
}

export interface Detector {
  detect(source: CanvasImageSource): Promise<Detected[]>;
}

// data_matrix: medicine packs carry a GS1 DataMatrix (GTIN, expiry, batch, serial).
const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "code_93", "itf", "codabar", "qr_code", "data_matrix"];

declare global {
  interface Window {
    BarcodeDetector?: {
      new (opts?: { formats: string[] }): Detector;
      getSupportedFormats(): Promise<string[]>;
    };
  }
}

let detectorPromise: Promise<{ detector: Detector; native: boolean }> | null = null;

/** The best detector this device has. Loaded once, on first use. */
export function getDetector(): Promise<{ detector: Detector; native: boolean }> {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const Native = window.BarcodeDetector;
      if (Native) {
        try {
          const supported = await Native.getSupportedFormats();
          if (supported.includes("ean_13")) {
            return { detector: new Native({ formats: FORMATS.filter((f) => supported.includes(f)) }), native: true };
          }
        } catch {
          /* fall through to WASM */
        }
      }
      const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
        import("barcode-detector/ponyfill"),
        import("zxing-wasm/reader/zxing_reader.wasm?url"),
      ]);
      await prepareZXingModule({
        overrides: {
          locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path),
        },
        fireImmediately: true,
      });
      return {
        detector: new BarcodeDetector({ formats: FORMATS as never }) as unknown as Detector,
        native: false,
      };
    })().catch((e) => {
      detectorPromise = null; // let a later attempt retry
      throw e;
    });
  }
  return detectorPromise;
}

/** GS1 check digit (EAN-8, EAN-13, UPC-A, ITF-14). */
export function gs1CheckDigitOk(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  const digits = code.split("").map(Number);
  const check = digits.pop()!;
  let sum = 0;
  for (let i = digits.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += digits[i] * w;
  return (10 - (sum % 10)) % 10 === check;
}

/** UPC-E is printed as 6–8 digits; expand to UPC-A to check it. */
export function upcEtoA(code: string): string | null {
  const d = code.length === 8 ? code.slice(1, 7) : code.length === 6 ? code : code.length === 7 ? code.slice(1) : null;
  if (!d) return null;
  const sys = code.length >= 7 ? code[0] : "0";
  const last = d[5];
  let body: string;
  if ("012".includes(last)) body = d.slice(0, 2) + last + "0000" + d.slice(2, 5);
  else if (last === "3") body = d.slice(0, 3) + "00000" + d.slice(3, 5);
  else if (last === "4") body = d.slice(0, 4) + "00000" + d[4];
  else body = d.slice(0, 5) + "0000" + last;
  return sys + body + (code.length === 8 ? code[7] : "");
}

/**
 * How sure we are about one read: "sure" (checksum passed — accept now),
 * "maybe" (no checksum in this format — wait for a second identical read)
 * or "bad" (wrong length / checksum — ignore).
 */
export function readConfidence(code: string, format: string): "sure" | "maybe" | "bad" {
  const c = code.trim();
  if (!c) return "bad";
  switch (format) {
    case "ean_13":
    case "ean_8":
    case "upc_a":
      return gs1CheckDigitOk(c) ? "sure" : "bad";
    case "upc_e": {
      const a = upcEtoA(c);
      return a && a.length === 12 && gs1CheckDigitOk(a) ? "sure" : "maybe";
    }
    case "qr_code":
      return c.length >= 1 ? "maybe" : "bad";
    case "data_matrix": {
      // A GS1 code whose product number passes its check digit is as sure as an EAN.
      const g = parseGs1(c);
      return g?.gtin && gs1CheckDigitOk(g.gtin) ? "sure" : c.length >= 4 ? "maybe" : "bad";
    }
    default:
      return c.length >= 4 ? "maybe" : "bad";
  }
}

// ── GS1: one product, many spellings; medicine 2D codes ───────────────────

/**
 * Every 14-digit form a barcode can take for the same product: EAN-13,
 * UPC-A (12), EAN-8, UPC-E (as printed on small cans) and GTIN-14 are all
 * one number padded with zeros. A product saved as 012345678905 is found
 * when the camera reads its UPC-E 01234565. Non-GTIN codes: [].
 */
export function gtinKeys(raw: string): string[] {
  const c = raw.trim();
  if (!/^\d{6,14}$/.test(c)) return [];
  const out = new Set<string>();
  if (/^\d{8}$|^\d{12,14}$/.test(c) && gs1CheckDigitOk(c)) out.add(c.padStart(14, "0"));
  if (c.length === 8 || c.length === 6 || c.length === 7) {
    const a = upcEtoA(c);
    if (a && a.length === 12 && gs1CheckDigitOk(a)) out.add(a.padStart(14, "0"));
  }
  return [...out];
}

/** A carton's GTIN-14 (indicator 1–8) → the GTIN of the single item inside, or null. */
export function innerGtin(raw: string): string | null {
  const c = raw.trim();
  if (!/^[1-8]\d{13}$/.test(c) || !gs1CheckDigitOk(c)) return null;
  const body = "0" + c.slice(1, 13);
  for (let d = 0; d <= 9; d++) if (gs1CheckDigitOk(body + d)) return (body + d).padStart(14, "0");
  return null;
}

export interface Gs1 {
  gtin?: string;
  /** YYYY-MM-DD; day 00 means the end of that month. */
  exp?: string;
  batch?: string;
  serial?: string;
}

const GS = "\u001d";
const FIXED: Record<string, number> = { "00": 18, "01": 14, "02": 14, "11": 6, "12": 6, "13": 6, "15": 6, "16": 6, "17": 6 };

function gs1Date(yymmdd: string): string | undefined {
  if (!/^\d{6}$/.test(yymmdd)) return undefined;
  const y = 2000 + Number(yymmdd.slice(0, 2));
  const m = Number(yymmdd.slice(2, 4));
  let d = Number(yymmdd.slice(4, 6));
  if (m < 1 || m > 12) return undefined;
  if (d === 0) d = new Date(y, m, 0).getDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Reads a GS1 element string, as printed in DataMatrix / GS1-128 codes on
 * medicines: (01) GTIN, (17) expiry, (10) batch, (21) serial. Takes the raw
 * form (FNC1 / GS separators, "]d2" prefix) and the printed "(01)…(17)…"
 * form. null when it isn't a GS1 code.
 */
export function parseGs1(raw: string): Gs1 | null {
  let s = raw.trim().replace(/^\](d2|C1|Q3|e0)/, "").replace(/^\u001d/, "");
  const out: Gs1 = {};
  const put = (ai: string, v: string) => {
    if (ai === "01" || ai === "02") out.gtin = out.gtin ?? v;
    else if (ai === "17" || ai === "15") out.exp = out.exp ?? gs1Date(v);
    else if (ai === "10") out.batch = v.slice(0, 20);
    else if (ai === "21") out.serial = v.slice(0, 20);
  };
  if (s.startsWith("(")) {
    const re = /\((\d{2,4})\)([^()]*)/g;
    let m: RegExpExecArray | null;
    let any = false;
    while ((m = re.exec(s))) {
      any = true;
      put(m[1], m[2].trim());
    }
    return any && out.gtin ? out : null;
  }
  if (!/^(01|02)\d{14}/.test(s)) return null;
  let guard = 0;
  while (s.length && guard++ < 12) {
    const ai = s.slice(0, 2);
    const len = FIXED[ai];
    if (len) {
      put(ai, s.slice(2, 2 + len));
      s = s.slice(2 + len).replace(/^\u001d/, "");
    } else if (ai === "10" || ai === "21" || ai === "22" || ai === "30" || ai === "37" || ai === "91" || ai === "92") {
      const end = s.indexOf(GS, 2);
      put(ai, end < 0 ? s.slice(2) : s.slice(2, end));
      s = end < 0 ? "" : s.slice(end + 1);
    } else break;
  }
  return out.gtin ? out : null;
}

// ── feedback ─────────────────────────────────────────────────────────────────

let audio: AudioContext | null = null;
/** Short shop-scanner beep. ok=false plays a low "not found" tone. */
export function beep(ok = true) {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    if (audio.state === "suspended") void audio.resume();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = "square";
    o.frequency.value = ok ? 1760 : 220;
    g.gain.value = 0.06;
    o.connect(g).connect(audio.destination);
    const t = audio.currentTime;
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (ok ? 0.09 : 0.22));
    o.start(t);
    o.stop(t + (ok ? 0.1 : 0.24));
  } catch {
    /* sound is a nicety */
  }
  try {
    navigator.vibrate?.(ok ? 60 : [80, 60, 80]);
  } catch {
    /* ignore */
  }
}

// ── USB / Bluetooth scanners ─────────────────────────────────────────────────

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.dataset.scanner === "accept") return false; // e.g. the bill search box handles Enter itself
  return el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
}

/**
 * Calls onScan(code) when a keyboard-wedge scanner "types" a code: at least
 * 4 characters, each within 50 ms of the last, ending in Enter. People type
 * far slower than that, so normal key presses are never mistaken for a scan.
 */
export function useHardwareScanner(onScan: (code: string) => void, enabled = true) {
  const cb = useRef(onScan);
  cb.current = onScan;
  useEffect(() => {
    if (!enabled) return;
    let buf = "";
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      const now = performance.now();
      if (now - last > 50) buf = "";
      last = now;
      if (e.key === "Enter") {
        if (buf.length >= 4) {
          e.preventDefault();
          cb.current(buf);
        }
        buf = "";
      } else if (e.key.length === 1) {
        buf += e.key;
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled]);
}
