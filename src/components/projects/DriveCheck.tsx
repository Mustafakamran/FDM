import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { FolderIcon } from "../ui/FileIcon";
import { SaveLocationDialog } from "./SaveLocationDialog";
import { useProjects } from "../../store/projects";
import type { SourceState } from "../../lib/projects/pipeline";
import type { NotionProject } from "../../lib/tauri/projects";
import { classifyLink } from "../../lib/projects/links";

/**
 * For a Drive or Dropbox link not downloaded yet: whether its folder is already in one of the user's
 * Google / Dropbox accounts (checked on its own when the panel or dialog opens).
 */
export function DriveCheck({ p, url, src, actions = true }: { p: NotionProject; url: string; src?: SourceState; actions?: boolean }) {
  const checkLink = useProjects((s) => s.checkLink);
  const useDriveFolder = useProjects((s) => s.useDriveFolder);
  const beginProject = useProjects((s) => s.beginProject);
  const started = useProjects((s) => !!s.ledger[p.id]);
  const [asking, setAsking] = useState(false);
  const where = classifyLink(url) === "dropbox" ? "Dropbox" : "Google";
  const idle = !src || src.status === "todo" || src.status === "skipped";
  const [res, setRes] = useState<Awaited<ReturnType<typeof checkLink>> | "checking">("checking");
  useEffect(() => {
    if (!idle) return;
    let live = true;
    setRes("checking");
    checkLink(p, url).then((r) => live && setRes(r)).catch(() => live && setRes(null));
    return () => {
      live = false;
    };
  }, [p, url, idle, checkLink]);
  if (!idle || res === null) return null;
  const line = "mt-1.5 flex items-center gap-1.5 text-[11.5px]";
  if (res === "checking") return <p className={`${line} text-[var(--faint)]`}><Loader2 size={11} className="animate-spin" /> Looking in your {where} accounts…</p>;
  if (res.exact) {
    return (
      <p className={`${line} text-[var(--ok)]`} title={res.exact.path}>
        <Check size={12} className="shrink-0" />
        <span className="truncate">Already in {res.exact.accountLabel} · {res.exact.path}</span>
      </p>
    );
  }
  if (res.byName.length) {
    const f = res.byName[0];
    return (
      <div className="mt-1.5 flex flex-col gap-1.5">
        <p className={`${line} !mt-0 text-[var(--mut)]`} title={f.path}>
          <FolderIcon size={13} />
          <span className="truncate">
            A folder named “{f.name}” is in {f.accountLabel}
            {res.byName.length > 1 ? ` (+${res.byName.length - 1} more)` : ""}
          </span>
        </p>
        {actions && (
          // A project not started yet still asks where it goes first.
          <button className="btn self-start" onClick={() => (started ? void useDriveFolder(p, url, f) : setAsking(true))}>
            Download from this folder
          </button>
        )}
        {asking && (
          <SaveLocationDialog
            p={p}
            sources={[url]}
            onClose={() => setAsking(false)}
            onStart={async (loc, note) => {
              await beginProject(p, loc, note);
              setAsking(false);
              await useDriveFolder(p, url, f);
            }}
          />
        )}
      </div>
    );
  }
  return <p className={`${line} text-[var(--faint)]`}>Not in your {where} accounts yet</p>;
}

