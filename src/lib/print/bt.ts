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
  constructor(public code: "unsupported" | "cancelled" | "not_found" | "denied" | "off" | "failed", msg?: string) {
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
  let char: BluetoothRemoteGATTCharacteristic | null = null;
  for (const svc of await server.getPrimaryServices()) {
    for (const c of await svc.getCharacteristics()) {
      if (c.properties.writeWithoutResponse || c.properties.write) {
        char = c;
        break;
      }
    }
    if (char) break;
  }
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

async function sendNativeBle(p: SavedPrinter, data: Uint8Array) {
  const { BleClient } = await bleLib();
  await BleClient.connect(p.id).catch(async () => {
    await BleClient.disconnect(p.id).catch(() => {});
    await BleClient.connect(p.id);
  });
  try {
    const services = await BleClient.getServices(p.id);
    let target: { service: string; char: string; noResp: boolean } | null = null;
    for (const s of services) {
      for (const c of s.characteristics) {
        if (c.properties.writeWithoutResponse || c.properties.write) {
          target = { service: s.uuid, char: c.uuid, noResp: !!c.properties.writeWithoutResponse };
          break;
        }
      }
      if (target) break;
    }
    if (!target) throw new PrintError("not_found");
    const mtu = await BleClient.getMtu(p.id).catch(() => 23);
    const size = Math.max(20, Math.min(mtu - 3, 512));
    for (const piece of chunks(data, size)) {
      const view = new DataView(piece.buffer, piece.byteOffset, piece.byteLength);
      if (target.noResp) {
        await BleClient.writeWithoutResponse(p.id, target.service, target.char, view);
        await sleep(12);
      } else await BleClient.write(p.id, target.service, target.char, view);
    }
    await sleep(300);
  } finally {
    await BleClient.disconnect(p.id).catch(() => {});
  }
}

/** Sends raw bytes to the printer, whichever way it is connected. */
export async function sendBytes(p: SavedPrinter, data: Uint8Array): Promise<void> {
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
  if (/cancel|chooser|User cancelled|NotFoundError/i.test(msg)) return new PrintError("cancelled", msg);
  if (/permission|denied|NotAllowed|SecurityError/i.test(msg)) return new PrintError("denied", msg);
  if (/disabled|turned off|not enabled|adapter/i.test(msg)) return new PrintError("off", msg);
  if (/not supported|unavailable|NotSupported/i.test(msg)) return new PrintError("unsupported", msg);
  return new PrintError("failed", msg);
}

export type { PaperWidth };
