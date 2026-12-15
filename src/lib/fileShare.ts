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

export async function saveTextFile(filename: string, text: string, mime = "application/json"): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    downloadText(filename, text, mime);
    return;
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
  try {
    written = await write(Directory.Documents);
  } catch {
    written = await write(Directory.Cache);
  }
  try {
    await Share.share({ title: filename, files: [written.uri], dialogTitle: "Backup save karein" });
  } catch (err) {
    // User closed the share sheet — the file is still saved in Documents.
    if (!/cancel/i.test(String((err as Error)?.message ?? err))) throw err;
  }
}
