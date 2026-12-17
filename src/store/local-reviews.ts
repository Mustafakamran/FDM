import { create } from "zustand";
import { loadJson, saveJson } from "../lib/persisted";
import { useReview } from "./review";

/** A file on this computer that was opened for review. */
export interface LocalReviewFile {
  path: string;
  name: string;
  /** Bytes when last opened - used to recognise the same file after it moved. */
  size: number;
  /** Last modified (ms since epoch), 0 when unknown. */
  modified: number;
  openedAt: number;
}

const KEY = "local_reviews_v1";
export const fileNameOf = (path: string) => path.split(/[\\/]/).pop() || path;

type Files = Record<string, LocalReviewFile>;
type Info = { size: number; modified: number };

interface LocalReviewsState {
  files: Files;
  /** Remember a file as opened just now. */
  record: (path: string, info: Info) => void;
  /** Point an entry at the file's new place. */
  move: (from: string, to: string, info: Info) => void;
  /** Forget a file and its notes (the footage itself is never touched). */
  remove: (path: string) => void;
}

/**
 * The library behind the Local reviews screen: which files on this computer have been reviewed.
 * Notes and status stay in the review store under the "local" account, keyed by the full path.
 */
export const useLocalReviews = create<LocalReviewsState>((set) => {
  const save = (files: Files) => {
    saveJson(KEY, files);
    return { files };
  };
  return {
    files: loadJson<Files>(KEY, {}),
    record: (path, info) => set((s) => save({ ...s.files, [path]: { path, name: fileNameOf(path), ...info, openedAt: Date.now() } })),
    move: (from, to, info) =>
      set((s) => {
        const { [from]: old, ...rest } = s.files;
        const openedAt = Math.max(old?.openedAt ?? 0, rest[to]?.openedAt ?? 0);
        return save({ ...rest, [to]: { path: to, name: fileNameOf(to), ...info, openedAt } });
      }),
    remove: (path) => {
      useReview.getState().removeFile("local", path);
      set((s) => {
        const { [path]: _gone, ...rest } = s.files;
        return save(rest);
      });
    },
  };
});
