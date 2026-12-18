import { pickSave } from "../../store/file-picker";
import { HTTP_ACCOUNT_ID, useTransfers } from "../../store/transfers";
import { itemForUrl } from "../ingest";
import { notionCard } from "../tauri/projects";

const bare = (url: string) => url.split("?")[0];

/**
 * Save a file that's attached to a Notion card: FDM's own window asks where, then it downloads like
 * anything else. Notion's addresses stop working after an hour, so a new one is asked for first.
 * Answers false when the window was closed without choosing.
 */
export async function saveCardFile(cardId: string, file: { name: string; url: string }): Promise<boolean> {
  const name = file.name || "Attachment";
  const to = await pickSave({ title: "Save file", defaultName: name, purpose: "download" });
  if (!to) return false;
  let url = file.url;
  try {
    const card = await notionCard(cardId);
    const now = [...card.comments.flatMap((c) => c.files.map((f) => f.url)), ...card.blocks.map((b) => b.url)].find((u) => u && bare(u) === bare(url));
    url = now ?? url;
  } catch {
    // The address from before may well still work.
  }
  useTransfers.getState().enqueue(HTTP_ACCOUNT_ID, [itemForUrl(url, to.name)], to.dir);
  return true;
}

/** A file kept in Notion itself, not a link to another site (the same places as `is_notion_file` in notion_card.rs). Pure. */
export function inNotion(url: string | undefined): boolean {
  try {
    const { hostname: h, protocol, pathname } = new URL(url ?? "");
    return (
      protocol === "https:" &&
      (h === "prod-files-secure.s3.us-west-2.amazonaws.com" ||
        (h === "s3.us-west-2.amazonaws.com" && pathname.startsWith("/secure.notion-static.com/")) ||
        h === "file.notion.so" || h.endsWith(".notion-static.com") || h.endsWith(".notionusercontent.com"))
    );
  } catch {
    return false;
  }
}
