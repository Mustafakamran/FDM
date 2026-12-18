import { useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, Play } from "lucide-react";
import { openWebLink } from "../../lib/tauri/commands";
import { maybeRenders, reviewLinks, useLinkKinds } from "../../lib/projects/open-render";
import { useProjects } from "../../store/projects";
import { canOpenInFdm } from "../../lib/projects/renders";
import { usePreview } from "../../store/preview";
import { useToasts } from "../../store/toast";
import { platformOf } from "./LinkChip";
import { ago, type Row } from "./model";

/** The newest finished work FDM knows for a project: the editor's link, or a render uploaded through FDM. */
function newest(row: Row) {
  const { delivery, upload } = row;
  if (delivery && (!upload || delivery.at >= upload.at)) return { at: delivery.at, by: delivery.by, link: delivery.url, upload: null };
  return upload ? { at: upload.at, by: "", link: "", upload } : null;
}
export const hasWork = (row: Row) => newest(row) !== null;

/**
 * Opens a project's newest render in FDM's reviewer. `small`: the table's version, which says how old
 * it is. A link on a service FDM can't play from opens in the browser instead.
 */
export function ReviewButton({ row, small = false }: { row: Row; small?: boolean }) {
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const work = newest(row);
  if (!work) return null;
  const here = !!work.upload || canOpenInFdm(work.link);

  const open = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (work.upload) {
      const u = work.upload;
      const t = { path: u.path, name: u.name, fileId: "", size: u.size, ext: (u.name.split(".").pop() ?? "").toLowerCase() };
      return usePreview.getState().open(u.accountId, t, [t], "review");
    }
    if (!here) return void openWebLink(work.link);
    setBusy(true);
    try {
      const all = useProjects.getState().renders[row.p.id] ?? [];
      const links = maybeRenders(all, useLinkKinds.getState().byLink).map((l) => l.url).filter(canOpenInFdm);
      await reviewLinks(row.p, [work.link, ...links.filter((u) => u !== work.link)]);
    } catch (err) {
      useToasts.getState().push(err instanceof Error ? err.message : String(err), "error", 6000, { title: `Couldn't open ${row.p.name}` });
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const when = work.at ? ago(new Date(work.at).toISOString()) : "";
  const what = work.upload ? work.upload.name : `${platformOf(work.link).label} link${work.by ? ` from ${work.by}` : ""}`;
  const Icon = busy ? Loader2 : here ? Play : ExternalLink;
  return (
    <button
      type="button"
      className={small ? "proj-render" : "btn h-[30px] gap-1.5 px-3 text-[12.5px]"}
      aria-label={`${here ? "Review" : "Open"} ${what}`}
      data-tip={`${here ? "Review" : "Open"} · ${what}${when ? ` · ${when}` : ""}`}
      disabled={busy}
      onClick={(e) => void open(e)}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Icon size={small ? 12 : 13} className={busy ? "animate-spin" : ""} />
      <span className="truncate">{small ? when || "Open" : here ? "Review" : "Open render"}</span>
    </button>
  );
}
