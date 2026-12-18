import type { NotionProject } from "../tauri/projects";
import type { FileReview } from "../../store/review";
import type { HistoryEntry } from "../../store/history";
import { isVideo } from "../review";
import { matchProjects } from "./review-match";

/** The last review sent to a project's Notion card, from any file linked to it. */
export interface ReviewEvent {
  kind: "revisions" | "approved";
  at: number;
  file: string;
  accountId: string;
  path: string;
}

/** Reviews are stored per file as "accountId|path". */
export function lastReview(projectId: string, byFile: Record<string, FileReview>): ReviewEvent | null {
  let best: ReviewEvent | null = null;
  for (const [key, r] of Object.entries(byFile)) {
    if (r.project?.id !== projectId || !r.sent) continue;
    if (best && best.at >= r.sent.at) continue;
    const bar = key.indexOf("|");
    const path = key.slice(bar + 1);
    best = { kind: r.sent.kind, at: r.sent.at, file: path.split(/[\\/]/).pop() ?? path, accountId: key.slice(0, bar), path };
  }
  return best;
}

/** A render uploaded through FDM. */
export interface RenderUpload {
  name: string;
  accountId: string;
  path: string;
  at: number;
  size: number;
}

/** Only a clear match counts: the couple's names in the file or folder (see matchProjects). */
const SURE = 100;

/**
 * Finished video uploads by the card they best match, newest first. Each upload is matched once,
 * so this is what a whole page of rows should use. Pure.
 */
export function uploadsByProject(uploads: HistoryEntry[], all: NotionProject[]): Map<string, RenderUpload[]> {
  const out = new Map<string, RenderUpload[]>();
  for (const u of [...uploads].sort((a, b) => b.at - a.at)) {
    if (u.status !== "success" || !isVideo(u.name)) continue;
    const dir = u.dest.replace(/^\/+|\/+$/g, "");
    const path = dir ? `${dir}/${u.name}` : u.name;
    const top = matchProjects(path, all, 1)[0];
    if (!top || top.score < SURE) continue;
    const list = out.get(top.project.id) ?? [];
    list.push({ name: u.name, accountId: u.accountId, path, at: u.at, size: u.size });
    out.set(top.project.id, list);
  }
  return out;
}

/** One card's uploads (see uploadsByProject). */
export function uploadsFor(p: NotionProject, uploads: HistoryEntry[], all: NotionProject[]): RenderUpload[] {
  return uploadsByProject(uploads, all).get(p.id) ?? [];
}
