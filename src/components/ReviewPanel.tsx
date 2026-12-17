import { useEffect, useMemo, useRef, useState } from "react";
import { MessageSquarePlus, Trash2, Check, FileDown, Loader2, Clock, Lock, Unlock, MapPin, Pencil, Shapes, X } from "lucide-react";
import { pickSave } from "../store/file-picker";
import { useApp, type ReviewTarget } from "../store/app";
import { useReview, fileKey, noteText, type FileReview, type ReviewComment } from "../store/review";
import { useReviewDraft } from "../store/review-draft";
import { paintMarks, type Mark } from "../lib/frame-marks";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { useToasts } from "../store/toast";
import { writeBinaryFile } from "../lib/tauri/commands";
import { timecode } from "../lib/review";
import { isTyping, matches } from "../lib/shortcuts";
import { ReviewNotion, type ReviewPdfFile } from "./ReviewNotion";
import type { PdfNote } from "../lib/review-pdf";

const EMPTY_REVIEW: FileReview = { status: "in_progress", comments: [] };

/** A file's review comments, oldest timecode first (the player's markers use the same list). */
export function useReviewComments(accountId: string, path: string) {
  const review = useReview((s) => s.byFile[fileKey(accountId, path)]) ?? EMPTY_REVIEW;
  const comments = useMemo(() => [...review.comments].sort((a, b) => a.time - b.time), [review.comments]);
  return { review, comments };
}

/**
 * The reviewer, as the viewer's right sidebar: timecoded comments (click one to jump there),
 * a composer that stamps the playhead (or a pinned time), Mark reviewed, and Export PDF (each
 * comment with its frame).
 */
