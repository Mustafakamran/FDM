import { useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { FolderIcon } from "../ui/FileIcon";
import { Dialog } from "../ui/Dialog";
import { AsyncButton } from "../ui/AsyncButton";
import { Switch } from "../ui/Switch";
import { useSettings } from "../../store/settings";
import { useProjects } from "../../store/projects";
import { pickFolder } from "../../store/file-picker";
import { classifyLink } from "../../lib/projects/links";
import { friendlyPath, projectDirIn, type SaveLocation } from "../../lib/projects/location";
import type { NotionProject } from "../../lib/tauri/projects";
import { PlatformIcon, platformOf } from "./LinkChip";
import { groupLinks } from "../../lib/projects/link-groups";
import { DriveCheck } from "./DriveCheck";

const NEW = "__new";

/**
 * Starting a project's download: which of its links to fetch (clients sometimes send the same
 * footage twice, as Drive and Dropbox), where it goes (a saved PC + folder, or a new one), and
 * whether to note the location on the Notion card. The project lands in <folder>/<client>/<couple>.
 */
export function SaveLocationDialog({
  p, sources, onClose, onStart,
}: {
  p: NotionProject;
  sources: string[];
  onClose: () => void;
  onStart: (loc: SaveLocation, note: boolean, urls: string[]) => Promise<void>;
}) {
  const saved = useSettings((s) => s.saveLocations);
  const lastId = useSettings((s) => s.lastLocationId);
  const noteDefault = useSettings((s) => s.postLocationNote);
  const authors = useProjects((s) => s.commentAuthors[p.id]);
  const [choice, setChoice] = useState<string>(saved.some((l) => l.id === lastId) ? lastId : saved[0]?.id ?? NEW);
  const [pc, setPc] = useState(saved.find((l) => l.id === lastId)?.pc ?? saved[0]?.pc ?? "");
  const [folder, setFolder] = useState("");
  const [note, setNote] = useState(noteDefault);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(sources));
  // Link groups fold like in the details panel: Raw Data and short groups start open.
  const [fold, setFold] = useState<Record<string, boolean>>({});
  const isOpen = (t: string, n: number) => fold[t] ?? (t === "Raw Data" || n <= 3);

  const origin = (u: string) => {
    if (p.rawLinks.some((r) => r.trim() === u.trim())) return "Raw Data";
    if (p.briefLinks.some((r) => r.trim() === u.trim())) return "Brief";
    const who = authors?.[u.trim()];
    return who ? `Comment by ${who}` : "Comment";
  };
  const kinds = new Set(sources.map(classifyLink));
  const maybeTwice = kinds.has("drive") && kinds.has("dropbox");

  const adding = choice === NEW;
  const loc = saved.find((l) => l.id === choice);
  const where = adding ? (folder ? { pc: pc.trim() || "This PC", path: folder } : null) : loc;
  const preview = where ? `${where.pc} > ${friendlyPath(projectDirIn(where.path, p.client, p.name))}` : null;
  const urls = sources.filter((u) => picked.has(u));
  const ready = urls.length > 0 && (adding ? !!pc.trim() && !!folder : !!loc);

  const toggle = (u: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(u)) n.delete(u);
      else n.add(u);
      return n;
    });

  const start = async () => {
    const st = useSettings.getState();
    const chosen = adding ? st.addSaveLocation(pc, folder) : loc!;
    st.setLastLocationId(chosen.id);
    st.setPostLocationNote(note);
    await onStart(chosen, note, urls);
  };

  const label = sources.length > 1 ? `Download ${urls.length} link${urls.length === 1 ? "" : "s"}` : "Download";

  return (
    <Dialog
      onClose={onClose}
      icon={<FolderIcon size={22} badge="download" />}
      title="Download project"
      subtitle={`${p.name}${p.client ? ` · ${p.client}` : ""}`}
      width={520}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <AsyncButton onAction={start} disabled={!ready}>{label}</AsyncButton>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {sources.length > 1 && (
          <fieldset role="group" aria-label="What to download" className="flex min-w-0 flex-col gap-2">
            <legend className="mb-2 text-[12.5px] font-medium text-[var(--mut)]">What to download</legend>
            {maybeTwice && (
              <p className="text-[12px] leading-snug text-[var(--faint)]">
                Clients sometimes send the same footage twice (Drive and Dropbox). Untick the copy you don&apos;t need.
              </p>
            )}
            {groupLinks(p, sources, authors).map((g) => (
            <div key={g.title} className="flex min-w-0 flex-col gap-1">
            <button
              type="button"
              aria-expanded={isOpen(g.title, g.links.length)}
              onClick={() => setFold((f) => ({ ...f, [g.title]: !isOpen(g.title, g.links.length) }))}
              className="flex items-center gap-1.5 self-start text-[11.5px] text-[var(--faint)] hover:text-[var(--ink)]"
            >
              <ChevronRight size={12} className={`transition-transform duration-200 ${isOpen(g.title, g.links.length) ? "rotate-90" : ""}`} aria-hidden />
              <span className="font-medium text-[var(--mut)]">{g.title}</span>
              <span className="tnum">{g.links.filter((l) => picked.has(l.url)).length} of {g.links.length}</span>
            </button>
            {isOpen(g.title, g.links.length) && (
            <ul className="fold-in flex flex-col overflow-hidden rounded-[var(--r-inner)] bg-[var(--well)]">
              {g.links.map(({ url: u }) => (
                <li key={u} className="[&+&]:shadow-[inset_0_1px_0_var(--line)]">
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-[var(--hover)]">
                    <input type="checkbox" checked={picked.has(u)} onChange={() => toggle(u)} aria-label={`${platformOf(u).label} · ${origin(u)}`} />
                    <span className="flex w-[16px] shrink-0 justify-center text-[var(--ink-soft)]">
                      <PlatformIcon url={u} size={14} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="text-[13px] font-medium text-[var(--ink)]">{platformOf(u).label}</span>
                        {authors?.[u.trim()] && <span className="truncate text-[11.5px] text-[var(--faint)]">by {authors[u.trim()]}</span>}
                      </span>
                      <span className="block truncate text-[11.5px] text-[var(--mut)]" title={u}>{u.replace(/^https?:\/\//, "")}</span>
                      <DriveCheck p={p} url={u} actions={false} />
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            )}
            </div>
            ))}
          </fieldset>
        )}

        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-[12.5px] font-medium text-[var(--mut)]">Save to</legend>
          <div className="flex flex-col overflow-hidden rounded-[var(--r-inner)] bg-[var(--well)]">
            {saved.map((l) => (
              <label key={l.id} className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-[var(--hover)] [&+&]:shadow-[inset_0_1px_0_var(--line)]">
                <input type="radio" name="save-to" checked={choice === l.id} onChange={() => setChoice(l.id)} aria-label={`${l.pc} > ${friendlyPath(l.path)}`} />
                <FolderIcon size={16} />
                <span className="min-w-0 flex-1">
                  <span className="text-[13px] font-medium text-[var(--ink)]">{l.pc}</span>
                  <span className="ml-2 truncate text-[12px] text-[var(--mut)]" title={l.path}>{friendlyPath(l.path) || l.path}</span>
                </span>
              </label>
            ))}
            {saved.length > 0 && (
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 shadow-[inset_0_1px_0_var(--line)] hover:bg-[var(--hover)]">
                <input type="radio" name="save-to" checked={adding} onChange={() => setChoice(NEW)} aria-label="Add a location" />
                <Plus size={14} className="shrink-0 text-[var(--mut)]" />
                <span className="text-[13px] text-[var(--ink-soft)]">Add a location</span>
              </label>
            )}
            {adding && (
              <div className={`grid grid-cols-[150px_1fr] items-end gap-3 p-3 ${saved.length ? "shadow-[inset_0_1px_0_var(--line)]" : ""}`}>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11.5px] text-[var(--mut)]">PC name</span>
                  <input aria-label="PC name" className="field" placeholder="e.g. PC1" value={pc} onChange={(e) => setPc(e.target.value)} />
                </label>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-[11.5px] text-[var(--mut)]">Folder on this PC</span>
                  <button
                    className="btn justify-start overflow-hidden"
                    onClick={async () => {
                      const f = await pickFolder({ title: "Download projects to" } as never);
                      if (f) setFolder(f);
                    }}
                    aria-label="Choose folder…"
                    title={folder || undefined}
                  >
                    <FolderIcon size={15} />
                    <span className="truncate">{folder ? friendlyPath(folder) || folder : "Choose folder…"}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
          {preview && (
            <p className="flex items-center gap-1.5 text-[12px] text-[var(--mut)]">
              <FolderIcon size={14} badge="download" />
              <span className="min-w-0 truncate">
                Saves to <span className="text-[var(--ink)]">{preview}</span>
              </span>
            </p>
          )}
        </fieldset>

        <div className="flex items-center justify-between gap-4 rounded-[var(--r-inner)] bg-[var(--well)] px-3 py-2.5">
          <span className="min-w-0">
            <span className="block text-[13px] text-[var(--ink)]">Add the location to the Notion card</span>
            <span className="block text-[11.5px] text-[var(--faint)]">So the team knows which PC has the footage</span>
          </span>
          <Switch on={note} onChange={setNote} label="Add the location to the Notion card" />
        </div>
      </div>
    </Dialog>
  );
}
