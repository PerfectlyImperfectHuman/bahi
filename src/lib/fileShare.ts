/**
 * fileShare.ts — save a backup file in a way that works everywhere.
 *
 * In a browser an <a download> link works. Inside the Android app (Capacitor
 * WebView) it silently does nothing, so shopkeepers thought they had a backup
 * when they did not. On native we write the file (Documents, else app cache)
 * and open the share sheet so it can be sent to WhatsApp / Gmail / Drive.
 */
import { Capacitor } from "@capacitor/core";
import { downloadText } from "./utils";

/**
 * - "downloaded": browser download started
 * - "shared":     sent through the share sheet
 * - "saved":      share cancelled, but the file is in the phone's Documents
 * - "cancelled":  share cancelled and the file only exists in the app's
 *                 private cache — the user has NO reachable copy
 */
export type SaveResult = "downloaded" | "shared" | "saved" | "cancelled";

export async function saveTextFile(filename: string, text: string, mime = "application/json"): Promise<SaveResult> {
  if (!Capacitor.isNativePlatform()) {
    downloadText(filename, text, mime);
    return "downloaded";
  }
  const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
    import("@capacitor/filesystem"),
    import("@capacitor/share"),
  ]);
  const write = (directory: (typeof Directory)[keyof typeof Directory]) =>
    Filesystem.writeFile({ path: filename, data: text, directory, encoding: Encoding.UTF8, recursive: true });
  // Documents keeps a copy on the phone; older Android versions need a storage
  // permission for it, so fall back to the app cache (always allowed). Either
  // way the share sheet lets the user send it off the phone.
  let written;
  let inDocuments = true;
  try {
    written = await write(Directory.Documents);
  } catch {
    inDocuments = false;
    written = await write(Directory.Cache);
  }
  try {
    await Share.share({ title: filename, files: [written.uri], dialogTitle: "Backup save karein" });
    return "shared";
  } catch (err) {
    if (!/cancel/i.test(String((err as Error)?.message ?? err))) throw err;
    return inDocuments ? "saved" : "cancelled";
  }
}

/** True when the user ended up with a copy they can reach. */
export const isKept = (r: SaveResult) => r !== "cancelled";
