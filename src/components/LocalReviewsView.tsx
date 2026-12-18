import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, FileQuestion, FolderOpen, Link2, Loader2, MapPin, MonitorPlay, PenLine, Search, Trash2, Unplug } from "lucide-react";
import { checkLocalFiles, libraryRows, nearestFolder, relinkLocalFile, type Footage, type LibraryRow } from "../lib/local-library";
import { localDir, openLocalFile, pickLocalFile, REVIEW_EXTENSIONS } from "../lib/local-review";
import { extOf, isVideo, timecode } from "../lib/review";
import { formatBytes } from "../lib/format";
import { revealPath } from "../lib/tauri/commands";
import { useLocalDrop } from "../lib/use-local-drop";
import { pickOpen } from "../store/file-picker";
import { useLocalReviews } from "../store/local-reviews";
import { noteText, useReview, type ReviewComment } from "../store/review";
import { useToasts } from "../store/toast";
import { Button, EmptyState, PageHeader } from "./ui";
import { Dialog } from "./ui/Dialog";
import { FileIcon } from "./ui/FileIcon";

type StatusFilter = "all" | "in_progress" | "reviewed";

const when = (t: number) => (t ? new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "-");
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isGone = (f?: Footage) => f?.state === "missing" || f?.state === "offline";

/**
 * Local reviews: every file on this computer that was reviewed, with its notes. Footage that was
 * moved, renamed or sits on an unplugged drive is listed first with its full path, and Relink
 * points the review at the file's new place.
 */