export function ReviewPanel({
  accountId,
  target,
  videoRef,
  curTime,
  isVideoFile,
}: {
  accountId: string;
  target: ReviewTarget;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  curTime: number;
  isVideoFile: boolean;
}) {
  const account = useApp((s) => s.accounts.find((a) => a.id === accountId));
  const { review, comments } = useReviewComments(accountId, target.path);
  const addComment = useReview((s) => s.addComment);
  const removeComment = useReview((s) => s.removeComment);
  const setStatus = useReview((s) => s.setStatus);
  const toast = useToasts((s) => s.push);
  const displayLabel = accountLabel(useAccountMeta((s) => s.byId[accountId]?.label), { label: account?.label ?? "" });
  const email = useAccountMeta((s) => s.byId[accountId]?.email);

  const [locked, setLocked] = useState(false);
  const [lockedTime, setLockedTime] = useState(0);
  const [text, setText] = useState("");
  const [exporting, setExporting] = useState(false);
  const marks = useReviewDraft((s) => s.shapes);
  const marksTime = useReviewDraft((s) => s.time);
  const clearMarks = useReviewDraft((s) => s.clearShapes);
  const activeId = useReviewDraft((s) => s.activeId);
  const editComment = useReview((s) => s.editComment);
  const [editing, setEditing] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // A note picked on the timeline or the frame comes into view here.
  useEffect(() => {
    if (activeId) listRef.current?.querySelector(`[data-note="${activeId}"]`)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [activeId]);
  // What's drawn decides the frame; otherwise the pinned time or the playhead.
  const stampTime = marks.length ? marksTime : locked ? lockedTime : curTime;

  function submit() {
    if (!text.trim() && !marks.length) return;
    const t = marks.length ? marksTime : locked ? lockedTime : videoRef.current?.currentTime ?? curTime;
    addComment(accountId, target.path, t, text.trim(), marks.length ? { shapes: marks } : undefined);
    clearMarks();
    useReviewDraft.getState().setTool(null);
    setText("");
  }
  function toggleLock() {
    if (locked) setLocked(false);
    else {
      setLockedTime(videoRef.current?.currentTime ?? curTime);
      setLocked(true);
    }
  }
  function goTo(c: ReviewComment) {
    const v = videoRef.current;
    if (v) {
      v.currentTime = c.time;
      // Something to see on this exact frame: stay on it.
      if (c.pin || c.shapes?.length) v.pause();
      else v.play().catch(() => {});
    }
    useReviewDraft.getState().setActive(c.id);
  }

  // Step through the comments from wherever the video is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dir = matches(e, "review.next") ? 1 : matches(e, "review.prev") ? -1 : 0;
      if (!dir || !comments.length || isTyping(e) || document.querySelector(".dlg-card")) return;
      e.preventDefault();
      const now = videoRef.current?.currentTime ?? curTime;
      const at = comments.findIndex((c) => c.id === useReviewDraft.getState().activeId);
      const next =
        at >= 0 && Math.abs(comments[at].time - now) < 0.05
          ? comments[at + dir]
          : dir > 0
            ? comments.find((c) => c.time > now + 0.05)
            : [...comments].reverse().find((c) => c.time < now - 0.05);
      if (!next) return;
      const v = videoRef.current;
      if (v) {
        v.pause();
        v.currentTime = next.time;
      }
      useReviewDraft.getState().setActive(next.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /** The review PDF, with each note's frame (and what was drawn on it). Leaves the video where it was. */
  async function makePdf(): Promise<ReviewPdfFile> {
    const at = videoRef.current?.currentTime ?? 0;
    videoRef.current?.pause();
    const { buildReviewPdf, pdfAccent } = await import("../lib/review-pdf");
    const video = videoRef.current;
    const canvas = document.createElement("canvas");
    const notes: PdfNote[] = [];
    for (const c of comments) {
      const data = video && isVideoFile ? await grabFrame(video, canvas, c.time, c.shapes) : null;
      notes.push({ time: c.time, text: noteText(c), frame: data ? { data, w: canvas.width, h: canvas.height } : null });
    }
    const accent = pdfAccent(getComputedStyle(document.documentElement).getPropertyValue("--acc"));
    const provider = account?.provider === "dropbox" ? "Dropbox" : account?.provider === "drive" ? "Google Drive" : "";
    const doc = buildReviewPdf({
      fileName: target.name,
      source: [provider, displayLabel].filter(Boolean).join(" · "),
      email: email || undefined,
      status: review.status === "reviewed" ? "reviewed" : "in_progress",
      durationSec: video && Number.isFinite(video.duration) ? video.duration : undefined,
      width: video?.videoWidth || undefined,
      height: video?.videoHeight || undefined,
      notes,
      accent,
      date: new Date(),
    });

    if (video) video.currentTime = at;
    return { base64: bufToBase64(doc.output("arraybuffer")), name: `${target.name.replace(/\.[^.]+$/, "")}, review.pdf`, notes };
  }

  async function exportPdf() {
    setExporting(true);
    try {
      const { base64: b64, name: fname } = await makePdf();
      const choice = await pickSave({ title: "Export review PDF", defaultName: fname, purpose: "export", confirmLabel: "Export" });
      const path = choice ? `${choice.dir}${choice.dir.includes("\\") ? "\\" : "/"}${choice.name}` : null;
      if (path) {
        await writeBinaryFile(path, b64);
        toast("Review PDF exported", "success");
      }
    } catch (e) {
      toast(`Export failed: ${e}`, "error");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 px-4 pb-3">
        {review.status === "reviewed" ? (
          <span className="flex h-[30px] flex-1 items-center justify-center gap-1.5 rounded-[var(--r-ctl)] bg-[var(--accw)] px-3 text-[12px] font-medium text-[var(--acc)]">
            <Check size={13} /> Reviewed
          </span>
        ) : (
          <button
            className="btn h-[30px] flex-1 justify-center px-3 text-[12px]"
            onClick={() => {
              setStatus(accountId, target.path, "reviewed");
              toast("Marked as reviewed", "success");
            }}
          >
            <Check size={14} /> Mark reviewed
          </button>
        )}
        <button className="btn primary h-[30px] flex-1 justify-center px-3 text-[12px]" onClick={() => void exportPdf()} disabled={exporting}>
          {exporting ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />} Export PDF
        </button>
      </div>

      <ReviewNotion accountId={accountId} target={target} notes={comments.length} makePdf={makePdf} />

      <div className="scroll-fade min-h-0 flex-1 overflow-y-auto px-4 pb-2">
        {comments.length === 0 ? (
          <p className="py-6 text-center text-[12.5px] leading-relaxed text-[var(--mut)]">
            Play the video and type a note below - it's stamped with the time automatically. Use the tools on the video to pin a spot or draw on the frame.
          </p>
        ) : (
          <ul ref={listRef} className="flex flex-col gap-1.5">
            {comments.map((c, i) => (
              <li key={c.id} data-note={c.id} className={`group rounded-[var(--r-inner)] p-2.5 transition-colors ${activeId === c.id ? "bg-[var(--accw)]" : "bg-[var(--well)]"}`}>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => goTo(c)}
                    className="tnum flex items-center gap-1 rounded-[var(--r-sm)] bg-[var(--accw)] px-1.5 py-0.5 text-[11.5px] font-semibold text-[var(--acc)] hover:bg-[var(--acc)] hover:text-[var(--onacc)]"
                  >
                    <Clock size={11} /> {timecode(c.time)}
                  </button>
                  <span className="text-[11px] text-[var(--faint)]">#{i + 1}</span>
                  {c.pin && <MapPin size={12} className="text-[var(--mut)]" aria-label="Pinned on the frame" />}
                  {!!c.shapes?.length && <Shapes size={12} className="text-[var(--mut)]" aria-label="Drawn on the frame" />}
                  <button
                    onClick={() => setEditing(c.id)}
                    aria-label="Edit comment"
                    data-tip="Edit"
                    className="ml-auto text-[var(--faint)] opacity-0 hover:text-[var(--ink)] focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    onClick={() => removeComment(accountId, target.path, c.id)}
                    aria-label="Delete comment"
                    data-tip="Delete"
                    className="text-[var(--faint)] opacity-0 hover:text-[var(--err)] focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                {editing === c.id ? (
                  <EditNote
                    text={c.text}
                    canBeEmpty={!!c.shapes?.length}
                    onCancel={() => setEditing(null)}
                    onSave={(t) => {
                      editComment(accountId, target.path, c.id, t);
                      setEditing(null);
                    }}
                  />
                ) : (
                  <p className={`mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-snug ${c.text ? "text-[var(--ink)]" : "text-[var(--mut)]"}`}>{noteText(c)}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Composer */}
      <div className="border-t border-[var(--line)] px-4 pb-4 pt-3">
        <div className="mb-2 flex items-center gap-2 text-[12px] text-[var(--mut)]">
          <MessageSquarePlus size={13} />
          <span>
            Comment at <span className="tnum font-semibold text-[var(--acc)]">{timecode(stampTime)}</span>
          </span>
          <button
            onClick={toggleLock}
            data-tip={locked ? "Pinned - click to follow the playhead" : "Following the playhead - click to pin this time"}
            className={`ml-auto flex items-center gap-1 ${locked ? "text-[var(--acc)]" : "hover:text-[var(--ink)]"}`}
          >
            {locked ? <Lock size={12} /> : <Unlock size={12} />} {locked ? "Pinned" : "Live"}
          </button>
        </div>
        {marks.length > 0 && (
          <div className="mb-2 flex items-center gap-1.5 text-[12px] text-[var(--ink-soft)]">
            <Shapes size={13} /> {marks.length} mark{marks.length === 1 ? "" : "s"} on this frame
            <button onClick={clearMarks} aria-label="Remove marks" data-tip="Remove marks" className="ml-auto text-[var(--mut)] hover:text-[var(--ink)]">
              <X size={13} />
            </button>
          </div>
        )}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (matches(e.nativeEvent, "review.send")) {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              (e.target as HTMLTextAreaElement).blur();
            }
          }}
          placeholder="Type a review note…"
          rows={3}
          aria-label="Review note"
          className="focus-accent w-full resize-none rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2 text-[13px] text-[var(--ink)] placeholder:text-[var(--faint)]"
        />
        <div className="mt-2 flex justify-end">
          <button className="btn primary h-[30px] px-3 text-[12px]" onClick={submit} disabled={!text.trim() && !marks.length}>
            Add comment
          </button>
        </div>
      </div>
    </div>
  );
}

/** Rewording a note, in its own card. */
function EditNote({ text, canBeEmpty, onSave, onCancel }: { text: string; canBeEmpty: boolean; onSave: (t: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(text);
  const ok = !!value.trim() || canBeEmpty;
  const save = () => ok && onSave(value.trim());
  return (
    <div className="mt-2">
      <textarea
        autoFocus
        rows={3}
        aria-label="Edit note"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onFocus={(e) => e.currentTarget.setSelectionRange(value.length, value.length)}
        onKeyDown={(e) => {
          if (matches(e.nativeEvent, "review.send")) {
            e.preventDefault();
            save();
          } else if (e.key === "Escape") {
            // Only this edit - the viewer stays open.
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            onCancel();
          }
        }}
        className="focus-accent w-full resize-none rounded-[var(--r-ctl)] bg-[var(--panel)] px-2.5 py-2 text-[13px] leading-snug text-[var(--ink)]"
      />
      <div className="mt-1.5 flex justify-end gap-2">
        <button className="btn h-[28px] px-3 text-[12px]" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn primary h-[28px] px-3 text-[12px]" onClick={save} disabled={!ok}>
          Save
        </button>
      </div>
    </div>
  );
}

/** Seek the video to `time` and grab the frame as a JPEG data URL (null on failure). */
function grabFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement, time: number, marks: Mark[] = []): Promise<string | null> {
  return new Promise((resolve) => {
    const done = (val: string | null) => {
      video.removeEventListener("seeked", onSeeked);
      resolve(val);
    };
    const onSeeked = () => {
      try {
        const vw = video.videoWidth || 960;
        const vh = video.videoHeight || 540;
        const w = Math.min(960, vw);
        canvas.width = w;
        canvas.height = Math.round((vh / vw) * w);
        const ctx = canvas.getContext("2d");
        if (!ctx) return done(null);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        if (marks.length) paintMarks(ctx, marks, canvas.width, canvas.height);
        done(canvas.toDataURL("image/jpeg", 0.72));
      } catch {
        done(null); // tainted canvas / decode error
      }
    };
    video.addEventListener("seeked", onSeeked);
    try {
      video.currentTime = time;
    } catch {
      done(null);
    }
  });
}

function bufToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
