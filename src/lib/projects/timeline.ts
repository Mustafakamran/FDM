import type { NotionProject } from "../tauri/projects";
import type { Presence } from "./flow";
import { allSourcesDone, type LedgerEntry } from "./pipeline";
import type { RenderUpload, ReviewEvent } from "./activity";

export interface TimelineEvent {
  /** When it happened (ms), when FDM knows. */
  at: number | null;
  text: string;
  /** Where the fact comes from. */
  from: "Notion" | "FDM" | "Drive" | "Review";
}

/**
 * The project's story so far, from every source FDM has: footage downloaded and copied (FDM), found on
 * the drive (Drive), renders uploaded (FDM), reviews sent (Review), and where the card stands (Notion).
 * The footage steps come first, then dated events in time order, then what is true right now. Pure.
 */
export function timelineFor(
  p: NotionProject, entry: LedgerEntry | undefined, presence: Presence[], review: ReviewEvent | null, uploads: RenderUpload[],
): TimelineEvent[] {
  const footage: TimelineEvent[] = [];
  if (entry && allSourcesDone(entry)) footage.push({ at: null, text: "Downloaded", from: "FDM" });
  const copied = Object.entries(entry?.drives ?? {}).filter(([, d]) => d.status === "verified").map(([name]) => name);
  for (const d of copied) footage.push({ at: null, text: `Copied to ${d}`, from: "FDM" });

  const dated: TimelineEvent[] = uploads.map((u) => ({ at: u.at, text: `Render uploaded: ${u.name}`, from: "FDM" as const }));
  if (review) dated.push({ at: review.at, text: review.kind === "approved" ? "Approved" : "Revisions sent", from: "Review" });
  dated.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));

  const now: TimelineEvent[] = presence
    .filter((x) => x.state === "on" && !copied.includes(x.drive))
    .map((x) => ({ at: null, text: `On ${x.drive}`, from: "Drive" as const }));
  if (p.progress.trim()) now.push({ at: null, text: `Notion: ${p.progress.trim()}`, from: "Notion" });

  return [...footage, ...dated, ...now];
}
