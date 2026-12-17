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
}
export interface Detector {
  detect(source: CanvasImageSource): Promise<Detected[]>;
}

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "code_93", "itf", "codabar", "qr_code"];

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
function upcEtoA(code: string): string | null {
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
    default:
      return c.length >= 4 ? "maybe" : "bad";
  }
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
