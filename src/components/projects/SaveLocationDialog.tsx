import { useState } from "react";
import { FolderOpen, MapPin } from "lucide-react";
import { Dialog } from "../ui/Dialog";
import { AsyncButton } from "../ui/AsyncButton";
import { useSettings } from "../../store/settings";
import { pickFolder } from "../../store/file-picker";
import { friendlyPath, locationLabel, projectDirIn, type SaveLocation } from "../../lib/projects/location";
import type { NotionProject } from "../../lib/tauri/projects";

const NEW = "__new";

/**
 * Where a project downloads: a saved location (PC name + folder) or a new one. The project goes in
 * <folder>/<client>/<couple>; optionally FDM adds "Downloading to PC > folder" to the Notion card.
 */
export function SaveLocationDialog({
  p, onClose, onStart,
}: {
  p: NotionProject;
  onClose: () => void;
  onStart: (loc: SaveLocation, note: boolean) => Promise<void>;
}) {
  const saved = useSettings((s) => s.saveLocations);
  const lastId = useSettings((s) => s.lastLocationId);
  const noteDefault = useSettings((s) => s.postLocationNote);
  const [choice, setChoice] = useState<string>(saved.some((l) => l.id === lastId) ? lastId : saved[0]?.id ?? NEW);
  const [pc, setPc] = useState(saved.find((l) => l.id === lastId)?.pc ?? saved[0]?.pc ?? "");
  const [folder, setFolder] = useState("");
  const [note, setNote] = useState(noteDefault);

  const adding = choice === NEW;
  const picked = saved.find((l) => l.id === choice);
  const ready = adding ? !!pc.trim() && !!folder : !!picked;
  const where = adding ? (folder ? { pc: pc.trim() || "This PC", path: folder } : null) : picked;
  const preview = where ? `${where.pc} > ${friendlyPath(projectDirIn(where.path, p.client, p.name))}` : null;

  const start = async () => {
    const st = useSettings.getState();
    const loc = adding ? st.addSaveLocation(pc, folder) : picked!;
    st.setLastLocationId(loc.id);
    st.setPostLocationNote(note);
    await onStart(loc, note);
  };

  return (
    <Dialog
      onClose={onClose}
      icon={<MapPin size={17} />}
      title="Where should this project go?"
      subtitle={`${p.name}${p.client ? ` · ${p.client}` : ""}`}
      width={460}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <AsyncButton onAction={start} disabled={!ready}>Start download</AsyncButton>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        {saved.length > 0 && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[12.5px] text-[var(--mut)]">Location</span>
            <select aria-label="Location" className="field" value={choice} onChange={(e) => setChoice(e.target.value)}>
              {saved.map((l) => (
                <option key={l.id} value={l.id}>{locationLabel(l)}</option>
              ))}
              <option value={NEW}>Add a location…</option>
            </select>
          </label>
        )}

        {adding && (
          <div className="flex flex-col gap-3 rounded-[var(--r-inner)] bg-[var(--well)] p-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-[12.5px] text-[var(--mut)]">PC name</span>
              <input aria-label="PC name" className="field" placeholder="e.g. PC1" value={pc} onChange={(e) => setPc(e.target.value)} />
            </label>
            <div className="flex flex-col gap-1.5">
              <span className="text-[12.5px] text-[var(--mut)]">Folder on this PC</span>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--ink-soft)]" title={folder}>{folder ? friendlyPath(folder) || folder : "No folder chosen"}</span>
                <button
                  className="btn shrink-0"
                  onClick={async () => {
                    const f = await pickFolder({ title: "Download projects to" } as never);
                    if (f) setFolder(f);
                  }}
                >
                  <FolderOpen size={14} /> Choose folder…
                </button>
              </div>
            </div>
          </div>
        )}

        {preview && (
          <p className="text-[12.5px] leading-snug text-[var(--mut)]">
            Files go to <span className="text-[var(--ink)]">{preview}</span>
          </p>
        )}

        <label className="flex items-start gap-2 text-[12.5px] text-[var(--ink-soft)]">
          <input type="checkbox" className="mt-[2px]" checked={note} onChange={(e) => setNote(e.target.checked)} />
          <span>
            Add this to the Notion card
            <span className="block text-[11.5px] text-[var(--faint)]">So the team knows which PC has the footage.</span>
          </span>
        </label>
      </div>
    </Dialog>
  );
}
