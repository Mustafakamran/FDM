import { writeText } from "@tauri-apps/plugin-clipboard-manager";

/**
 * Copy text. Goes through the app's clipboard (works any time - e.g. once a share link comes
 * back from Google), falling back to the web clipboard (needs a fresh click) when the app's
 * isn't there, e.g. an interface update running on an older app.
 */
export async function copyText(text: string): Promise<void> {
  try {
    await writeText(text);
  } catch {
    await navigator.clipboard.writeText(text);
  }
}
