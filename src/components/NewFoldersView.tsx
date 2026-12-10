import { Dialog } from "./ui/Dialog";
import { FolderIcon } from "./ui/FileIcon";
import { useMemo, useState } from "react";
import { FolderClock, Loader2, Download, Pause, Check, HardDrive, Link2, CheckCheck, X, Clock, ArrowDownAZ, ArrowDownWideNarrow, FlaskConical } from "lucide-react";
import { useApp } from "../store/app";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { useNewFolders } from "../lib/use-new-folders";
import { formatBytes, formatDate, formatDateTime } from "../lib/format";
import { ProviderIcon } from "./icons";
import { Button, EmptyState, PageHeader } from "./ui";
import { type MenuItem } from "./ui/ContextMenu";
import { LibraryList, type LibraryGroup, type LibraryItem } from "./ui/LibraryList";
import { StatusBadge } from "./ui/StatusBadge";
import { SharePopover } from "./SharePopover";
import { useFolderStatus, FOLDER_STATUS_META, FOLDER_STATUS_ORDER } from "../store/folder-status";
import { useVisited } from "../store/visited";
import { useNewFoldersBaseline } from "../store/new-folders";
import { isSharedLink } from "../lib/lane";
import { makeMockNewFolders, type MockNewFolders } from "../lib/dev-mock-folders";
import { useTransfers } from "../store/transfers";
import { useToasts } from "../store/toast";
import { pickDownloadDest } from "../lib/ingest";
import type { SizeValue } from "../store/browse";
import type { Account, DownloadItem } from "../lib/tauri/commands";
import type { RcItem } from "../lib/rc/browse";
import type { NewFolderGroup } from "../lib/use-new-folders";

const STATUS_ICON = { downloading: Download, on_hold: Pause, downloaded: Check, copied: HardDrive } as const;

type SortMode = "recent" | "name" | "size";
const SORTS: { key: SortMode; label: string; icon: typeof Clock }[] = [
  { key: "recent", label: "Recent", icon: Clock },
  { key: "name", label: "Name", icon: ArrowDownAZ },
  { key: "size", label: "Size", icon: ArrowDownWideNarrow },
];

/**
 * "New folders" - top-level folders a client has added to any connected drive
 * since it was last seen, that you haven't downloaded yet. Click jumps to the
 * folder in the browser; right-click sets a workflow status (Downloading / On
 * hold / Downloaded / Copied).
 */
