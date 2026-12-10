import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

export const isNativeApp = Capacitor.isNativePlatform();

/**
 * Saves a text file for the user. In the browser this triggers a download; in the Android app,
 * where download links do nothing, it opens the share sheet so the file can go to Drive, Files, email, etc.
 */
export async function saveTextFile(filename: string, text: string, mimeType = "application/json"): Promise<void> {
  if (!isNativeApp) {
    const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return;
  }
  const { uri } = await Filesystem.writeFile({
    path: filename,
    data: text,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  });
  try {
    await Share.share({ title: filename, files: [uri], dialogTitle: "Save or send file" });
  } catch (e) {
    // Closing the share sheet without choosing a target isn't an error.
    if (!/cancel/i.test(e instanceof Error ? e.message : String(e))) throw e;
  }
}
