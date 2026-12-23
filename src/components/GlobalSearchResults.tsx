import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Download, Eye, Play, AlertCircle, FileSearch, FolderSearch, HardDrive, Globe, CornerDownLeft, CalendarClock, Users, Asterisk, Folder, FileVideo, FileImage, FileAudio, FileText, FileArchive, Clock, CalendarDays, CalendarRange, Calendar, Infinity as InfinityIcon } from "lucide-react";
import { useApp } from "../store/app";
import { useSearch } from "../store/search";
import { type GlobalHit } from "../store/global-search";
import { usePreview } from "../store/preview";
import { useHighlight } from "../store/highlight";
import { useIndex } from "../store/index-store";
import { useTransfers } from "../store/transfers";
import { useToasts } from "../store/toast";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { ProviderIcon } from "./icons";
import { Skeleton } from "./ui";
import { FileIcon } from "./ui/FileIcon";
import { isPreviewable, isVideo, extOf } from "../lib/review";
import { formatBytes } from "../lib/format";
import { pickDownloadDest } from "../lib/ingest";
import { openShortcutFolder, downloadShortcutFolder, myDriveOf } from "../lib/drive-link";
import { useScopedSearch } from "../lib/use-scoped-search";
import { FilterMenu, type FilterOption } from "./ui/FilterMenu";
import { applySearchFilters, activeFilterCount, KIND_LABEL, MODIFIED_LABEL, NO_FILTERS, type KindFilter, type ModifiedFilter } from "../lib/search-filters";
import { useCommands, filterCommands } from "../lib/use-commands";
import { driveFolderPath, type Account, type DownloadItem, type Provider } from "../lib/tauri/commands";
import { BusyLine } from "./ui/BusyLine";
import { locateHit } from "../lib/locate-hit";
import { matchParts, parentOf } from "../lib/match-parts";

/** `name` with what matched `q` emphasised: all of it, or each of its words. */
function Highlight({ name, q }: { name: string; q: string }) {
  return (
    <>
      {matchParts(name, q).map((p, i) =>
        p.hit ? (
          <mark key={i} className="rounded-[3px] bg-[color-mix(in_srgb,var(--acc)_18%,transparent)] px-[1px] text-[var(--ink)]">{p.text}</mark>
        ) : (
          p.text
        ),
      )}
    </>
  );
}

/** How many rows are drawn at first, and added when you scroll near the end. */
const ROWS = 60;

/** One search hit, tagged with its drive. */
/** Identity of a hit across re-renders (for its "finding it…" state). */
const hitKey = (h: GlobalHit) => `${h.AccountId}:${h.ID || h.Path}:${h.Name}`;

