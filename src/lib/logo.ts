/**
 * logo.ts — the shop's logo for bills (Advanced and Pro).
 *
 * A picked photo is shrunk to fit 384 × 160 dots (a 58 mm printer's full
 * width) and turned into pure black and white with error diffusion, so it
 * prints sharp on a thermal printer and stays a few KB in the settings.
 */
export const LOGO_MAX_W = 384;
export const LOGO_MAX_H = 160;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error("Not a picture"));
    img.src = src;
  });
}

/** Floyd–Steinberg: grey levels (0 black … 255 white) to black (true) / white dots. */
export function dither(grey: Float32Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const g = grey.slice();
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const old = g[i];
      const black = old < 128;
      out[i] = black ? 1 : 0;
      const err = old - (black ? 0 : 255);
      if (x + 1 < w) g[i + 1] += (err * 7) / 16;
      if (y + 1 < h) {
        if (x > 0) g[i + w - 1] += (err * 3) / 16;
        g[i + w] += (err * 5) / 16;
        if (x + 1 < w) g[i + w + 1] += err / 16;
      }
    }
  return out;
}

/** A picked file → a small black-and-white PNG (data URL). */
export async function makeLogo(file: Blob): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, LOGO_MAX_W / img.naturalWidth, LOGO_MAX_H / img.naturalHeight);
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff"; // a see-through background prints as paper
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h);
    const grey = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) grey[i] = 0.299 * px.data[i * 4] + 0.587 * px.data[i * 4 + 1] + 0.114 * px.data[i * 4 + 2];
    const bits = dither(grey, w, h);
    for (let i = 0; i < w * h; i++) {
      const v = bits[i] ? 0 : 255;
      px.data[i * 4] = px.data[i * 4 + 1] = px.data[i * 4 + 2] = v;
      px.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(px, 0, 0);
    return c.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

const cache = new Map<string, HTMLImageElement>();

/** Decode a logo once, so a receipt can be drawn without waiting. */
export async function preloadLogo(src: string | undefined): Promise<void> {
  if (!src || cache.has(src)) return;
  try {
    cache.set(src, await loadImage(src));
  } catch {
    /* a broken logo is simply left off */
  }
}

/** The decoded logo, if preloaded. */
export const loadedLogo = (src: string | undefined): HTMLImageElement | undefined => (src ? cache.get(src) : undefined);
