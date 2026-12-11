import { useMemo, useState } from "react";
import { MessageSquarePlus, Trash2, Check, FileDown, Loader2, Clock, Lock, Unlock } from "lucide-react";
import { pickSave } from "../store/file-picker";
import { useApp, type ReviewTarget } from "../store/app";
import { useReview, fileKey, type FileReview } from "../store/review";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { useToasts } from "../store/toast";
import { writeBinaryFile } from "../lib/tauri/commands";
import { timecode } from "../lib/review";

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
  const stampTime = locked ? lockedTime : curTime;

  function submit() {
    if (!text.trim()) return;
    const t = locked ? lockedTime : videoRef.current?.currentTime ?? curTime;
    addComment(accountId, target.path, t, text.trim());
    setText("");
  }
  function toggleLock() {
    if (locked) setLocked(false);
    else {
      setLockedTime(videoRef.current?.currentTime ?? curTime);
      setLocked(true);
    }
  }
  function seekTo(t: number) {
    const v = videoRef.current;
    if (v) {
      v.currentTime = t;
      v.play().catch(() => {});
    }
  }

  async function exportPdf() {
    setExporting(true);
    try {
      const { jsPDF } = await import("jspdf");
      const doc = new jsPDF({ unit: "pt", format: "a4" });
      const pageW = doc.internal.pageSize.getWidth();
      const pageH = doc.internal.pageSize.getHeight();
      const margin = 40;
      let y = margin;

      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.text("FDM, Review notes", margin, y);
      y += 22;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(90);
      doc.text(target.name, margin, y);
      y += 14;
      doc.text(`${displayLabel}${email ? "  ·  " + email : ""}`, margin, y);
      y += 14;
      doc.text(
        `${review.status === "reviewed" ? "Reviewed" : "In review"}  ·  ${comments.length} comment${
          comments.length === 1 ? "" : "s"
        }  ·  ${new Date().toLocaleString()}`,
        margin,
        y,
      );
      y += 12;
      doc.setDrawColor(220);
      doc.line(margin, y, pageW - margin, y);
      y += 18;
      doc.setTextColor(20);

      const video = videoRef.current;
      const canvas = document.createElement("canvas");
      const imgW = pageW - margin * 2;

      for (let i = 0; i < comments.length; i++) {
        const c = comments[i];
        const frame = video && isVideoFile ? await grabFrame(video, canvas, c.time) : null;
        const imgH = frame ? imgW * (canvas.height / canvas.width) : 0;
        const lines = doc.splitTextToSize(c.text, imgW);
        const blockH = 18 + imgH + 8 + lines.length * 13 + 18;
        if (y + blockH > pageH - margin) {
          doc.addPage();
          y = margin;
        }
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text(`${i + 1}.   ${timecode(c.time)}`, margin, y);
        y += 14;
        if (frame) {
          doc.addImage(frame, "JPEG", margin, y, imgW, imgH);
          y += imgH + 8;
        }
        doc.setFont("helvetica", "normal");
        doc.setFontSize(10);
        doc.text(lines, margin, y + 4);
        y += lines.length * 13 + 18;
      }
      if (comments.length === 0) {
        doc.setFontSize(11);
        doc.text("No comments recorded.", margin, y);
      }

      const b64 = bufToBase64(doc.output("arraybuffer"));
      const fname = `${target.name.replace(/\.[^.]+$/, "")}, review.pdf`;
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

      <div className="scroll-fade min-h-0 flex-1 overflow-y-auto px-4 pb-2">
        {comments.length === 0 ? (
          <p className="py-6 text-center text-[12.5px] leading-relaxed text-[var(--mut)]">
            Play the video and type a note below - it's stamped with the time automatically.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {comments.map((c, i) => (
              <li key={c.id} className="group rounded-[var(--r-inner)] bg-[var(--well)] p-2.5">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => seekTo(c.time)}
                    className="tnum flex items-center gap-1 rounded-[var(--r-sm)] bg-[var(--accw)] px-1.5 py-0.5 text-[11.5px] font-semibold text-[var(--acc)] hover:bg-[var(--acc)] hover:text-[var(--onacc)]"
                  >
                    <Clock size={11} /> {timecode(c.time)}
                  </button>
                  <span className="text-[11px] text-[var(--faint)]">#{i + 1}</span>
                  <button
                    onClick={() => removeComment(accountId, target.path, c.id)}
                    aria-label="Delete comment"
                    className="ml-auto text-[var(--faint)] opacity-0 hover:text-[var(--err)] group-hover:opacity-100"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                <p className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-snug text-[var(--ink)]">{c.text}</p>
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
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              (e.target as HTMLTextAreaElement).blur();
            }
          }}
          placeholder="Type a review note… (⌘/Ctrl+Enter to add)"
          rows={3}
          aria-label="Review note"
          className="focus-accent w-full resize-none rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2 text-[13px] text-[var(--ink)] placeholder:text-[var(--faint)]"
        />
        <div className="mt-2 flex justify-end">
          <button className="btn primary h-[30px] px-3 text-[12px]" onClick={submit} disabled={!text.trim()}>
            Add comment
          </button>
        </div>
      </div>
    </div>
  );
}

/** Seek the video to `time` and grab the frame as a JPEG data URL (null on failure). */
function grabFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement, time: number): Promise<string | null> {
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