function HitRow({
  hit,
  account,
  label,
  q,
  active,
  onHover,
  onOpenLocation,
  onPreview,
  onReview,
  onDownload,
  opening,
}: {
  opening?: boolean;
  hit: GlobalHit;
  account: Account | undefined;
  label: string;
  q: string;
  active: boolean;
  onHover: () => void;
  onOpenLocation: (h: GlobalHit) => void;
  onPreview: (h: GlobalHit) => void;
  onReview: (h: GlobalHit) => void;
  onDownload: (h: GlobalHit) => void;
}) {
  const previewable = !hit.IsDir && isPreviewable(hit.Name);
  const provider = (account?.provider ?? hit.Provider ?? "drive") as Provider;
  const isVid = !hit.IsDir && isVideo(hit.Name);
  // Clicking a hit's name takes you to WHERE it lives (open the folder, or jump
  // to a file's containing folder) - preview/review are the explicit icon actions.
  const openName = () => onOpenLocation(hit);
  const act = "grid h-7 w-7 place-items-center rounded-[var(--r-sm)] text-[var(--mut)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]";

  return (
    <div
      data-active={active || undefined}
      onMouseMove={onHover}
      className="search-row group flex items-center gap-3 rounded-[var(--r-ctl)] px-2.5 py-[7px]"
    >
      <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={openName}>
        <FileIcon name={hit.Name} isDir={hit.IsDir} size={30} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-medium text-[var(--ink)]">
            <Highlight name={hit.Name} q={q} />
          </span>
          <span className="flex items-center gap-1.5 text-[11.5px] text-[var(--mut)]">
            <ProviderIcon provider={provider} size={11} />
            {/* Where it is, when known: which drive it's on is above the group. */}
            <span className="truncate">{(hit.Placed && parentOf(hit.Path)) || label}</span>
            {hit.IsDir && hit.Files === undefined && <span className="shrink-0">· Folder</span>}
            {hit.Size > 0 && <span className="tnum shrink-0">· {formatBytes(hit.Size)}</span>}
            {hit.IsDir && hit.Files !== undefined && (
              <span className="tnum shrink-0">· {hit.Files.toLocaleString()} {hit.Files === 1 ? "file" : "files"}</span>
            )}
          </span>
          {opening && <BusyLine kind="search" className="mt-0.5 text-[11.5px]" />}
        </span>
      </button>
      <div className={`flex shrink-0 items-center gap-0.5 transition-opacity ${active ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>
        {previewable && (
          <button onClick={() => onPreview(hit)} data-tip="Preview" aria-label={`Preview ${hit.Name}`} className={act}>
            <Eye size={14} />
          </button>
        )}
        {isVid && (
          <button onClick={() => onReview(hit)} data-tip="Review" aria-label={`Review ${hit.Name}`} className={act}>
            <Play size={14} />
          </button>
        )}
        <button onClick={() => onDownload(hit)} data-tip="Download" aria-label={`Download ${hit.Name}`} className={act}>
          <Download size={14} />
        </button>
        {active && <CornerDownLeft size={13} className="ml-1 text-[var(--faint)]" />}
      </div>
    </div>
  );
}

/** Results of a search across ALL connected drives at once. Shown (in place of
 *  the normal view) whenever the top-bar search box has a query. Each hit shows
 *  which drive it lives on and opens/downloads against that drive directly. */
export function GlobalSearchResults({ onClose, attached }: { onClose: () => void; attached?: boolean }) {
  const q = useSearch((s) => s.q);
  const { scope, hits: rawHits, total: matches = 0, loading: searching, typing, error, folderPath, folderRecursive, account: scopeAccount } = useScopedSearch();
  const filters = useSearch((s) => s.filters);
  const setFilters = useSearch((s) => s.setFilters);
  const hits = useMemo(() => applySearchFilters(rawHits, filters), [rawHits, filters]);
  const nFilters = activeFilterCount(filters);
  // Typing counts as loading until there is an answer.
  const loading = searching || !!typing;

  const accounts = useApp((s) => s.accounts);
  const setView = useApp((s) => s.setView);
  const openReview = useApp((s) => s.openReview);
  const enqueue = useTransfers((s) => s.enqueue);
  const toast = useToasts((s) => s.push);
  const meta = useAccountMeta((s) => s.byId);

  // Files AND commands share this one dropdown (the search box IS the command
  // palette). With no query we show ALL commands ("Jump to …", Slack-style); with
  // a query we filter commands and add matching files from every drive.
  const hasQuery = q.trim().length > 0;
  const allCommands = useCommands();
  const commands = hasQuery ? filterCommands(allCommands, q) : allCommands;

  const acctById = useMemo(() => {
    const m = new Map<string, Account>();
    for (const a of accounts) m.set(a.id, a);
    return m;
  }, [accounts]);
  const labelFor = (id: string | undefined) => {
    if (!id) return "Unknown drive";
    const a = acctById.get(id);
    return a ? accountLabel(meta[id]?.label, a) : id;
  };
  // Drive filter: your drives under Google Drive / Dropbox with their logos; Shared Drives in a submenu.
  const driveOptions = useMemo<FilterOption[]>(() => {
    const own = accounts.filter((a) => !a.id.startsWith("drivelink_") && !a.id.startsWith("dropboxlink_"));
    const opt = (a: Account, group?: string): FilterOption => ({ value: a.id, label: labelFor(a.id), group, icon: <ProviderIcon provider={a.provider as Provider} size={14} /> });
    const shared = own.filter((a) => a.id.startsWith("teamdrive_"));
    const out: FilterOption[] = [
      { value: "", label: "All drives", icon: <Globe size={14} /> },
      ...own.filter((a) => a.provider === "drive" && !a.id.startsWith("teamdrive_")).map((a) => opt(a, "Google Drive")),
      ...own.filter((a) => a.provider === "dropbox").map((a) => opt(a, "Dropbox")),
    ];
    if (shared.length) out.push({ value: "__shared", label: "Shared Drives", group: "More", icon: <Users size={14} />, children: shared.map((a) => opt(a)) });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts, meta]);
  const results = hits;

  // Group hits by drive. They come best first: the drive with the best one is on top.
  const groups = useMemo(() => {
    const by = new Map<string, GlobalHit[]>();
    for (const h of hits) {
      const id = h.AccountId ?? "";
      const arr = by.get(id) ?? [];
      arr.push(h);
      by.set(id, arr);
    }
    return [...by.entries()];
  }, [hits]);
  // Only what's near the screen is drawn, so typing stays quick with hundreds of results.
  const [rows, setRows] = useState(ROWS);
  const drawn = useMemo(() => {
    let left = rows;
    return groups.flatMap(([id, all]) => {
      const part = all.slice(0, Math.max(0, left));
      left -= part.length;
      return part.length ? [{ id, hits: part, count: all.length }] : [];
    });
  }, [groups, rows]);

  // Drive live-search returns no path (only id + bare name), so a Drive FOLDER
  // hit's `Path` is just its name and can't be navigated/recursed directly.
  // Resolve the real rclone path from the id before using it. Dropbox hits carry
  // a real path_display, and Drive FILES are id-addressed (review/download key
  // off the id), so only Drive folders need this round-trip.
  const resolvePath = async (h: GlobalHit): Promise<string> => {
    if (h.Placed) return h.Path;
    const provider = acctById.get(h.AccountId!)?.provider ?? h.Provider;
    if (provider === "drive" && h.IsDir && h.ID) {
      return await driveFolderPath(h.AccountId!, h.ID);
    }
    return h.Path;
  };

  // Go to WHERE a hit lives: open a folder hit; for a file hit, navigate to its
  // containing folder (its real path resolved from the id for Drive, whose search
  // returns only the bare name).
  const [opening, setOpening] = useState<string | null>(null);
  const openLocation = async (h: GlobalHit) => {
    if (!h.AccountId || opening) return;
    let accountId = h.AccountId;
    // A Drive folder-shortcut opens its target as an id-rooted linked folder.
    if (h.LinkFolderId) {
      await openShortcutFolder(accountId, h.Name, h.LinkFolderId);
      useSearch.getState().set("");
      onClose();
      return;
    }
    const provider = acctById.get(accountId)?.provider ?? h.Provider;
    // Finding a Drive item's folder can take a moment - show it's on the way.
    setOpening(hitKey(h));
    try {
      if (h.MyDrive) accountId = await myDriveOf(accountId, labelFor(accountId));
      const place = await locateHit(h, provider, (id) => driveFolderPath(accountId, id));
      if (place.kind === "open-folder-by-id" && h.ID) {
        await openShortcutFolder(accountId, h.Name, h.ID);
        useSearch.getState().set("");
        onClose();
      } else if (place.kind === "preview") {
        toast(`Couldn’t find which folder “${h.Name}” is in - showing it instead`, "info");
        preview(h);
      } else if (place.kind === "open-folder") {
        // A folder: open it.
        useSearch.getState().set("");
        setView({ kind: "browse", accountId, section: "all", path: place.path });
        onClose();
      } else if (place.kind === "show-in-folder") {
        // A file: open the folder that holds it and flash + select the file there.
        useHighlight.getState().set(accountId, place.full);
        useSearch.getState().set("");
        setView({ kind: "browse", accountId, section: "all", path: place.parent });
        onClose();
      }
    } catch (e) {
      toast(`Couldn’t open “${h.Name}”: ${e instanceof Error ? e.message : String(e)}`, "error");
    } finally {
      setOpening(null);
    }
  };
  // Preview is a modal overlay that sits ON TOP of the search results, so unlike
  // review/openFolder it must NOT clear the query - closing the preview returns
  // the user to their results. Files are id-addressed, so the bare Path is fine.
  const preview = (h: GlobalHit) => {
    if (!h.AccountId) return;
    usePreview.getState().open(h.AccountId, { path: h.Path, name: h.Name, fileId: h.ID ?? "", size: h.Size > 0 ? h.Size : 0, ext: extOf(h.Name) });
    onClose();
  };
  const review = (h: GlobalHit) => {
    if (!h.AccountId) return;
    // Clear the query FIRST - AppShell renders this overlay whenever the search
    // query is non-empty, so without this the review view opens invisibly
    // beneath it and Review appears to do nothing (openFolder does the same).
    // Then navigate to the player. Files are id-addressed, so the bare Path is fine.
    useSearch.getState().set("");
    openReview(h.AccountId, { path: h.Path, name: h.Name, fileId: h.ID ?? "", size: h.Size > 0 ? h.Size : 0, ext: extOf(h.Name) });
    onClose();
  };
  const download = async (h: GlobalHit) => {
    if (!h.AccountId) return;
    // Drive folder-shortcut → download its target via an id-rooted linked folder.
    if (h.LinkFolderId) {
      const dest = await pickDownloadDest();
      if (!dest) return;
      await downloadShortcutFolder(h.AccountId, h.Name, h.LinkFolderId, dest);
      onClose();
      return;
    }
    let path = h.Path;
    let accountId = h.AccountId;
    try {
      if (h.MyDrive) accountId = await myDriveOf(accountId, labelFor(accountId));
      path = await resolvePath(h);
    } catch {
      toast(`Couldn’t locate “${h.Name}” on the drive`, "error");
      return;
    }
    const dest = await pickDownloadDest();
    if (!dest) return;
    const item: DownloadItem = { path, name: h.Name, isDir: h.IsDir, size: h.Size > 0 ? h.Size : 0, id: h.ID ?? "" };
    enqueue(accountId, [item], dest);
    toast(`Queued ${h.Name}`, "success");
    onClose();
  };

  // Keyboard: ↑/↓ move through commands then hits (in on-screen order), ↵
  // runs/opens the active one. The search input keeps focus throughout.
  const flatHits = useMemo(() => drawn.flatMap((g) => g.hits), [drawn]);
  const total = commands.length + (hasQuery ? flatHits.length : 0);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => setActive(0), [q, scope]);
  useLayoutEffect(() => {
    setRows(ROWS);
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [q, scope, filters]);
  // Moving down with the keys to the last row brings the next ones too.
  useEffect(() => {
    if (active >= total - 5 && flatHits.length < hits.length) setRows((r) => r + ROWS);
  }, [active, total, flatHits.length, hits.length]);
  const actRef = useRef({ active, total, commands, flatHits });
  actRef.current = { active, total, commands, flatHits };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { active: a, total: n, commands: cmds, flatHits: fh } = actRef.current;
      if (!n) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setActive((a + (e.key === "ArrowDown" ? 1 : -1) + n) % n);
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (a < cmds.length) runCommand(cmds[a]);
        else if (fh[a - cmds.length]) void openLocation(fh[a - cmds.length]);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    listRef.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const folderName = folderPath ? folderPath.split("/").pop() : "";
  const scopeLabel =
    scope === "folder"
      ? `in ${folderName || "this folder"}`
      : scope === "drive"
        ? `in ${labelFor(scopeAccount?.id)}`
        : filters.accounts.length
          ? `in ${labelFor(filters.accounts[0])}`
          : "across all drives";
  const runCommand = (c: { run: () => void }) => {
    c.run();
    useSearch.getState().set(""); // a nav command dismisses the search
    onClose();
  };

  let idx = -1; // running index across commands + hits for the active row
  return (
    <div className={`flex max-h-[min(68vh,560px)] min-h-0 flex-col overflow-hidden ${attached ? "" : "rounded-[var(--r-win)] bg-[var(--raised)] shadow-[var(--shadow-pop)]"}`}>
      {/* Scope - where to search, once you've typed something. */}
      {hasQuery && (
        <div className="flex items-center gap-2 px-4 pb-2 pt-1 text-[12.5px]">
          <span className="truncate text-[var(--mut)]">Searching {scopeLabel}</span>
          {loading && <BusyLine kind="search" className="shrink-0" />}
        </div>
      )}

      {hasQuery && (
        <div className="search-filters flex flex-wrap items-center gap-1 px-3 pb-2">
          {scope === "all" && (
            <FilterMenu
              label="Drive"
              icon={<HardDrive size={13} />}
              on={filters.accounts.length > 0}
              value={filters.accounts[0] ?? ""}
              onChange={(v) => setFilters({ accounts: v ? [v] : [] })}
              options={driveOptions}
            />
          )}
          <FilterMenu
            label="Type"
            icon={<FileSearch size={13} />}
            on={filters.kind !== "all"}
            value={filters.kind}
            onChange={(v) => setFilters({ kind: v as KindFilter })}
            options={(Object.keys(KIND_LABEL) as KindFilter[]).map((k) => ({ value: k, label: KIND_LABEL[k], icon: KIND_ICON[k] }))}
          />
          <FilterMenu
            label="Modified"
            icon={<CalendarClock size={13} />}
            on={filters.modified !== "any"}
            value={filters.modified}
            onChange={(v) => setFilters({ modified: v as ModifiedFilter })}
            options={(Object.keys(MODIFIED_LABEL) as ModifiedFilter[]).map((k) => ({ value: k, label: MODIFIED_LABEL[k], icon: MODIFIED_ICON[k] }))}
          />
          {nFilters > 0 && (
            <button className="search-filter-clear" onClick={() => setFilters(NO_FILTERS)}>
              Clear filters
            </button>
          )}
          {nFilters > 0 && rawHits.length > hits.length && (
            <span className="tnum ml-auto text-[11.5px] text-[var(--faint)]">
              {rawHits.length - hits.length} hidden by filters
            </span>
          )}
        </div>
      )}

      <div
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (flatHits.length < hits.length && el.scrollHeight - el.scrollTop - el.clientHeight < 600) setRows((r) => r + ROWS);
        }}
        className="scroll-fade min-h-0 flex-1 overflow-auto border-t border-[var(--line)] p-1.5">
        {/* Commands / quick nav - all of them on focus, filtered as you type. */}
        {commands.length > 0 && (
          <div className="mb-1">
            <div className="search-sec">{hasQuery ? "Commands" : "Jump to"}</div>
            {commands.map((c) => {
              idx++;
              const i = idx;
              return (
                <button
                  key={c.id}
                  data-active={active === i || undefined}
                  onMouseMove={() => setActive(i)}
                  onClick={() => runCommand(c)}
                  className="search-row flex w-full items-center gap-3 rounded-[var(--r-ctl)] px-2.5 py-[7px] text-left"
                >
                  <span className="search-ico">{c.icon}</span>
                  <span className="min-w-0 flex-1 truncate text-[13.5px] text-[var(--ink)]">{c.label}</span>
                  {c.hint && <span className="search-hint">{c.hint}</span>}
                </button>
              );
            })}
          </div>
        )}

        {/* Everything below is file search - only relevant once there's a query. */}
        {hasQuery && (
          <>
            {scope === "folder" && !folderRecursive && scopeAccount && folderPath && (
              <button
                onClick={() => void useIndex.getState().indexFolder(scopeAccount, folderPath)}
                className="mx-1 mb-2 flex w-[calc(100%-8px)] items-center gap-2 rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2 text-left text-[12.5px] text-[var(--mut)] shadow-[inset_0_0_0_1px_var(--edge)] hover:text-[var(--ink)]"
              >
                <FolderSearch size={14} className="shrink-0" /> Only this folder's own files are searched - index it to include every subfolder.
              </button>
            )}

            {loading && results.length === 0 ? (
              <div className="px-2.5 py-1">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="flex items-center gap-3 py-2">
                    <Skeleton className="h-[30px] w-[30px] shrink-0 rounded-[var(--r-sm)]" />
                    <div className="flex flex-1 flex-col gap-1.5">
                      <Skeleton className="h-3" style={{ width: `${30 + ((i * 13) % 45)}%` }} />
                      <Skeleton className="h-2.5 w-24" />
                    </div>
                  </div>
                ))}
              </div>
            ) : error ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-[13px] text-[var(--mut)]">
                <AlertCircle size={18} className="text-[var(--err)]" /> Couldn't search. Check the connection and try again.
              </div>
            ) : results.length === 0 ? (
              commands.length === 0 && (
                <div className="flex flex-col items-center gap-2 py-12 text-center">
                  <span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--well)] text-[var(--mut)]">
                    <FileSearch size={18} />
                  </span>
                  <p className="text-[13px] font-medium text-[var(--ink)]">No matches</p>
                  <p className="text-[12px] text-[var(--mut)]">Nothing {scopeLabel} matches "{q}".</p>
                </div>
              )
            ) : (
              drawn.map(({ id, hits: groupHits, count }) => (
                <div key={id || "unknown"} className="mb-1">
                  <div className="search-sec sticky top-0 z-10 flex items-center gap-1.5 bg-[var(--raised)]">
                    <ProviderIcon provider={(acctById.get(id)?.provider ?? groupHits[0]?.Provider ?? "drive") as Provider} size={12} />
                    <span className="truncate">{labelFor(id)}</span>
                    <span className="tnum text-[var(--faint)]">{count}</span>
                  </div>
                  {groupHits.map((h) => {
                    idx++;
                    const i = idx;
                    return (
                      <HitRow
                        key={`${id}:${h.ID ?? ""}:${h.Path}`} /* one item can show under two paths (shortcuts) */
                        hit={h}
                        account={acctById.get(id)}
                        label={labelFor(id)}
                        q={q}
                        active={active === i}
                        onHover={() => active !== i && setActive(i)}
                        onOpenLocation={openLocation}
                        onPreview={preview}
                        onReview={review}
                        onDownload={download}
                        opening={opening === hitKey(h)}
                      />
                    );
                  })}
                </div>
              ))
            )}
          </>
        )}
      </div>

      {/* Result count (no key hints). */}
      {hasQuery && results.length > 0 && (
        <div className="tnum border-t border-[var(--line)] px-4 py-2 text-right text-[11.5px] text-[var(--mut)]">
          {matches > rawHits.length
            ? nFilters > 0
              ? `${results.length.toLocaleString()} among the best ${rawHits.length.toLocaleString()} of ${matches.toLocaleString()} matches`
              : `The best ${results.length.toLocaleString()} of ${matches.toLocaleString()} results`
            : `${results.length.toLocaleString()} result${results.length === 1 ? "" : "s"}`}
        </div>
      )}
    </div>
  );
}



const KIND_ICON: Record<KindFilter, React.ReactNode> = {
  all: <Asterisk size={14} />,
  folder: <Folder size={14} />,
  video: <FileVideo size={14} />,
  image: <FileImage size={14} />,
  audio: <FileAudio size={14} />,
  document: <FileText size={14} />,
  archive: <FileArchive size={14} />,
};

const MODIFIED_ICON: Record<ModifiedFilter, React.ReactNode> = {
  any: <InfinityIcon size={14} />,
  today: <Clock size={14} />,
  "7d": <CalendarDays size={14} />,
  "30d": <CalendarRange size={14} />,
  year: <Calendar size={14} />,
};
