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

/** Finished video uploads whose best-matching card is this one, newest first. Pure. */
export function uploadsFor(p: NotionProject, uploads: HistoryEntry[], all: NotionProject[]): RenderUpload[] {
  return uploads
    .filter((u) => u.status === "success" && isVideo(u.name))
    .map((u) => {
      const dir = u.dest.replace(/^\/+|\/+$/g, "");
      return { name: u.name, accountId: u.accountId, path: dir ? `${dir}/${u.name}` : u.name, at: u.at, size: u.size };
    })
    .filter((u) => {
      const top = matchProjects(u.path, all, 1)[0];
      return !!top && top.project.id === p.id && top.score >= SURE;
    })
    .sort((a, b) => b.at - a.at);
}
