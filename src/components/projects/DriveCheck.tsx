import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { FolderIcon } from "../ui/FileIcon";
import { useProjects } from "../../store/projects";
import type { SourceState } from "../../lib/projects/pipeline";
import type { NotionProject } from "../../lib/tauri/projects";
import { classifyLink } from "../../lib/projects/links";

/**
 * For a Drive or Dropbox link not downloaded yet: whether its folder is already in one of the user's
 * Google / Dropbox accounts (checked on its own when the panel or dialog opens).
 */
export function DriveCheck({ p, url, src }: { p: NotionProject; url: string; src?: SourceState }) {
  const checkLink = useProjects((s) => s.checkLink);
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
    return (
      <p className={`${line} text-[var(--mut)]`} title={res.byName[0].path}>
        <FolderIcon size={13} />
        <span className="truncate">A folder named “{res.byName[0].name}” is in {res.byName[0].accountLabel}</span>
      </p>
    );
  }
  return <p className={`${line} text-[var(--faint)]`}>Not in your {where} accounts yet</p>;
}

