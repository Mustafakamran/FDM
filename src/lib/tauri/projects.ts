import { invoke } from "@tauri-apps/api/core";

/** camelCase mirror of the Rust `NotionProject` (src-tauri/src/notion.rs). */
export interface NotionProject {
  id: string;
  name: string;
  client: string;
  rawLinks: string[];
  briefLinks: string[];
  accountManagerIds: string[];
  accountManagerNames: string[];
  assigneeIds: string[];
  progress: string;
  hardDrives: string[];
  sizeGb: number | null;
  date: string | null;
  url: string;
}

export type WriteOutcome = { outcome: "Updated" } | { outcome: "Skipped"; current: string };

/** Pull the 32-hex Notion id out of a database URL / slug / dashed UUID. */
export function parseNotionId(input: string): string | null {
  const flat = input.trim().replace(/[?#].*$/, "").replace(/-/g, "");
  const m = flat.match(/[0-9a-fA-F]{32}(?![0-9a-fA-F])/);
  return m ? m[0].toLowerCase() : null;
}

export const notionListProjects = (dbId: string) => invoke<NotionProject[]>("notion_list_projects", { databaseId: dbId });
export const notionCommentLinks = (pageId: string, authorIds: string[]) => invoke<string[]>("notion_comment_links", { pageId, authorIds });
export const notionSetProgress = (pageId: string, from: string, to: string) => invoke<WriteOutcome>("notion_set_progress", { pageId, from, to });
export const notionTest = (dbId: string) => invoke<number>("notion_test", { databaseId: dbId });
