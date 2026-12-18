import type { ExtDrive, NotionProject } from "../tauri/projects";
import { entryActive, nextAction, type Action, type Presence } from "./flow";
import { projectStage, type LedgerEntry } from "./pipeline";

/** Where a project is, as one stage, in the order the work goes. */
export type Stage = "download" | "fdm" | "on-drive" | "editor" | "review" | "revision" | "approved" | "finished";

const BY_STATUS: Record<string, Stage> = {
  "not downloaded": "download",
  downloaded: "on-drive",
  copied: "on-drive",
  copying: "on-drive",
  done: "review",
  "first done": "review",
  "in revision": "revision",
  approved: "approved",
  delivered: "finished",
  success: "finished",
};

/** The Notion status as a stage. Anything FDM doesn't know (a custom status) is with the editor. */
export function stageOfStatus(progress: string): Stage {
  return BY_STATUS[progress.trim().toLowerCase().replace(/\s+/g, " ")] ?? "editor";
}

export interface ProjectState {
  stage: Stage;
  action: Action;
  /** Something worth saying that isn't the main action: a download that didn't finish. */
  note?: { kind: "failed" | "late-link"; text: string; retry?: string[] };
}

const NONE: Action = { kind: "none", label: "" };
const PEOPLE: Stage[] = ["editor", "review", "revision", "approved", "finished"];

/**
 * One project's stage and its one action, from Notion, the drives and what FDM is doing, in that
 * order of say: Notion decides how far along the project is; FDM's live work shows while it runs;
 * footage found on the card's drive means there's nothing to download; a download that failed
 * earlier is a note once Notion has moved on. Pure.
 */
export function projectState(
  p: NotionProject,
  entry: LedgerEntry | undefined,
  sources: string[],
  drives: ExtDrive[],
  presence: Presence[],
  opts: { commentsKnown?: boolean } = {},
): ProjectState {
  const run = projectStage(entry);
  if (run === "cloud-pending" || run === "downloading" || run === "copying") {
    return { stage: "fdm", action: nextAction(p, entry, sources, drives, opts) };
  }

  const status = stageOfStatus(p.progress);
  if (PEOPLE.includes(status)) {
    const retry = entry?.sources.filter((s) => s.status === "failed" || s.status === "todo").map((s) => s.url) ?? [];
    return retry.length && entry?.sources.some((s) => s.status === "failed")
      ? { stage: status, action: NONE, note: { kind: "failed", text: "Last download didn't finish", retry } }
      : { stage: status, action: NONE };
  }

  const found = presence.find((x) => x.state === "on");
  if (found && !entryActive(entry)) return { stage: "on-drive", action: { kind: "on-drive", label: `On ${found.drive}`, drives: [found.drive] } };

  if (status === "on-drive" && !entryActive(entry)) return { stage: "on-drive", action: nextAction(p, entry, sources, drives, opts) };
  if (entryActive(entry)) return { stage: "fdm", action: nextAction(p, entry, sources, drives, opts) };
  return { stage: "download", action: nextAction(p, entry, sources, drives, opts) };
}
