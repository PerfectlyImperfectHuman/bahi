/**
 * bt.ts — send ESC/POS bytes straight to a Bluetooth thermal printer.
 *
 * Three ways in, picked by where Bahi runs:
 *  - Android app, classic Bluetooth (most 58/80 mm shop printers): our own
 *    BahiPrinter plugin opens an SPP (serial) socket to a paired printer.
 *  - Android app, Bluetooth LE printers: @capacitor-community/bluetooth-le.
 *  - Chrome (web, Android or computer): Web Bluetooth, BLE printers only.
 * The chosen printer is remembered on this phone only.
 */
import { Capacitor, registerPlugin } from "@capacitor/core";
import { chunks, rasterJob, drawerPulse, packBits, toBase64, type PaperWidth } from "./escpos";

export type PrinterKind = "spp" | "ble" | "web-ble";
export interface SavedPrinter {
  kind: PrinterKind;
  /** MAC address (Android) or Web Bluetooth device id. */
  id: string;
  name: string;
}
export interface PrintPrefs {
  printer?: SavedPrinter;
  /** Print each bill by itself as soon as it is saved. */
  auto?: boolean;
  cut?: boolean;
  drawer?: boolean;
}

const KEY = "bahi:printer";
export function getPrintPrefs(): PrintPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}") as PrintPrefs;
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
export function setPrintPrefs(patch: Partial<PrintPrefs>): PrintPrefs {
  const next = { ...getPrintPrefs(), ...patch };
  if (!next.printer) delete next.printer;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode: works for this session only */
  }
  window.dispatchEvent(new Event("bahi:printer"));
  return next;
}

/** Services that thermal printers use for their "write" characteristic. */
export const PRINTER_SERVICES = [
  "000018f0-0000-1000-8000-00805f9b34fb",
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "0000fee7-0000-1000-8000-00805f9b34fb",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
];

export class PrintError extends Error {
  constructor(public code: "unsupported" | "cancelled" | "not_found" | "denied" | "off" | "failed" | "partial", msg?: string) {
    super(msg ?? code);
  }
}

const native = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── Classic Bluetooth (our Android plugin) ─────────────────────────────────
interface PairedDevice {
  name: string;
  address: string;
  /** "classic" | "le" | "dual" | "unknown" */
  type: string;
  /** True when Android lists it as an imaging/printer device. */
  printer: boolean;
}
interface BahiPrinterPlugin {
  listPaired(): Promise<{ devices: PairedDevice[]; enabled: boolean }>;
  print(opts: { address: string; data: string }): Promise<void>;
  disconnect(): Promise<void>;
}
const BahiPrinter = registerPlugin<BahiPrinterPlugin>("BahiPrinter");

export function canClassic(): boolean {
  return native();
}
export function canBle(): boolean {
  return native() || !!webBt();
}

/** Printers already paired in the phone's Bluetooth settings (Android app). */
export async function pairedPrinters(): Promise<PairedDevice[]> {
  try {
    const { devices, enabled } = await BahiPrinter.listPaired();
    if (!enabled) throw new PrintError("off");
    // Printers first, then everything else (many printers report no class).
    return devices.filter((d) => d.type !== "le").sort((a, b) => Number(b.printer) - Number(a.printer) || a.name.localeCompare(b.name));
  } catch (e) {
    throw asPrintError(e);
  }
}

// ── Bluetooth LE (plugin on Android, Web Bluetooth in Chrome) ──────────────
type BleLib = typeof import("@capacitor-community/bluetooth-le");
let ble: BleLib | null = null;
async function bleLib(): Promise<BleLib> {
  if (!ble) {
    ble = await import("@capacitor-community/bluetooth-le");
    await ble.BleClient.initialize({ androidNeverForLocation: true });
  }
  return ble;
}

/** Shows the phone's device picker and returns the chosen BLE printer. */
export async function pickBlePrinter(): Promise<SavedPrinter> {
  try {
    if (native()) {
      const { BleClient } = await bleLib();
      const d = await BleClient.requestDevice({ optionalServices: PRINTER_SERVICES });
      return { kind: "ble", id: d.deviceId, name: d.name || d.deviceId };
    }
    const bt = webBt();
    if (!bt) throw new PrintError("unsupported");
    const d = await bt.requestDevice({ acceptAllDevices: true, optionalServices: PRINTER_SERVICES });
    webDevice = d;
    return { kind: "web-ble", id: d.id, name: d.name || "Printer" };
  } catch (e) {
    throw asPrintError(e);
  }
}

