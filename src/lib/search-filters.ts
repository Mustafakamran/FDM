import { fileKind } from "./file-types";
import type { GlobalHit } from "../store/global-search";

export type KindFilter = "all" | "folder" | "video" | "image" | "audio" | "document" | "archive";
export type ModifiedFilter = "any" | "today" | "7d" | "30d" | "year";

/** Narrowing for search results: which drives, what kind of item, and how recently changed. */
export interface SearchFilters {
  /** Account ids to keep; empty = every drive. */
  accounts: string[];
  kind: KindFilter;
  modified: ModifiedFilter;
}

export const NO_FILTERS: SearchFilters = { accounts: [], kind: "all", modified: "any" };

export const KIND_LABEL: Record<KindFilter, string> = {
  all: "Any type",
  folder: "Folders",
  video: "Videos",
  image: "Images",
  audio: "Audio",
  document: "Documents",
  archive: "Archives",
};

export const MODIFIED_LABEL: Record<ModifiedFilter, string> = {
  any: "Any time",
  today: "Today",
  "7d": "Past 7 days",
  "30d": "Past 30 days",
  year: "This year",
};

function kindOf(h: GlobalHit): KindFilter | "other" {
  if (h.IsDir) return "folder";
  const k = fileKind(h.Name);
  if (k === "video" || k === "image" || k === "audio" || k === "archive") return k;
  if (k === "pdf" || k === "doc" || k === "sheet" || k === "slides") return "document";
  return "other";
}

function since(m: ModifiedFilter, now: Date): number {
  const d = new Date(now);
  if (m === "today") {
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  if (m === "year") return new Date(now.getFullYear(), 0, 1).getTime();
  return now.getTime() - (m === "7d" ? 7 : 30) * 86_400_000;
}

export function applySearchFilters(hits: GlobalHit[], f: SearchFilters, now: Date = new Date()): GlobalHit[] {
  const from = f.modified === "any" ? 0 : since(f.modified, now);
  return hits.filter((h) => {
    if (f.accounts.length && !f.accounts.includes(h.AccountId ?? "")) return false;
    if (f.kind !== "all" && kindOf(h) !== f.kind) return false;
    if (from) {
      const t = Date.parse(h.ModTime || "");
      if (!Number.isFinite(t) || t < from) return false;
    }
    return true;
  });
}

export function activeFilterCount(f: SearchFilters): number {
  return (f.accounts.length ? 1 : 0) + (f.kind !== "all" ? 1 : 0) + (f.modified !== "any" ? 1 : 0);
}