export function LocalReviewsView() {
  const files = useLocalReviews((s) => s.files);
  const remove = useLocalReviews((s) => s.remove);
  const byFile = useReview((s) => s.byFile);
  const toast = useToasts((s) => s.push);
  const [found, setFound] = useState<Record<string, Footage>>({});
  // Hold the list for the first look at the disk, so missing footage doesn't flash as fine - but
  // never for long (a sleeping network drive can take a while to answer).
  const [checked, setChecked] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [openNotes, setOpenNotes] = useState<string | null>(null);
  const [removing, setRemoving] = useState<LibraryRow | null>(null);
  const [relinking, setRelinking] = useState<string | null>(null);
  useLocalDrop();

  const rows = useMemo(() =>
    // Reviews are for videos; older entries of other kinds stay only if they have notes.
    libraryRows(files, byFile).filter((r) => isVideo(r.name) || r.comments.length > 0), [files, byFile]);
  // One string, so writing a note doesn't re-check the disk but a new or relinked file does.
  const pathKey = rows.map((r) => r.path).sort().join("\n");
  const check = useCallback(async () => {
    const next = await checkLocalFiles(pathKey ? pathKey.split("\n") : []);
    setFound((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    setChecked(true);
  }, [pathKey]);
  const anyGone = rows.some((r) => isGone(found[r.path]));
  useEffect(() => {
    void check();
    const again = () => void check();
    window.addEventListener("focus", again);
    // Footage is missing: notice by itself when the drive is plugged in or the file comes back.
    const timer = anyGone ? window.setInterval(again, 5000) : undefined;
    return () => {
      window.removeEventListener("focus", again);
      window.clearInterval(timer);
    };
  }, [check, anyGone]);

  useEffect(() => {
    const t = window.setTimeout(() => setChecked(true), 1000);
    return () => window.clearTimeout(t);
  }, []);

  const q = query.trim().toLowerCase();
  const shown = rows.filter((r) => (status === "all" || r.status === status) && (!q || r.path.toLowerCase().includes(q)));
  const gone = shown.filter((r) => isGone(found[r.path]));
  const here = shown.filter((r) => !isGone(found[r.path]));

  const open = (r: LibraryRow) =>
    void openLocalFile(r.path).catch((e) => {
      toast(`Couldn't open ${r.name}: ${message(e)}`, "error");
      void check();
    });
  const pick = () => void pickLocalFile().catch((e) => toast(`Couldn't open it: ${message(e)}`, "error"));

  const relink = async (r: LibraryRow) => {
    setRelinking(r.path);
    try {
      const picked = await pickOpen({
        title: "Relink footage",
        subtitle: `Find ${r.name}`,
        startDir: await nearestFolder(r.path),
        extensions: [...REVIEW_EXTENSIONS, extOf(r.name)],
        confirmLabel: "Relink",
        purpose: "review",
      });
      if (!picked) return;
      const done = await relinkLocalFile(r.path, picked[0], rows.filter((x) => isGone(found[x.path])).map((x) => x.path));
      toast(done.length > 1 ? `Relinked ${r.name} and ${done.length - 1} more from the same place` : `Relinked ${r.name}`, "success");
    } catch (e) {
      toast(`Couldn't relink ${r.name}: ${message(e)}`, "error");
    } finally {
      setRelinking(null);
    }
  };

  const askRemove = (r: LibraryRow) => (r.comments.length || r.status === "reviewed" ? setRemoving(r) : remove(r.path));

  const notesButton = (r: LibraryRow) =>
    r.comments.length === 0 ? (
      <span className="text-[var(--faint)]">No notes</span>
    ) : (
      <button
        onClick={() => setOpenNotes(openNotes === r.path ? null : r.path)}
        aria-expanded={openNotes === r.path}
        aria-label={`${openNotes === r.path ? "Hide" : "Show"} notes for ${r.name}`}
        className="inline-flex items-center gap-1 whitespace-nowrap text-[var(--ink-soft)] transition-colors hover:text-[var(--ink)]"
      >
        {r.comments.length} note{r.comments.length === 1 ? "" : "s"}
        <ChevronDown size={13} className={`transition-transform duration-200 ${openNotes === r.path ? "rotate-180" : ""}`} />
      </button>
    );
  const removeButton = (r: LibraryRow) => (
    <button className="icon-btn" onClick={() => askRemove(r)} aria-label={`Remove ${r.name}`} data-tip="Remove from this list">
      <Trash2 size={14} />
    </button>
  );

  return (
    <div className="scroll-fade flex h-full flex-col gap-[14px] overflow-y-auto pb-6 pl-1 pr-4 pt-3">
      <PageHeader
        title="Local reviews"
        sub="Videos on this computer you've reviewed, with their notes"
        actions={
          <Button variant="primary" onClick={pick}>
            <MonitorPlay size={15} /> Review video
          </Button>
        }
      />

      {rows.length === 0 ? (
        <EmptyState icon={<MonitorPlay size={20} />} title="Nothing reviewed yet" body="Open a render with Review video, or drop one here. It stays in this list with its notes." />
      ) : (
        <>
          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <div className="seg" role="group" aria-label="Status">
              {(
                [
                  ["all", "All"],
                  ["in_progress", "In review"],
                  ["reviewed", "Reviewed"],
                ] as const
              ).map(([k, label]) => (
                <button key={k} className={status === k ? "on" : ""} aria-pressed={status === k} onClick={() => setStatus(k)}>
                  {label}
                </button>
              ))}
            </div>
            <label className="relative ml-auto flex w-[240px] items-center">
              <Search size={13} className="pointer-events-none absolute left-2.5 text-[var(--mut)]" />
              <input type="search" aria-label="Search local reviews" placeholder="Name or folder" value={query} onChange={(e) => setQuery(e.target.value)} className="field w-full !pl-8" />
            </label>
          </div>

          {gone.length > 0 && (
            <section aria-label="Missing footage" className="ui-card shrink-0">
              <h3 className="text-[15px] font-semibold text-[var(--ink)]">Missing footage</h3>
              <p className="text-[12.5px] text-[var(--mut)]">
                {gone.length === 1 ? "This file isn't" : `These ${gone.length} files aren't`} where FDM last saw {gone.length === 1 ? "it" : "them"}. The notes are safe - relink to carry on.
              </p>
              <ul className="mt-2">
                {gone.map((r) => {
                  const f = found[r.path];
                  return (
                    <li key={r.path} data-copy={r.name} className="py-3 shadow-[inset_0_1px_0_var(--line)] first:shadow-none">
                      <div className="flex items-center gap-3">
                        <span className="shrink-0 opacity-50">
                          <FileIcon name={r.name} isDir={false} size={30} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="break-words text-[13.5px] font-medium text-[var(--ink)]">{r.name}</div>
                          <div className="select-text break-all text-[12px] leading-snug text-[var(--mut)]">{r.path}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
                            <span className="inline-flex items-center gap-1 text-[var(--err)]">
                              {f?.state === "offline" ? <Unplug size={12} /> : <FileQuestion size={12} />}
                              {f?.state === "offline" ? `Drive ${f.drive} isn't connected` : "Moved, renamed or deleted"}
                            </span>
                            {notesButton(r)}
                          </div>
                        </div>
                        <button className="btn shrink-0" onClick={() => void relink(r)} disabled={relinking !== null} aria-label={`Relink ${r.name}`}>
                          {relinking === r.path ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />} Relink
                        </button>
                        {removeButton(r)}
                      </div>
                      {openNotes === r.path && <Notes comments={r.comments} indent={42} />}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {checked && here.length > 0 && (
            <div className="ui-card shrink-0">
              <table aria-label="Local reviews" className="w-full table-fixed text-left text-[12.5px]">
                <thead className="text-[11.5px] text-[var(--faint)]">
                  <tr>
                    <th className="pb-2 font-medium">Name</th>
                    <th className="w-[90px] pb-2 font-medium">Notes</th>
                    <th className="w-[90px] pb-2 font-medium">Status</th>
                    <th className="hidden w-[90px] pb-2 text-right font-medium lg:table-cell">Size</th>
                    <th className="hidden w-[130px] pb-2 text-right font-medium lg:table-cell">Last opened</th>
                    <th className="w-[76px] pb-2" aria-label="Actions" />
                  </tr>
                </thead>
                {here.map((r) => {
                  const f = found[r.path];
                  const size = f?.state === "ok" ? f.size : r.size;
                  return (
                    <tbody key={r.path} data-copy={r.name} className="tnum">
                      <tr className="group shadow-[inset_0_1px_0_var(--line)]">
                        <td className="py-2 pr-3">
                          <button onClick={() => open(r)} aria-label={`Review ${r.name}`} className="flex w-full min-w-0 items-center gap-2.5 text-left">
                            <FileIcon name={r.name} isDir={false} size={26} />
                            <span className="min-w-0">
                              <span className="block truncate font-medium text-[var(--ink)]" title={r.name}>
                                {r.name}
                              </span>
                              <span className="block truncate text-[11.5px] text-[var(--faint)]" title={r.path}>
                                {localDir(r.path)}
                              </span>
                            </span>
                          </button>
                        </td>
                        <td className="py-2">{notesButton(r)}</td>
                        <td className={`py-2 ${r.status === "reviewed" ? "text-[var(--acc)]" : "text-[var(--mut)]"}`}>{r.status === "reviewed" ? "Reviewed" : "In review"}</td>
                        <td className="hidden py-2 text-right text-[var(--ink-soft)] lg:table-cell">{size ? formatBytes(size) : "-"}</td>
                        <td className="hidden py-2 text-right text-[var(--mut)] lg:table-cell">{when(r.at)}</td>
                        <td className="py-2">
                          <div className="flex justify-end gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                            <button className="icon-btn" onClick={() => void revealPath(r.path).catch((e) => toast(message(e), "error"))} aria-label={`Show ${r.name} in folder`} data-tip="Show in folder">
                              <FolderOpen size={14} />
                            </button>
                            {removeButton(r)}
                          </div>
                        </td>
                      </tr>
                      {openNotes === r.path && (
                        <tr>
                          {/* 4, not 6: Size and Last opened are hidden in a small window, and spanning them would bring their width back. */}
                          <td colSpan={4} className="pb-3">
                            <Notes comments={r.comments} indent={36} />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  );
                })}
              </table>
            </div>
          )}
          {shown.length === 0 && <p className="py-6 text-center text-[12.5px] text-[var(--faint)]">Nothing matches.</p>}
        </>
      )}

      {removing && (
        <Dialog
          onClose={() => setRemoving(null)}
          tone="danger"
          icon={<Trash2 size={17} />}
          title="Remove this review?"
          subtitle={removing.name}
          footer={
            <>
              <button className="btn" onClick={() => setRemoving(null)}>
                Cancel
              </button>
              <button
                className="btn danger-solid"
                onClick={() => {
                  remove(removing.path);
                  setRemoving(null);
                }}
              >
                Remove
              </button>
            </>
          }
        >
          {removing.comments.length > 0 ? `Its ${removing.comments.length} note${removing.comments.length === 1 ? " is" : "s are"} deleted and can't be brought back.` : "Its reviewed mark is cleared."} The file itself isn't touched.
        </Dialog>
      )}
    </div>
  );
}

/** A review's notes: numbered, each time in its own column, with a mark where it has a drawing or pin. */
function Notes({ comments, indent }: { comments: ReviewComment[]; indent: number }) {
  const sorted = [...comments].sort((a, b) => a.time - b.time);
  return (
    <ol style={{ marginLeft: indent }} className="review-notes">
      {sorted.map((c, i) => (
        <li key={c.id}>
          <span className="tnum review-notes-n">{i + 1}</span>
          <span className="tnum review-notes-time">{timecode(c.time)}</span>
          <span className="review-notes-text">{noteText(c)}</span>
          {(c.pin || c.shapes?.length) && (
            <span className="review-notes-mark" data-tip={c.pin ? "Pinned on the frame" : "Drawn on the frame"}>
              {c.pin ? <MapPin size={12} /> : <PenLine size={12} />}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}