let webDevice: BluetoothDevice | null = null;
const webBt = (): Bluetooth | undefined => (typeof navigator !== "undefined" ? (navigator as Navigator & { bluetooth?: Bluetooth }).bluetooth : undefined);

async function sendWebBle(p: SavedPrinter, data: Uint8Array) {
  const bt = webBt();
  if (!bt) throw new PrintError("unsupported");
  if (!webDevice || webDevice.id !== p.id) {
    // Chrome can hand back a printer chosen before, without asking again.
    const getDevices = (bt as Bluetooth & { getDevices?: () => Promise<BluetoothDevice[]> }).getDevices;
    const known = (await getDevices?.call(bt).catch(() => [])) ?? [];
    webDevice = known.find((d) => d.id === p.id) ?? (await bt.requestDevice({ acceptAllDevices: true, optionalServices: PRINTER_SERVICES }));
  }
  const gatt = webDevice.gatt;
  if (!gatt) throw new PrintError("failed");
  const server = gatt.connected ? gatt : await gatt.connect();
  const all: { service: string; char: string; c: BluetoothRemoteGATTCharacteristic }[] = [];
  for (const svc of await server.getPrimaryServices())
    for (const c of await svc.getCharacteristics())
      if (c.properties.writeWithoutResponse || c.properties.write) all.push({ service: svc.uuid, char: c.uuid, c });
  const char = pickWriteTarget(all)?.c ?? null;
  if (!char) throw new PrintError("not_found");
  const noResp = char.properties.writeWithoutResponse;
  let size = 180;
  for (let i = 0; i < data.length; ) {
    const piece = data.subarray(i, i + size);
    try {
      const buf = piece.slice().buffer as ArrayBuffer;
      if (noResp) await char.writeValueWithoutResponse(buf);
      else await char.writeValueWithResponse(buf);
    } catch (e) {
      // A small link (MTU 23) takes 20 bytes at a time.
      if (size > 20) {
        size = 20;
        continue;
      }
      throw e;
    }
    i += piece.length;
    // Without acknowledgements, give the printer's buffer time to drain.
    if (noResp) await sleep(size > 20 ? 18 : 6);
  }
}

// The link stays open for a minute after a job, so the next receipt starts at once.
let bleOpen: { id: string; target: { service: string; char: string; noResp: boolean }; size: number } | null = null;
let bleIdle: ReturnType<typeof setTimeout> | null = null;

async function sendNativeBle(p: SavedPrinter, data: Uint8Array) {
  const { BleClient, ConnectionPriority } = await bleLib();
  if (bleIdle) clearTimeout(bleIdle);
  if (!bleOpen || bleOpen.id !== p.id) {
    if (bleOpen) await BleClient.disconnect(bleOpen.id).catch(() => {});
    bleOpen = null;
    await BleClient.connect(p.id, () => {
      if (bleOpen?.id === p.id) bleOpen = null; // printer switched off: connect afresh next time
    }).catch(async () => {
      await BleClient.disconnect(p.id).catch(() => {});
      await BleClient.connect(p.id);
    });
    // A faster link (Android): shorter gaps between packets.
    await BleClient.requestConnectionPriority(p.id, ConnectionPriority.CONNECTION_PRIORITY_HIGH).catch(() => {});
    const services = await BleClient.getServices(p.id);
    const all = services.flatMap((s) =>
      s.characteristics
        .filter((c) => c.properties.writeWithoutResponse || c.properties.write)
        .map((c) => ({ service: s.uuid, char: c.uuid, noResp: !!c.properties.writeWithoutResponse })),
    );
    const target = pickWriteTarget(all);
    if (!target) throw new PrintError("not_found");
    const mtu = await BleClient.getMtu(p.id).catch(() => 23);
    bleOpen = { id: p.id, target: { service: target.service, char: target.char, noResp: target.noResp }, size: Math.max(20, Math.min(mtu - 3, 512)) };
  }
  const { target, size } = bleOpen;
  let sent = 0;
  try {
    // Pace by how fast the printer's paper moves, not a fixed wait per packet: a cheap
    // printer drains roughly 12 KB a second; keep at most a small burst ahead of it.
    const start = performance.now();
    for (const piece of chunks(data, size)) {
      const view = new DataView(piece.buffer, piece.byteOffset, piece.byteLength);
      if (target.noResp) await BleClient.writeWithoutResponse(p.id, target.service, target.char, view);
      else await BleClient.write(p.id, target.service, target.char, view);
      sent += piece.length;
      const ahead = sent - ((performance.now() - start) / 1000) * DRAIN_BYTES_PER_S;
      if (target.noResp && ahead > BURST_BYTES) await sleep(((ahead - BURST_BYTES) / DRAIN_BYTES_PER_S) * 1000);
    }
  } catch (e) {
    bleOpen = null;
    await BleClient.disconnect(p.id).catch(() => {});
    throw sent > 0 ? new PrintError("partial", String((e as Error)?.message ?? e)) : e;
  }
  bleIdle = setTimeout(() => {
    const id = bleOpen?.id;
    bleOpen = null;
    if (id) void BleClient.disconnect(id).catch(() => {});
  }, 60_000);
}

