import { useMemo } from "react";
import { useProjects } from "../../store/projects";
import { classifyLink, dedupeLinks, type LinkKind } from "../../lib/projects/links";
import { usePreview } from "../../store/preview";
import { ago } from "./model";
import type { Row } from "./model";
import { ActionButton } from "./ActionButton";
import { PresenceList } from "./PresenceList";
import { LinkChip, OtherLinksChip, platformOf } from "./LinkChip";
import { CopyButton } from "../ui/CopyText";

export const KIND_LABEL: Record<LinkKind, string> = {
  dropbox: "Dropbox",
  drive: "Google Drive",
  wetransfer: "WeTransfer",
  mega: "MEGA",
  frameio: "Frame.io",
  filemail: "Filemail",
  other: "Link",
};

/** A link-type label for an unsupported host: its domain ("mab.to") reads better than "Link". */
export function linkLabel(url: string): string {
  const k = classifyLink(url);
  if (k !== "other") return KIND_LABEL[k];
  try {
    const h = new URL(url).hostname.replace(/^www\./, "");
    return h === "mab.to" || h.endsWith("myairbridge.com") ? "MyAirBridge" : h;
  } catch {
    return "Link";
  }
}

/** One project on the Projects page: who, links, where the footage is, and at most one action. */
export function ProjectRow({
  row, selected, quiet, onSelect, onChooseDrive,
}: {
  row: Row;
  selected: boolean;
  quiet: boolean;
  onSelect: () => void;
  onChooseDrive: () => void;
}) {
  const { p, entry } = row;
  const stored = useProjects((s) => s.sources[p.id]);
  const sources = useMemo(() => stored ?? dedupeLinks([...p.rawLinks, ...p.briefLinks]), [stored, p.rawLinks, p.briefLinks]);
  const authors = useProjects((s) => s.commentAuthors[p.id]);
  const commentsKnown = useProjects((s) => !!s.commentsKnown[p.id]);
  const { presence, state, review, upload } = row;
  const action = state.action;
  void commentsKnown;
  const fromComment = (u: string) => !!authors?.[u.trim()];
  // Links on a known platform show as their own chips; the rest (CRMs, NAS addresses…) fold into one.
  const known = sources.filter((u) => platformOf(u).glyph || classifyLink(u) !== "other");
  const other = sources.filter((u) => !known.includes(u));
  const manager = p.accountManagerNames[0];
  const statusLine = row.orphanStatus ? `Notion: ${row.orphanStatus}` : p.progress || "No status";

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${p.name}, ${p.client || "no client"}`}
      aria-pressed={selected}
      data-project={p.id}
      data-copy={p.name}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`proj-row focus-accent ${selected ? "is-selected" : ""} ${quiet ? "is-quiet" : ""}`}
    >
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1">
          <span className={`truncate text-[13.5px] text-[var(--ink)] ${quiet ? "font-normal" : "font-medium"}`}>{p.name}</span>
          <CopyButton text={p.name} label="Copy project name" className="on-hover" />
        </div>
        <div className="truncate text-[12px] text-[var(--faint)]">
          {p.client || "No client"}
          {manager ? ` · ${manager}` : ""}
        </div>
        {review && (
          <div className="truncate text-[11.5px] text-[var(--mut)]">
            {review.kind === "approved" ? "Approved" : "Revisions sent"} {ago(new Date(review.at).toISOString())} · {review.file}
          </div>
        )}
        {state.note && <div className="truncate text-[11.5px] text-[var(--warn)]">{state.note.text}</div>}
      </div>
      <div className="proj-links flex min-w-0 flex-wrap items-center gap-1.5">
        {quiet || step(row) === "on-drive" ? (
          <span className="text-[12.5px] text-[var(--mut)]">{statusLine}</span>
        ) : sources.length === 0 ? null : (
          <>
            {known.slice(0, 2).map((u) => (
              <LinkChip key={u} url={u} postedBy={fromComment(u) ? authors![u.trim()] : undefined} />
            ))}
            {known.length > 2 && <span className="chip link-chip is-other" data-tip={known.slice(2).map((u) => platformOf(u).label).join(" · ")}>+{known.length - 2}</span>}
            {other.length > 0 && <OtherLinksChip urls={other} />}
          </>
        )}
      </div>
      <PresenceList presence={presence} compact target={row.stage === "download" || (row.stage === "fdm" && action.kind !== "on-drive")} />
      <div className="flex min-w-0 justify-end">
        {action.kind === "none" && upload && (row.stage === "review" || row.stage === "revision") ? (
          <button
            className="btn h-[30px] gap-1.5 px-3 text-[12.5px]"
            aria-label={`Review ${upload.name}`}
            data-tip={`Review ${upload.name}`}
            onClick={(e) => {
              e.stopPropagation();
              const t = { path: upload.path, name: upload.name, fileId: "", size: upload.size, ext: (upload.name.split(".").pop() ?? "").toLowerCase() };
              usePreview.getState().open(upload.accountId, t, [t], "review");
            }}
          >
            Review
          </button>
        ) : action.kind === "on-drive" && !entry && presence.some((x) => x.state === "on") ? null : (
          // (Found on the drive with nothing left to do: the drive column already says so.)
          <ActionButton action={action} p={p} entry={entry} sources={sources} onChooseDrive={onChooseDrive} />
        )}
      </div>
    </div>
  );
}

const step = (r: Row) => r.stage;
