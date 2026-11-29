import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Folder, FolderOpen, Monitor, Download, Clock } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { desktopDir, downloadDir } from "@tauri-apps/api/path";
import { useSavePrompt } from "../store/save-prompt";
import { FileIcon } from "./ui/FileIcon";

/** Last path segment, for a folder's display name. */
const leaf = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

/**
 * FDM-styled "Save download" dialog for browser captures - replaces the native
 * OS save panel. Name field + quick destinations (the suggested folder, recent
 * picks, Downloads, Desktop); "Other folder…" falls back to the system folder
 * picker for anything else. Enter saves, Esc cancels.
 */
export function SavePrompt() {
  const current = useSavePrompt((s) => s.current);
  const recent = useSavePrompt((s) => s.recent);
  const finish = useSavePrompt((s) => s.finish);
  const [name, setName] = useState("");
  const [dir, setDir] = useState("");
  const [extra, setExtra] = useState<string | null>(null);
  const [sys, setSys] = useState<{ downloads?: string; desktop?: string }>({});
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!current) return;
    setName(current.name);
    setDir(current.folder);
    setExtra(null);
    downloadDir().then((d) => setSys((s) => ({ ...s, downloads: d })), () => {});
    desktopDir().then((d) => setSys((s) => ({ ...s, desktop: d })), () => {});
    // Select the base name (not the extension) so typing renames cleanly.
    requestAnimationFrame(() => {
      const el = nameRef.current;
      if (!el) return;
      el.focus();
      const dot = current.name.lastIndexOf(".");
      el.setSelectionRange(0, dot > 0 ? dot : current.name.length);
    });
  }, [current]);

  // Destination options, de-duplicated, in a stable order.
  const options = useMemo(() => {
    if (!current) return [];
    const out: { path: string; label: string; Icon: typeof Folder; hint?: string }[] = [];
    const seen = new Set<string>();
    const add = (path: string | undefined, label: string, Icon: typeof Folder, hint?: string) => {
      if (!path || seen.has(path)) return;
      seen.add(path);
      out.push({ path, label, Icon, hint });
    };
    add(current.folder, leaf(current.folder), Folder, "Default");
    for (const r of recent) add(r, leaf(r), Clock, "Recent");
    add(sys.downloads, "Downloads", Download);
    add(sys.desktop, "Desktop", Monitor);
    if (extra) add(extra, leaf(extra), FolderOpen, "Chosen");
    return out;
  }, [current, recent, sys, extra]);

  if (!current) return null;

  const valid = !!dir && (current.nameLocked || name.trim().length > 0);
  const submit = () => valid && finish({ dir, name: current.nameLocked ? current.name : name.trim() });
  const pickOther = async () => {
    const picked = await open({ directory: true, multiple: false, defaultPath: dir || undefined });
    if (typeof picked === "string") {
      setExtra(picked);
      setDir(picked);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[240] flex items-center justify-center bg-black/30 p-6"
      onMouseDown={() => finish(null)}
      onKeyDown={(e) => {
        if (e.key === "Escape") finish(null);
        else if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "BUTTON") submit();
      }}
    >
      <div
        role="dialog"
        aria-label="Save download"
        className="animate-pop w-[460px] max-w-full rounded-[var(--r-win)] bg-[var(--raised)] p-5 shadow-[var(--shadow-pop)]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          <FileIcon name={current.name} isDir={false} size={40} />
          <div className="min-w-0">
            <div className="card-title">Save download</div>
            <div className="card-sub truncate">{current.source ? `From ${current.source}` : "From your browser"}</div>
          </div>
        </div>

        {current.nameLocked ? (
          <p className="mt-4 text-[12.5px] text-[var(--mut)]">The file is named from the video's title when it downloads.</p>
        ) : (
          <label className="mt-4 block">
            <span className="mb-1.5 block text-[12.5px] font-medium text-[var(--mut)]">Name</span>
            <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} className="field w-full" />
          </label>
        )}

        <div className="mt-4">
          <span className="mb-1.5 block text-[12.5px] font-medium text-[var(--mut)]">Save to</span>
          <div className="flex flex-col gap-[2px] rounded-[var(--r-inner)] bg-[var(--well)] p-1">
            {options.map((o) => {
              const on = o.path === dir;
              return (
                <button
                  key={o.path}
                  onClick={() => setDir(o.path)}
                  className={`flex h-[40px] items-center gap-2.5 rounded-[var(--r-ctl)] px-2.5 text-left transition-colors ${on ? "bg-[var(--raised)] shadow-[var(--shadow-ring)]" : "hover:bg-[var(--hover)]"}`}
                  data-tip={o.path}
                >
                  <o.Icon size={15} className={on ? "text-[var(--acc)]" : "text-[var(--mut)]"} />
                  <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--ink)]">{o.label}</span>
                  {o.hint && <span className="shrink-0 text-[11.5px] text-[var(--faint)]">{o.hint}</span>}
                  <span className={`grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full ${on ? "bg-[var(--acc)] text-[var(--onacc)]" : ""}`}>
                    {on && <Check size={11} strokeWidth={3} />}
                  </span>
                </button>
              );
            })}
            <button onClick={() => void pickOther()} className="flex h-[40px] items-center gap-2.5 rounded-[var(--r-ctl)] px-2.5 text-left text-[13px] text-[var(--mut)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]">
              <FolderOpen size={15} /> Other folder…
            </button>
          </div>
          <div className="mt-1.5 truncate text-[11.5px] text-[var(--faint)]" title={dir}>
            {dir}
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button onClick={() => finish(null)} className="btn">
            Cancel
          </button>
          <button onClick={submit} disabled={!valid} className="btn primary disabled:opacity-40">
            <Download size={14} /> Download
          </button>
        </div>
      </div>
    </div>
  );
}