export function NewFoldersView() {
  const setView = useApp((s) => s.setView);
  const meta = useAccountMeta((s) => s.byId);
  const { groups, sizeOf, seenAtOf, markAllRead, acknowledgeAll } = useNewFolders();
  const statusByAccount = useFolderStatus((s) => s.byAccount);
  const setFolderStatus = useFolderStatus((s) => s.set);
  const visitedByAccount = useVisited((s) => s.byAccount);
  const [share, setShare] = useState<{ account: Account; item: RcItem; anchor: { x: number; y: number } } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [sort, setSort] = useState<SortMode>("recent");

  // DEV-only sample data (import.meta.env.DEV) so the screen can be reviewed with
  // no live new folders. Held in state + a local "opened" map so Clear / Remove /
  // Mark-read visibly mutate the mock exactly like the real pipeline.
  const [mock, setMock] = useState<MockNewFolders | null>(null);
  const [mockGroups, setMockGroups] = useState<NewFolderGroup[]>([]);
  const [mockOpened, setMockOpened] = useState<Record<string, string[]>>({});
  const mockOn = mock !== null;
  const loadMock = () => { const m = makeMockNewFolders(); setMock(m); setMockGroups(m.groups); setMockOpened(m.openedPaths); };
  const unloadMock = () => { setMock(null); setMockGroups([]); setMockOpened({}); };

  // Effective data source - real pipeline, or the mock when it's loaded.
  const eGroups = mockOn ? mockGroups : groups;
  const eSizeOf = mockOn ? mock!.sizeOf : sizeOf;
  const eSeenAtOf = mockOn ? mock!.seenAtOf : seenAtOf;
  const openedOf = (id: string) => (mockOn ? mockOpened[id] ?? [] : visitedByAccount[id] ?? []);

  const listedCount = eGroups.reduce((n, g) => n + g.folders.length, 0);
  const count = eGroups.reduce((n, g) => { const seen = new Set(openedOf(g.account.id)); return n + g.folders.filter((f) => !seen.has(f.Path)).length; }, 0);
  const totalSize = eGroups.reduce((sum, g) => { for (const f of g.folders) { const s = eSizeOf(g.account.id, f.Path); if (typeof s === "number") sum += s; } return sum; }, 0);
  const allSized = eGroups.every((g) => g.folders.every((f) => typeof eSizeOf(g.account.id, f.Path) === "number"));
  // Split owned drives from shared/linked ones so they don't intermix in one list.
  const owned = eGroups.filter((g) => !isSharedLink(g.account.id));
  const shared = eGroups.filter((g) => isSharedLink(g.account.id));

  // Order folders within a drive by the chosen key (unknown sizes sink last).
  const sortFolders = useMemo(() => {
    return (accountId: string, folders: RcItem[]): RcItem[] => {
      const arr = [...folders];
      if (sort === "name") arr.sort((a, b) => a.Name.localeCompare(b.Name));
      else if (sort === "size") {
        const val = (f: RcItem) => { const s = eSizeOf(accountId, f.Path); return typeof s === "number" ? s : -1; };
        arr.sort((a, b) => val(b) - val(a));
      } else {
        const val = (f: RcItem) => eSeenAtOf(accountId, f.Path) ?? (Date.parse(f.ModTime) || 0);
        arr.sort((a, b) => val(b) - val(a));
      }
      return arr;
    };
  }, [sort, eSizeOf, eSeenAtOf]);

  const driveUnread = (g: NewFolderGroup) => {
    const seen = new Set(openedOf(g.account.id));
    return g.folders.filter((f) => !seen.has(f.Path)).length;
  };
  const driveSize = (g: NewFolderGroup) => {
    let sum = 0, exact = true;
    for (const f of g.folders) { const s = eSizeOf(g.account.id, f.Path); if (typeof s === "number") sum += s; else exact = false; }
    return { sum, exact };
  };

  const markDriveRead = (g: NewFolderGroup) => {
    if (mockOn) setMockOpened((p) => ({ ...p, [g.account.id]: [...new Set([...(p[g.account.id] ?? []), ...g.folders.map((f) => f.Path)])] }));
    else useVisited.getState().markManyVisited(g.account.id, g.folders.map((f) => f.Path));
  };
  const clearDrive = (g: NewFolderGroup) => {
    if (mockOn) setMockGroups((prev) => prev.filter((x) => x.account.id !== g.account.id));
    else useNewFoldersBaseline.getState().acknowledge(g.account.id, g.folders.map((f) => f.Path));
  };
  const removeFolder = (accountId: string, path: string) => {
    if (mockOn) setMockGroups((prev) => prev.map((g) => (g.account.id === accountId ? { ...g, folders: g.folders.filter((f) => f.Path !== path) } : g)).filter((g) => g.folders.length > 0));
    else useNewFoldersBaseline.getState().acknowledge(accountId, [path]);
  };
  // Queue a new folder for download straight from here (pick a destination once).
  const downloadFolder = async (accountId: string, f: RcItem) => {
    if (mockOn) { useToasts.getState().push("Sample data - nothing to download", "info"); return; }
    const dest = await pickDownloadDest();
    if (!dest) return;
    const sz = eSizeOf(accountId, f.Path);
    const item: DownloadItem = { path: f.Path, name: f.Name, isDir: true, size: typeof sz === "number" ? sz : 0, id: f.ID ?? "" };
    useTransfers.getState().enqueue(accountId, [item], dest);
    useToasts.getState().push(`Queued ${f.Name}`, "success");
  };
  const doMarkAllRead = () => {
    if (mockOn) setMockOpened(() => Object.fromEntries(mockGroups.map((g) => [g.account.id, g.folders.map((f) => f.Path)])));
    else markAllRead();
  };
  const doClearAll = () => {
    if (mockOn) setMockGroups([]);
    else acknowledgeAll();
  };

  const menuItems = (account: Account, folder: RcItem): MenuItem[] => {
    const cur = statusByAccount[account.id]?.[folder.Path];
    const items: MenuItem[] = FOLDER_STATUS_ORDER.map((st, i) => ({
      label: cur === st ? `${FOLDER_STATUS_META[st].label} ✓` : `Mark ${FOLDER_STATUS_META[st].label}`,
      icon: STATUS_ICON[st],
      separator: i === 0,
      onClick: () => setFolderStatus(account.id, folder.Path, cur === st ? null : st),
    }));
    items.push({ label: "Copy link", icon: Link2, separator: true, onClick: () => setShare({ account, item: folder, anchor: { x: window.innerWidth / 2, y: window.innerHeight / 3 } }) });
    return items;
  };

  // Each drive is a section of the Files-style list; your drives first, shared/linked ones apart.
  const toGroup = (g: NewFolderGroup, section?: string): LibraryGroup => {
    const label = accountLabel(meta[g.account.id]?.label, g.account);
    const unread = driveUnread(g);
    const { sum, exact } = driveSize(g);
    const opened = new Set(openedOf(g.account.id));
    return {
      key: g.account.id,
      label,
      section,
      collapsible: true,
      title: (
        <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--ink)]">
          <ProviderIcon provider={g.account.provider} size={13} /> {label}
        </span>
      ),
      extra: (
        <span className="flex items-center gap-1.5">
          <span className="chip">{g.folders.length}</span>
          {unread > 0 && <span className="chip !bg-[var(--acc)] font-medium !text-[var(--onacc)]">{unread} new</span>}
          <span className="tnum text-[12px] text-[var(--mut)]">
            {formatBytes(sum)}
            {!exact && "+"}
          </span>
        </span>
      ),
      actions: (
        <>
          {unread > 0 && <MiniBtn icon={Check} title={`Mark ${label} read`} onClick={() => markDriveRead(g)} />}
          <MiniBtn icon={X} title={`Clear ${label}`} onClick={() => clearDrive(g)} />
        </>
      ),
      items: sortFolders(g.account.id, g.folders).map((f): LibraryItem => {
        const status = statusByAccount[g.account.id]?.[f.Path];
        const seen = eSeenAtOf(g.account.id, f.Path);
        const size = eSizeOf(g.account.id, f.Path);
        const when = seen ? formatDateTime(seen) : `Added ${formatDate(f.ModTime)}`;
        const isOpened = opened.has(f.Path);
        return {
          id: `${g.account.id}:${f.Path}`,
          name: f.Name,
          icon: <FolderIcon size={26} />,
          bigIcon: <FolderIcon size={64} />,
          account: label,
          type: "Folder",
          fresh: !isOpened,
          dim: isOpened,
          badge: status ? <StatusBadge status={status} /> : undefined,
          cells: { seen: when, size: <SizeLabel size={size} /> },
          details: [
            { k: "Account", v: label },
            { k: seen ? "Identified" : "Added", v: seen ? formatDateTime(seen) : formatDate(f.ModTime) },
            { k: "Size", v: typeof size === "number" ? formatBytes(size) : size === "error" ? "n/a" : "Working it out…" },
            ...(status ? [{ k: "Status", v: FOLDER_STATUS_META[status].label }] : []),
            ...(isOpened ? [{ k: "Opened", v: "Yes" }] : []),
          ],
          downloadLabel: "Download",
          onOpen: () => {
            if (!mockOn) setView({ kind: "browse", accountId: g.account.id, section: "all", path: f.Path });
          },
          onDownload: () => void downloadFolder(g.account.id, f),
          onRemove: () => removeFolder(g.account.id, f.Path),
          removeLabel: "Remove from recents",
          menu: menuItems(g.account, f),
        };
      }),
    };
  };
  const libGroups: LibraryGroup[] = [
    ...owned.map((g) => toGroup(g, shared.length > 0 ? "Your drives" : undefined)),
    ...shared.map((g) => toGroup(g, "Shared with me")),
  ];

  return (
    <div className="flex h-full flex-col gap-[14px] overflow-hidden pb-3 pl-1 pr-4 pt-3">
      <PageHeader
        title="Recent Folders"
        sub={
          listedCount > 0 ? (
            <>
              {listedCount} folder{listedCount === 1 ? "" : "s"}
              {count > 0 && <> · <span className="font-medium text-[var(--ink)]">{count} new</span></>} ·{" "}
              <span className="tnum">{formatBytes(totalSize)}</span>
              {!allSized && "+"} total
            </>
          ) : (
            "New client folders you haven't downloaded yet."
          )
        }
        actions={
          <>
            {import.meta.env.DEV && (
              <Button variant="secondary" onClick={() => (mockOn ? unloadMock() : loadMock())} data-tip="Dev only: toggle sample data" className={mockOn ? "!text-[var(--warn)]" : ""}>
                <FlaskConical size={15} /> {mockOn ? "Sample on" : "Sample data"}
              </Button>
            )}
            {listedCount > 0 && count > 0 && (
              <Button variant="secondary" onClick={() => doMarkAllRead()} data-tip="Clear the new badges but keep folders listed">
                <Check size={15} /> Mark all read
              </Button>
            )}
            {listedCount > 0 && (
              <Button variant="secondary" onClick={() => setConfirmClear(true)} data-tip="Remove every folder from this list">
                <CheckCheck size={15} /> Clear recents
              </Button>
            )}
          </>
        }
      />

      {listedCount === 0 ? (
        <EmptyState
          icon={<FolderClock size={20} />}
          title="No new folders"
          body="New client folders show up here."
        />
      ) : (
        <LibraryList
          groups={libGroups}
          columns={[
            { key: "seen", label: "Identified", width: "170px", wide: true },
            { key: "size", label: "Size", width: "110px", align: "right" },
          ]}
          toolbar={
            <div className="seg" role="group" aria-label="Sort">
              {SORTS.map((s) => (
                <button key={s.key} onClick={() => setSort(s.key)} className={sort === s.key ? "on" : ""}>
                  <s.icon size={14} /> {s.label}
                </button>
              ))}
            </div>
          }
        />
      )}

      {share && <SharePopover account={share.account} item={share.item} anchor={share.anchor} onClose={() => setShare(null)} />}

      {confirmClear && (
        <Dialog
          onClose={() => setConfirmClear(false)}
          icon={<CheckCheck size={17} />}
          title="Clear recents"
          subtitle={`${listedCount} folder${listedCount === 1 ? "" : "s"} in this list`}
          footer={
            <>
              <button onClick={() => setConfirmClear(false)} className="btn">Cancel</button>
              <button onClick={() => { doClearAll(); setConfirmClear(false); }} className="btn primary">Clear recents</button>
            </>
          }
        >
          They’ll no longer show as new. Folders added later will still appear. To just clear the badge, use “Mark all read” instead.
        </Dialog>
      )}
    </div>
  );
}

/** Compact icon button for row/drive-header actions. */
function MiniBtn({ icon: Icon, title, onClick, className = "" }: { icon: typeof Check; title: string; onClick: (e?: React.MouseEvent) => void; className?: string }) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(e); }}
      data-tip={title}
      aria-label={title}
      className={`flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[var(--r-sm)] text-[var(--mut)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)] ${className}`}
    >
      <Icon size={14} />
    </button>
  );
}

function SizeLabel({ size }: { size: SizeValue | undefined }) {
  if (typeof size === "number") return <span className="tnum shrink-0 text-[13px] text-[var(--ink-soft)]">{formatBytes(size)}</span>;
  if (size === "error") return <span className="shrink-0 text-[12px] text-[var(--faint)]">size n/a</span>;
  return <Loader2 size={14} className="shrink-0 animate-spin text-[var(--faint)]" />;
}