const DRAIN_BYTES_PER_S = 12_000;
const BURST_BYTES = 4_096;

/**
 * Which writable channel is the printer's. Some phones list the standard
 * "device name" and "device information" services first, and writing there
 * prints nothing: those are skipped, and the known printer channels come first.
 */
const NOT_PRINTER = ["00001800-", "00001801-", "0000180a-"];
const KNOWN_WRITE = ["00002af1-", "0000ff02-", "0000ffe1-", "bef8d6c9-", "49535343-8841-", "49535343-1e4d-"];
export function pickWriteTarget<T extends { service: string; char: string }>(list: T[]): T | undefined {
  const low = (s: string) => s.toLowerCase();
  const usable = list.filter((x) => !NOT_PRINTER.some((n) => low(x.service).startsWith(n)));
  const rank = (x: T) => {
    const k = KNOWN_WRITE.findIndex((n) => low(x.char).startsWith(n));
    if (k >= 0) return k;
    const s = PRINTER_SERVICES.findIndex((n) => low(n) === low(x.service));
    return s >= 0 ? 10 + s : 100;
  };
  return [...usable].sort((a, b) => rank(a) - rank(b))[0];
}

/** Sends raw bytes to the printer, whichever way it is connected. Jobs go one at a time. */
let queue: Promise<unknown> = Promise.resolve();
export function sendBytes(p: SavedPrinter, data: Uint8Array): Promise<void> {
  // Two quick taps on Print (or auto-print + Print) must not mix their bytes on one link.
  const job = queue.then(
    () => doSend(p, data),
    () => doSend(p, data),
  );
  queue = job.catch(() => {});
  return job;
}
async function doSend(p: SavedPrinter, data: Uint8Array): Promise<void> {
  try {
    if (p.kind === "spp") {
      if (!native()) throw new PrintError("unsupported");
      await BahiPrinter.print({ address: p.id, data: toBase64(data) });
    } else if (p.kind === "ble") {
      if (!native()) throw new PrintError("unsupported");
      await sendNativeBle(p, data);
    } else await sendWebBle(p, data);
  } catch (e) {
    throw asPrintError(e);
  }
}

/** Prints a drawn canvas (receipt or test page) on the saved printer. */
export async function printCanvas(canvas: HTMLCanvasElement, p: SavedPrinter, opts: { cut?: boolean; drawer?: boolean }): Promise<void> {
  const img = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  const bits = packBits(img.data, canvas.width, canvas.height);
  await sendBytes(p, rasterJob(bits, canvas.width, canvas.height, { cut: opts.cut, drawer: opts.drawer, feed: 4 }));
}

export async function openDrawer(p: SavedPrinter): Promise<void> {
  await sendBytes(p, drawerPulse());
}

function asPrintError(e: unknown): PrintError {
  if (e instanceof PrintError) return e;
  const msg = String((e as { message?: string })?.message ?? e);
  if ((e as { code?: string })?.code === "partial" || /part way/i.test(msg)) return new PrintError("partial", msg);
  if (/cancel|chooser|User cancelled|NotFoundError/i.test(msg)) return new PrintError("cancelled", msg);
  if (/permission|denied|NotAllowed|SecurityError/i.test(msg)) return new PrintError("denied", msg);
  if (/disabled|turned off|not enabled|adapter/i.test(msg)) return new PrintError("off", msg);
  if (/not supported|unavailable|NotSupported/i.test(msg)) return new PrintError("unsupported", msg);
  return new PrintError("failed", msg);
}

export type { PaperWidth };
