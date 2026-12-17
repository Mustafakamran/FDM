import { create } from "zustand";
import { useToasts } from "./toast";
import { loadJson, saveJson } from "../lib/persisted";
import type { Mark, Point } from "../lib/frame-marks";

export interface ReviewComment {
  id: string;
  /** Video timestamp in seconds. */
  time: number;
  text: string;
  createdAt: number;
  /** Drawn on the frame at `time` - shown in the player and on the frame in the PDF. */
  shapes?: Mark[];
  /** A spot on the frame this note is about - player only. */
  pin?: Point;
}
/** What a note says; one that's only a drawing says so. */
export const noteText = (c: Pick<ReviewComment, "text">) => c.text || "See the marks on the frame";
export type ReviewStatus = "in_progress" | "reviewed";
export interface FileReview {
  status: ReviewStatus;
  comments: ReviewComment[];
  /** The Notion card this video was linked to. */
  project?: LinkedProject;
  /** The last time it was sent to that card. */
  sent?: { at: number; kind: "revisions" | "approved" };
}
export interface LinkedProject {
  id: string;
  name: string;
  client: string;
  url: string;
}

const KEY = "reviews_v1";
export const fileKey = (accountId: string, path: string) => `${accountId}|${path}`;
const EMPTY: FileReview = { status: "in_progress", comments: [] };

const load = () => loadJson<Record<string, FileReview>>(KEY, {});
/** Persist; returns false if the write failed (so callers can revert). */
const persist = (data: Record<string, FileReview>) => saveJson(KEY, data);

let seq = 0;
const cid = () => `c${Date.now()}_${++seq}`;

interface ReviewState {
  byFile: Record<string, FileReview>;
  addComment: (accountId: string, path: string, time: number, text: string, marks?: Pick<ReviewComment, "shapes" | "pin">) => void;
  editComment: (accountId: string, path: string, id: string, text: string) => void;
  removeComment: (accountId: string, path: string, id: string) => void;
  setStatus: (accountId: string, path: string, status: ReviewStatus) => void;
  /** Link the video to a Notion card (undefined unlinks), or note that it was sent. */
  patchFile: (accountId: string, path: string, patch: Pick<FileReview, "project" | "sent">) => void;
  /** A file now lives at `to`: take its notes and status there, joining any already on it. False if it couldn't be saved. */
  moveFile: (accountId: string, from: string, to: string) => boolean;
  /** Forget a file's notes and status. */
  removeFile: (accountId: string, path: string) => void;
}

export const useReview = create<ReviewState>((set, get) => ({
  byFile: load(),

  addComment: (accountId, path, time, text, marks) =>
    set((s) => {
      const k = fileKey(accountId, path);
      const cur = s.byFile[k] ?? EMPTY;
      const comments = [...cur.comments, { id: cid(), time, text, createdAt: Date.now(), ...marks }].sort(
        (a, b) => a.time - b.time,
      );
      const next = { ...s.byFile, [k]: { ...cur, comments } };
      persist(next);
      return { byFile: next };
    }),

  editComment: (accountId, path, id, text) =>
    set((s) => {
      const k = fileKey(accountId, path);
      const cur = s.byFile[k];
      if (!cur) return s;
      const next = { ...s.byFile, [k]: { ...cur, comments: cur.comments.map((c) => (c.id === id ? { ...c, text } : c)) } };
      persist(next);
      return { byFile: next };
    }),

  removeComment: (accountId, path, id) =>
    set((s) => {
      const k = fileKey(accountId, path);
      const cur = s.byFile[k];
      if (!cur) return s;
      const next = { ...s.byFile, [k]: { ...cur, comments: cur.comments.filter((c) => c.id !== id) } };
      persist(next);
      return { byFile: next };
    }),

  // Optimistic: mark-reviewed updates the UI immediately, reverting if the write
  // fails so the badge never lies about a status that wasn't saved.
  setStatus: (accountId, path, status) =>
    set((s) => {
      const k = fileKey(accountId, path);
      const cur = s.byFile[k] ?? EMPTY;
      const next = { ...s.byFile, [k]: { ...cur, status } };
      if (!persist(next)) {
        useToasts.getState().push("Couldn't save review status, storage full", "error");
        return s;
      }
      return { byFile: next };
    }),

  patchFile: (accountId, path, patch) =>
    set((s) => {
      const k = fileKey(accountId, path);
      const next = { ...s.byFile, [k]: { ...(s.byFile[k] ?? EMPTY), ...patch } };
      persist(next);
      return { byFile: next };
    }),

  moveFile: (accountId, from, to) => {
    const { [fileKey(accountId, from)]: old, ...rest } = get().byFile;
    if (!old) return true;
    const there = rest[fileKey(accountId, to)];
    const merged: FileReview = there
      ? {
          ...old,
          ...there,
          status: old.status === "reviewed" && there.status === "reviewed" ? "reviewed" : "in_progress",
          comments: [...there.comments, ...old.comments].sort((a, b) => a.time - b.time),
        }
      : old;
    const next = { ...rest, [fileKey(accountId, to)]: merged };
    if (!persist(next)) return false;
    set({ byFile: next });
    return true;
  },

  removeFile: (accountId, path) =>
    set((s) => {
      const { [fileKey(accountId, path)]: _gone, ...next } = s.byFile;
      persist(next);
      return { byFile: next };
    }),
}));
