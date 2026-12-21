import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type MouseEvent as ReactMouseEvent } from "react";
import { matches } from "../lib/shortcuts";
import { PaneGlyph } from "./ui/PaneGlyph";
import { SidebarUpdate } from "./SidebarUpdate";
import { UiUpdateCard } from "./WhatsNewDialog";
import {
  Plus,
  Copy,
  Home,
  FolderOpen,
  ArrowDownUp,
  AlertCircle,
  Trash2,
  Loader2,
  FolderClock,
  Gauge,
  History,
  HardDrive,
  MonitorPlay,
  MoreHorizontal,
  Pencil,
  FolderSearch,
  ArrowUp,
  ArrowDown,
  Cloud,
  ChevronDown,
  Usb,
  UserRound,
  Users,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useApp } from "../store/app";
import { useTransfers } from "../store/transfers";
import { useStorage, type Storage } from "../store/storage";
import { useAccountMeta, accountLabel, type Meta } from "../store/account-meta";
import { useIndex, type IndexEntry } from "../store/index-store";
import { useAccountOrder, orderAccounts } from "../store/account-order";
import { copyAndTell } from "./ui/CopyText";
import { ContextMenu, type MenuItem } from "./ui/ContextMenu";
import { FolderLinkIcon, NotionIcon, ProviderIcon, providerName } from "./icons";
import { useSettings, notionReady } from "../store/settings";
import { getSecret, SECRET_KEYS } from "../lib/tauri/commands";
import { useProjects } from "../store/projects";
import { SyncRing } from "./projects/SyncStatus";
import { DEFAULT_SIDEBAR_ORDER, normalizeOrder, type SidebarItem } from "../lib/sidebar-order";
import { useSortable } from "../lib/use-sortable";
import { useDriveName } from "../lib/projects/use-drive-name";
import type { ExtDrive } from "../lib/tauri/projects";
import { Skeleton } from "./ui";
import { AddAccountDialog } from "./AddAccountDialog";
import { formatBytes } from "../lib/format";
import { useNewFolders } from "../lib/use-new-folders";
import { isSharedLink, myDriveOf } from "../lib/lane";
import { openMyDrive } from "../lib/drive-link";
import type { Account, Provider } from "../lib/tauri/commands";

const ICON = { size: 18 } as const;

function readFlag(key: string, on: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : v === on;
  } catch {
    return fallback;
  }
}
function writeFlag(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

export function Sidebar() {
  const { view, accounts, accountsLoaded, selectAccount, removeAccount, showTransfers, showNewFolders, showShared, showLinks, showLocalReviews, showConnection, showDownloadHistory, showProjects, showDrives, setView } = useApp(
    useShallow((s) => ({
      view: s.view,
      accounts: s.accounts,
      accountsLoaded: s.accountsLoaded,
      selectAccount: s.selectAccount,
      removeAccount: s.removeAccount,
      showTransfers: s.showTransfers,
      showNewFolders: s.showNewFolders,
      showShared: s.showShared,
      showLinks: s.showLinks,
      showLocalReviews: s.showLocalReviews,
      showConnection: s.showConnection,
      showDownloadHistory: s.showDownloadHistory,
      showProjects: s.showProjects,
      showDrives: s.showDrives,
      setView: s.setView,
    })),
  );
  // Projects and Drives only make sense once Notion is connected (database + saved token).
  const showNotion = useSettings(notionReady);
  const notionDbId = useSettings((s) => s.notionDbId);
  const notionTokenSet = useSettings((s) => s.notionTokenSet);
  useEffect(() => {
    // A token saved before this flag existed: look for it once in the keychain.
    if (!notionDbId || notionTokenSet) return;
    let alive = true;
    getSecret(SECRET_KEYS.notion)
      .then((t) => { if (alive && t?.trim()) useSettings.getState().setNotionTokenSet(true); })
      .catch(() => {});
    return () => { alive = false; };
  }, [notionDbId, notionTokenSet]);
  const linkCount = accounts.filter((a) => a.id.startsWith("drivelink_") || a.id.startsWith("dropboxlink_")).length;
  const newFolderCount = useNewFolders().count;
  const jobs = useTransfers((s) => s.jobs);
  const queue = useTransfers((s) => s.queue);
  const uploads = useTransfers((s) => s.uploads);
  const storage = useStorage((s) => s.byAccount);
  const fetchStorage = useStorage((s) => s.fetch);
  const meta = useAccountMeta((s) => s.byId);
  const indexEntries = useIndex((s) => s.byAccount);
  const emailErrors = useAccountMeta((s) => s.errors);
  const fetchEmail = useAccountMeta((s) => s.fetchEmail);
  const [addProvider, setAddProvider] = useState<Provider | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  // Collapse to a 60px icon rail (remembered). Toggled by the Home-row button,
  // the rail button, Cmd/Ctrl+\, or a double-click on empty sidebar space.
  const [collapsed, setCollapsed] = useState(() => readFlag("fdm.sidebar", "collapsed", false));
  // The Accounts group is a fold (like TimerOS's Projects). It folds shut while
  // the sidebar is still wide BEFORE the rail narrows (and reopens after it
  // widens), so nothing inside the list ever snaps to rail layout mid-motion.
  const [acctOpen, setAcctOpen] = useState(() => readFlag("fdm.accounts", "open", true));
  const [foldShown, setFoldShown] = useState(() => !readFlag("fdm.sidebar", "collapsed", false));
  const busy = useRef(false);

  const setSide = useCallback((c: boolean) => {
    writeFlag("fdm.sidebar", c ? "collapsed" : "open");
    setCollapsed(c);
  }, []);
  const toggleCollapsed = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    const release = (ms: number) => setTimeout(() => (busy.current = false), ms);
    if (!collapsed) {
      setFoldShown(false);
      if (acctOpen) {
        setTimeout(() => setSide(true), 170);
        release(560);
      } else {
        setSide(true);
        release(380);
      }
    } else {
      setSide(false);
      setTimeout(() => setFoldShown(true), 200);
      release(560);
    }
  }, [collapsed, acctOpen, setSide]);
  const [drivesOpen, setDrivesOpen] = useState(() => readFlag("fdm.drives", "open", true));
  const toggleDrives = () =>
    setDrivesOpen((o) => {
      writeFlag("fdm.drives", o ? "closed" : "open");
      return !o;
    });
  const extDrives = useProjects((s) => s.drives);
  const toggleAccounts = () => {
    if (collapsed) {
      // From the rail: expand first, then the group opens with it.
      if (!acctOpen) {
        setAcctOpen(true);
        writeFlag("fdm.accounts", "open");
      }
      toggleCollapsed();
      return;
    }
    setAcctOpen((o) => {
      writeFlag("fdm.accounts", o ? "closed" : "open");
      return !o;
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matches(e, "app.sidebar")) {
        e.preventDefault();
        toggleCollapsed();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleCollapsed]);
  const onSidebarDblClick = (e: ReactMouseEvent) => {
    if ((e.target as HTMLElement).closest("button, input, a, [role='menu'], .acct-row")) return;
    window.getSelection()?.removeAllRanges();
    toggleCollapsed();
  };

  useEffect(() => {
    for (const a of accounts) {
      if (isSharedLink(a.id)) continue; // links piggyback a real account's quota
      void fetchStorage(a);
      void fetchEmail(a.id);
    }
  }, [accounts, fetchStorage, fetchEmail]);

  const activeAccount = view.kind === "browse" ? view.accountId : null;

  // Recomputed every 1s tick while a download runs (jobs/queue change).
  const transferCount = useMemo(() => {
    const active = jobs.filter((j) => !j.finished && !j.cancelled).length;
    return active + queue.filter((q) => !q.paused).length + uploads.filter((u) => !u.finished && !u.cancelled).length;
  }, [jobs, queue, uploads]);

  const goFiles = () => {
    if (activeAccount) return;
    if (accounts[0]) selectAccount(accounts[0].id);
  };

  // Stable callbacks so AccountRow's memoization holds across the 1s re-renders
  // this component gets while a download is active.
  const toggleConfirmRemove = useCallback((id: string) => setConfirmRemove((c) => (c === id ? null : id)), []);
  const handleRemove = useCallback(
    (id: string) => {
      void removeAccount(id);
      setConfirmRemove(null);
    },
    [removeAccount],
  );

  // User-arranged account order. Shared/linked drives (teamdrive_*/drivelink_*)
  // are reached from Shared Drives / Shared Links, so they don't clutter the list.
  const accountOrder = useAccountOrder((s) => s.order);
  const orderedAccounts = useMemo(() => orderAccounts(accounts, accountOrder).filter((a) => !isSharedLink(a.id)), [accounts, accountOrder]);
  const onMoveAccount = useCallback(
    (id: string, dir: -1 | 1) => useAccountOrder.getState().move(id, dir, orderedAccounts.map((a) => a.id)),
    [orderedAccounts],
  );

  // Drag to reorder accounts and drives, like the items above.
  const acctIds = useMemo(() => orderedAccounts.map((a) => a.id), [orderedAccounts]);
  const acctSort = useSortable(acctIds, (next) => useAccountOrder.getState().setOrder(next));
  const driveOrder = useAccountOrder((s) => s.driveOrder);
  const orderedDrives = useMemo(() => orderAccounts(extDrives.map((d) => ({ ...d, id: d.path })), driveOrder), [extDrives, driveOrder]);
  const driveIds = useMemo(() => orderedDrives.map((d) => d.id), [orderedDrives]);
  const driveSort = useSortable(driveIds, (next) => useAccountOrder.getState().setDriveOrder(next));
  // Google Drive accounts open their sub-menu (My Drive / Shared with me) on click; you pick one.
  const [openDrive, setOpenDrive] = useState<string | null>(null);
  const toggleDrive = useCallback((id: string) => setOpenDrive((cur) => (cur === id ? null : id)), []);
  // Arriving in an account's My Drive / Shared with me from elsewhere opens its sub-menu once;
  // after that only clicking the account opens or closes it.
  const activeDriveBase = activeAccount?.startsWith("mydrive_") ? activeAccount.slice(2) : activeAccount?.startsWith("drive_") ? activeAccount : null;
  useEffect(() => {
    if (activeDriveBase) setOpenDrive(activeDriveBase);
  }, [activeDriveBase]);
  const fold = acctOpen && foldShown;
  // The open account (or its My Drive): the tree line from Accounts down to it is drawn in the accent.
  const activeAcctIdx = orderedAccounts.findIndex((a) => activeAccount === a.id || activeAccount === myDriveOf(a.id));
  const drivesFold = drivesOpen && foldShown;

  // A Shared Link folder that's open: it shows as a row under Shared Links (like accounts under
  // Accounts), and Shared Links - not Files - is the lit item. The last one is kept while the row
  // folds away.
  const openLink =
    view.kind === "browse" && (view.accountId.startsWith("drivelink_") || view.accountId.startsWith("dropboxlink_"))
      ? accounts.find((a) => a.id === view.accountId)
      : undefined;
  const lastLink = useRef(openLink);
  if (openLink) lastLink.current = openLink;
  const shownLink = openLink ?? lastLink.current;
  const shownLinkName = shownLink ? accountLabel(meta[shownLink.id]?.label, shownLink) : "";
  // Same for an open Shared Drive (a teamdrive_ entry): a row under Shared Drives.
  const openTeam = view.kind === "browse" && view.accountId.startsWith("teamdrive_") ? accounts.find((a) => a.id === view.accountId) : undefined;
  const lastTeam = useRef(openTeam);
  if (openTeam) lastTeam.current = openTeam;
  const shownTeam = openTeam ?? lastTeam.current;
  const shownTeamName = shownTeam ? accountLabel(meta[shownTeam.id]?.label, shownTeam) : "";

  // Reorderable sidebar items (Home stays first, Accounts last); Projects and Drives only with Notion.
  const navItems: Partial<Record<SidebarItem, ReactNode>> = {
    files: <NavRow icon={<FolderOpen {...ICON} />} label="Files" active={view.kind === "browse" && !openLink && !openTeam} collapsed={collapsed} onClick={goFiles} />,
    recent: <NavRow icon={<FolderClock {...ICON} />} label="Recent Folders" active={view.kind === "new-folders"} collapsed={collapsed} onClick={showNewFolders} count={newFolderCount} />,
    shared: (
      <>
        <NavRow icon={<HardDrive {...ICON} />} label="Shared Drives" active={view.kind === "shared" || !!openTeam} collapsed={collapsed} onClick={showShared} />
        <div className={`s-fold ${openTeam ? "open" : ""}`}>
          <div>
            <div className="acct-list flex flex-col gap-[2px] pb-1 pt-[2px]">
              {shownTeam && (
                <div className="acct-row s-sub-row">
                  <span className="acct-branch" aria-hidden />
                  <button
                    onClick={() => setView({ kind: "browse", accountId: shownTeam.id, section: "all", path: "" })}
                    aria-label={shownTeamName}
                    data-tip={collapsed ? shownTeamName : undefined}
                    className="acct-item s-sub-item flex h-[36px] items-center gap-[10px] overflow-hidden rounded-[var(--r-ctl)] bg-[var(--accw)] pl-[11px] pr-2 text-left"
                  >
                    <HardDrive size={14} className="shrink-0 text-[var(--mut)]" />
                    <span className="truncate text-[12.5px] font-medium text-[var(--ink)]">{shownTeamName}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </>
    ),
    links: (
      <>
        <NavRow icon={<FolderLinkIcon {...ICON} />} label="Shared Links" active={view.kind === "links" || !!openLink} collapsed={collapsed} onClick={showLinks} count={linkCount} />
        <div className={`s-fold ${openLink ? "open" : ""}`}>
          <div>
            <div className="acct-list flex flex-col gap-[2px] pb-1 pt-[2px]">
              {shownLink && (
                <div className="acct-row s-sub-row">
                  <span className="acct-branch" aria-hidden />
                  <button
                    onClick={() => setView({ kind: "browse", accountId: shownLink.id, section: "all", path: "" })}
                    aria-label={shownLinkName}
                    data-tip={collapsed ? shownLinkName : undefined}
                    className="acct-item s-sub-item flex h-[36px] items-center gap-[10px] overflow-hidden rounded-[var(--r-ctl)] bg-[var(--accw)] pl-[11px] pr-2 text-left"
                  >
                    <ProviderIcon provider={shownLink.provider} size={14} />
                    <span className="truncate text-[12.5px] font-medium text-[var(--ink)]">{shownLinkName}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </>
    ),
    reviews: <NavRow icon={<MonitorPlay {...ICON} />} label="Local reviews" active={view.kind === "local-reviews"} collapsed={collapsed} onClick={showLocalReviews} />,
    transfers: <NavRow icon={<ArrowDownUp {...ICON} />} label="Transfers" active={view.kind === "transfers"} collapsed={collapsed} onClick={() => showTransfers()} count={transferCount} />,
  };
  if (showNotion) {
    navItems.projects = <NavRow icon={<NotionIcon {...ICON} />} label="Projects" active={view.kind === "projects"} collapsed={collapsed} onClick={showProjects} trailing={<SyncRing />} />;
    navItems.drives = (
      <>
            {/* Drives: a fold-out group like Accounts - each connected drive is a row. */}
        <button
          onClick={() => (collapsed ? showDrives() : toggleDrives())}
          data-tip={collapsed ? "Drives" : undefined}
          aria-expanded={drivesFold}
          aria-label="Drives"
          className={`s-row ${view.kind === "drives" && collapsed ? "on" : drivesFold && !collapsed ? "is-open" : ""}`}
        >
          <Usb {...ICON} />
          <span className="s-label s-fade">Drives</span>
          <span className="chip s-fade">{extDrives.length}</span>
          <span className="s-fade -mr-0.5 flex shrink-0 text-[var(--mut)]">
            <ChevronDown size={15} className={`transition-transform duration-300 ease-[var(--ease-out)] ${drivesFold ? "" : "-rotate-90"}`} />
          </span>
        </button>
        <div className={`s-fold ${drivesFold ? "open" : ""}`}>
          <div>
            <div className="acct-list flex flex-col gap-[2px] pb-1 pt-[2px]">
              {extDrives.length === 0 ? (
                <div className="py-2 pl-[38px] pr-3 text-[12px] text-[var(--faint)]">No drive connected</div>
              ) : (
                (() => {
                  const activeIdx = view.kind === "drives" ? orderedDrives.findIndex((d) => (view.drivePath ?? extDrives[0].path) === d.path) : -1;
                  return orderedDrives.map((d, i) => (
                    <DriveRow
                      key={d.path}
                      drive={d}
                      path={i < activeIdx ? "above" : i === activeIdx ? "on" : undefined}
                      sortProps={driveSort.itemProps(d.id)}
                      onOpen={() => showDrives(d.path)}
                    />
                  ));
                })()
              )}
            </div>
          </div>
        </div>
      </>
    );
  }
  const savedOrder = useSettings((s) => s.sidebarOrder);
  const setSidebarOrder = useSettings((s) => s.setSidebarOrder);
  const sidebarOrder = normalizeOrder(savedOrder, DEFAULT_SIDEBAR_ORDER.filter((k) => navItems[k] !== undefined));
  const sortable = useSortable(sidebarOrder, (next) => setSidebarOrder(next));

  // Home stays lit while one of its own screens (Connection, Download history) is open.
  const homeActive = view.kind === "home" || view.kind === "connection" || view.kind === "download-history";
  return (
    <aside data-collapsed={collapsed || undefined} onDoubleClick={onSidebarDblClick} className="side ui-panel flex shrink-0 flex-col">
      <nav className="flex flex-col gap-[2px]">
        {/* Home carries the collapse toggle at its right edge (TimerOS). */}
        <div className={`s-row-wrap relative ${homeActive ? "on" : ""}`}>
          <NavRow icon={<Home {...ICON} />} label="Home" active={homeActive} collapsed={collapsed} onClick={() => setView({ kind: "home" })} />
          <button onClick={toggleCollapsed} data-tip="Collapse sidebar" aria-label="Collapse sidebar" className="s-tg">
            <PaneGlyph side="left" open={!collapsed} />
          </button>
        </div>
        {/* Connection and Download history live under Home: the open one's row appears (on the same
            tree line as Accounts and Drives) while its screen is open. */}
        <div className={`s-fold ${view.kind === "connection" || view.kind === "download-history" ? "open" : ""}`}>
          <div>
            <div className="acct-list flex flex-col gap-[2px] pb-1 pt-[2px]">
              <div className="acct-row s-sub-row">
                <span className="acct-branch" aria-hidden />
                {view.kind === "download-history" ? (
                  <button
                    onClick={showDownloadHistory}
                    aria-label="Download history"
                    data-tip={collapsed ? "Download history" : undefined}
                    className="acct-item s-sub-item flex h-[36px] items-center gap-[10px] overflow-hidden rounded-[var(--r-ctl)] bg-[var(--accw)] pl-[11px] pr-2 text-left"
                  >
                    <History size={14} className="shrink-0 text-[var(--mut)]" />
                    <span className="truncate text-[12.5px] font-medium text-[var(--ink)]">Download history</span>
                  </button>
                ) : (
                  <button
                    onClick={showConnection}
                    aria-label="Connection"
                    data-tip={collapsed ? "Connection" : undefined}
                    className="acct-item s-sub-item flex h-[36px] items-center gap-[10px] overflow-hidden rounded-[var(--r-ctl)] bg-[var(--accw)] pl-[11px] pr-2 text-left"
                  >
                    <Gauge size={14} className="shrink-0 text-[var(--mut)]" />
                    <span className="truncate text-[12.5px] font-medium text-[var(--ink)]">Connection</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
        {/* Everything between Home and Accounts can be dragged into the user's order. */}
        {sidebarOrder.map((id) => (
          <div key={id} {...sortable.itemProps(id)} className="s-sortable">
            {navItems[id]}
          </div>
        ))}
        {/* Accounts: a fold-out group (TimerOS "Projects"). */}
        <button onClick={toggleAccounts} data-tip={collapsed ? "Accounts" : undefined} aria-expanded={fold} className={`s-row ${fold && !collapsed ? "is-open" : ""}`}>
          <Cloud {...ICON} />
          <span className="s-label s-fade">Accounts</span>
          <span className="chip s-fade">{orderedAccounts.length}</span>
          <span className="s-fade -mr-0.5 flex shrink-0 text-[var(--mut)]">
            <ChevronDown size={15} className={`transition-transform duration-300 ease-[var(--ease-out)] ${fold ? "" : "-rotate-90"}`} />
          </span>
        </button>
      </nav>

      <div className={`s-fold min-h-0 ${fold ? "open" : ""}`}>
        <div className="sidebar-scroll scroll-fade">
          <div className="acct-list flex flex-col gap-[2px] pb-1 pt-[2px]">
            {!accountsLoaded && accounts.length === 0
              ? Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="flex h-[46px] items-center gap-2.5 pl-[11px]">
                    <Skeleton className="h-[26px] w-[26px] rounded-[var(--r-sm)]" />
                    <Skeleton className="h-3 w-28" />
                  </div>
                ))
              : accountsLoaded && accounts.length === 0
                ? <div className="px-4 py-4 text-[12.5px] text-[var(--mut)]">No accounts yet. Add Google Drive or Dropbox below.</div>
                : null}

            {orderedAccounts.map((a, i) => (
              <AccountRow
                key={a.id}
                account={a}
                path={i < activeAcctIdx ? "above" : i === activeAcctIdx ? "on" : undefined}
                sortProps={acctSort.itemProps(a.id)}
                expanded={openDrive === a.id}
                onToggleDrive={toggleDrive}
                isActive={activeAccount === a.id && !a.id.startsWith("drive_")}
                drivePart={
                  !a.id.startsWith("drive_")
                    ? undefined
                    : activeAccount === a.id
                      ? "shared"
                      : activeAccount === myDriveOf(a.id)
                        ? "my"
                        : null
                }
                storage={storage[a.id]}
                meta={meta[a.id]}
                indexEntry={indexEntries[a.id]}
                emailError={emailErrors[a.id]}
                confirming={confirmRemove === a.id}
                onSelect={selectAccount}
                onRemove={handleRemove}
                onRetryEmail={fetchEmail}
                onToggleConfirm={toggleConfirmRemove}
                onMove={onMoveAccount}
              />
            ))}
            <AddAccountRow onPick={setAddProvider} />
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1" />

      {/* Software update: lives here, follows the sidebar's collapse. */}
      <UiUpdateCard collapsed={collapsed} />
      <SidebarUpdate collapsed={collapsed} />

      {/* Rail toggle grows in above the bottom row when collapsed. */}
      <button onClick={toggleCollapsed} data-tip="Expand sidebar" aria-label="Expand sidebar" className="s-row s-rail">
        <PaneGlyph side="left" open={!collapsed} size={19} />
      </button>

      {addProvider && <AddAccountDialog provider={addProvider} onClose={() => setAddProvider(null)} />}
    </aside>
  );
}

function NavRow({ icon, label, active, collapsed, onClick, count, trailing }: { icon: ReactNode; label: string; active?: boolean; collapsed?: boolean; onClick: () => void; count?: number; trailing?: ReactNode }) {
  return (
    <button onClick={onClick} data-tip={collapsed ? label : undefined} aria-label={label} aria-current={active ? "page" : undefined} className={`s-row ${active ? "on" : ""}`}>
      {icon}
      <span className="s-label s-fade">{label}</span>
      {trailing}
      {count != null && count > 0 && (
        <>
          <span className={`chip s-fade ${active ? "!bg-[color-mix(in_srgb,var(--onacc)_14%,transparent)] !text-[var(--onacc)]" : ""}`}>{count}</span>
          <span className="s-dot" />
        </>
      )}
    </button>
  );
}

/**
 * One account row (TimerOS project row): provider chip, name, storage %, and a
 * hairline usage bar. Memoized - Sidebar re-renders every 1s during a download
 * but a row's own data usually hasn't changed on that tick.
 */
/** Small storage-usage ring for an account row; amber once nearly full. */
function UsageRing({ pct }: { pct: number }) {
  const R = 7;
  const C = 2 * Math.PI * R;
  const full = pct >= 90;
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" className="-rotate-90" data-tip={`${pct}% used`}>
      <circle cx="9" cy="9" r={R} fill="none" stroke="var(--edge-strong)" strokeWidth="2.2" />
      <circle
        cx="9"
        cy="9"
        r={R}
        fill="none"
        stroke={full ? "var(--warn)" : "var(--acc)"}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeDasharray={`${Math.max(pct, 2) * C / 100} ${C}`}
        style={{ transition: "stroke-dasharray 0.7s var(--ease-out)" }}
      />
    </svg>
  );
}

/** Compact size for the narrow sidebar: "475 GB", "5 TB", "1.8 TB". */
function shortBytes(n: number): string {
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  const v = n >= 100 || Number.isInteger(n) ? Math.round(n) : Math.round(n * 10) / 10;
  return `${v} ${units[i]}`;
}

const PROVIDERS: Provider[] = ["drive", "dropbox"];

/** The last branch of the Accounts tree: opens into the services an account can be added from. */
function AddAccountRow({ onPick }: { onPick: (p: Provider) => void }) {
  const [open, setOpen] = useState(false);
  const pick = (p: Provider) => {
    setOpen(false);
    onPick(p);
  };
  return (
    <div className="acct-row">
      <span className="acct-branch" aria-hidden />
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Add account"
        className="acct-item flex h-[40px] items-center gap-[10px] overflow-hidden rounded-[var(--r-ctl)] pl-[11px] pr-2 text-left text-[var(--mut)] transition-colors duration-150 hover:bg-[var(--hover)] hover:text-[var(--ink)]"
      >
        <span className="flex w-[18px] shrink-0 justify-center">
          <Plus size={15} className={`transition-transform duration-300 ease-[var(--ease-out)] ${open ? "rotate-45" : ""}`} />
        </span>
        <span className="s-fade truncate text-[12.5px] font-medium">Add account</span>
      </button>
      <div className={`s-fold ${open ? "open" : ""}`} inert={!open}>
        <div>
          <div className="acct-sub" role="group" aria-label="Add an account from">
            {PROVIDERS.map((p) => (
              <div key={p} className="acct-sub-row">
                <span className="acct-sub-branch" aria-hidden />
                <button className="acct-sub-item" onClick={() => pick(p)}>
                  <ProviderIcon provider={p} size={14} />
                  <span className="acct-name truncate">{providerName(p)}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A connected external drive in the sidebar: same tree row as an account (name, used of total, ring). */
function DriveRow({
  drive: d,
  path,
  sortProps,
  onOpen,
}: {
  drive: ExtDrive;
  path?: "above" | "on";
  sortProps?: ReturnType<ReturnType<typeof useSortable>["itemProps"]>;
  onOpen: () => void;
}) {
  const used = Math.max(0, d.total - d.free);
  const pct = d.total > 0 ? Math.min(100, Math.round((used / d.total) * 100)) : null;
  const shown = useDriveName(d.name);
  return (
    <div {...sortProps} className={`acct-row ${path ? `path-${path}` : ""}`}>
      <span className="acct-branch" aria-hidden />
      <div
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(e) => e.key === "Enter" && onOpen()}
        aria-label={`${shown}, ${shortBytes(used)} of ${shortBytes(d.total)}`}
        data-tip={shown !== d.name ? `${d.name} · ${formatBytes(d.free)} free` : `${formatBytes(d.free)} free`}
        className={`acct-item flex h-[40px] cursor-pointer items-center gap-[10px] overflow-hidden rounded-[var(--r-ctl)] pl-[11px] pr-2 text-left transition-colors duration-150 ${
          path === "on" ? "is-open" : "hover:bg-[var(--hover)]"
        }`}
      >
        <span className="flex w-[18px] shrink-0 justify-center text-[var(--mut)]">
          <HardDrive size={14} />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="acct-name truncate text-[12.5px] font-medium text-[var(--ink)]">{shown}</div>
          <div className="tnum mt-[1px] truncate text-[11px] text-[var(--mut)]">
            {shortBytes(used)} of {shortBytes(d.total)}
          </div>
        </div>
        {pct != null && (
          <span className="flex shrink-0 items-center">
            <UsageRing pct={pct} />
          </span>
        )}
      </div>
    </div>
  );
}

const AccountRow = memo(function AccountRow({
  account: a,
  isActive,
  storage: st,
  meta: m,
  indexEntry: ie,
  emailError,
  confirming,
  onSelect,
  onRemove,
  onRetryEmail,
  onToggleConfirm,
  onMove,
  drivePart,
  path,
  sortProps,
  expanded,
  onToggleDrive,
}: {
  account: Account;
  isActive: boolean;
  /** Google Drive accounts: which of My Drive / Shared with me is open (null: neither). */
  drivePart?: "my" | "shared" | null;
  /** Where this row sits on the accent line to the open account. */
  path?: "above" | "on";
  /** Google Drive: sub-menu opened by clicking the account (it also stays open while one is shown). */
  expanded?: boolean;
  onToggleDrive?: (id: string) => void;
  /** Drag-to-reorder wiring (useSortable). */
  sortProps?: ReturnType<ReturnType<typeof useSortable>["itemProps"]>;
  storage?: Storage;
  meta?: Meta;
  indexEntry?: IndexEntry;
  emailError?: string;
  confirming: boolean;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onRetryEmail: (id: string, force?: boolean) => void;
  onToggleConfirm: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
}) {
  const isDrive = drivePart !== undefined;
  const subOpen = !!expanded;
  const press = () => (isDrive && onToggleDrive ? onToggleDrive(a.id) : onSelect(a.id));
  const indexing = ie && (ie.status === "crawling" || ie.status === "loading");
  const pct = st && st.total > 0 ? Math.min(100, Math.round((st.used / st.total) * 100)) : null;
  const idxPct = indexing && ie!.progress.total > 0 ? Math.round((ie!.progress.done / ie!.progress.total) * 100) : null;
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState("");
  const name = accountLabel(m?.label, a);
  const commitRename = () => {
    const v = renameVal.trim();
    if (v) useAccountMeta.getState().setLabel(a.id, v);
    setRenaming(false);
  };
  const tip = st && st.total > 0 ? `${m?.email ? m.email + " · " : ""}${formatBytes(st.used)} of ${formatBytes(st.total)}` : (m?.email ?? providerName(a.provider));

  return (
    <div {...sortProps} className={`acct-row ${path ? `path-${path}` : ""}`}>
      {/* Tree branch: tick (or the last row's rounded elbow) + dot. */}
      <span className="acct-branch" aria-hidden />
      <div
        role="button"
        tabIndex={0}
        onClick={press}
        onKeyDown={(e) => e.key === "Enter" && press()}
        aria-expanded={isDrive ? subOpen : undefined}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenuPos({ x: e.clientX, y: e.clientY });
        }}
        data-tip={tip}
        className={`acct-item group relative flex h-[40px] cursor-pointer items-center gap-[10px] overflow-hidden rounded-[var(--r-ctl)] pl-[11px] pr-2 transition-colors duration-150 ${
          isActive ? "is-open" : "hover:bg-[var(--hover)]"
        }`}
      >
        <span className="flex w-[18px] shrink-0 justify-center">
          <ProviderIcon provider={a.provider} size={14} />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          {renaming ? (
            <input
              autoFocus
              value={renameVal}
              onChange={(e) => setRenameVal(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") commitRename();
                else if (e.key === "Escape") setRenaming(false);
              }}
              onBlur={commitRename}
              className="field h-[24px] w-full px-1.5 text-[13px]"
            />
          ) : (
            <>
              <div className="acct-name truncate text-[12.5px] font-medium text-[var(--ink)]">{name}</div>
              <div className="tnum mt-[1px] truncate text-[11px] text-[var(--mut)]">
                {indexing
                  ? `Indexing${idxPct != null ? ` · ${idxPct}%` : "…"}`
                  : st && st.total > 0
                    ? `${shortBytes(st.used)} of ${shortBytes(st.total)}`
                    : providerName(a.provider)}
              </div>
            </>
          )}
        </div>
        {/* Usage ring (or indexing spinner / email-lookup retry) - hidden on hover for the menu. */}
        <span className="flex shrink-0 items-center group-hover:hidden">
          {indexing ? (
            <Loader2 size={14} className="animate-spin text-[var(--mut)]" />
          ) : !m?.email && emailError && pct == null ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRetryEmail(a.id, true);
              }}
              data-tip={emailError}
              aria-label="Email lookup failed, retry"
              className="text-[var(--warn)] hover:text-[var(--ink)]"
            >
              <AlertCircle size={13} />
            </button>
          ) : pct != null ? (
            <UsageRing pct={pct} />
          ) : null}
        </span>
        <button
          aria-label={`${a.label} options`}
          data-tip="Options"
          onClick={(e) => {
            e.stopPropagation();
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setMenuPos({ x: r.right, y: r.bottom + 4 });
          }}
          className="hidden h-6 w-6 shrink-0 items-center justify-center rounded-[calc(6px*var(--r-scale))] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)] group-hover:flex"
        >
          <MoreHorizontal size={15} />
        </button>
      </div>

      {menuPos && (
        <ContextMenu
          x={menuPos.x}
          y={menuPos.y}
          onClose={() => setMenuPos(null)}
          items={
            [
              {
                label: "Rename",
                icon: Pencil,
                onClick: () => {
                  setRenameVal(name);
                  setRenaming(true);
                },
              },
              { label: "Copy name", icon: Copy, onClick: () => copyAndTell(name) },
              { label: "Move up", icon: ArrowUp, onClick: () => onMove(a.id, -1) },
              { label: "Move down", icon: ArrowDown, onClick: () => onMove(a.id, 1) },
              { label: "Re-index", icon: FolderSearch, onClick: () => useIndex.getState().recrawl(a) },
              { label: "Remove", icon: Trash2, danger: true, separator: true, onClick: () => onToggleConfirm(a.id) },
            ] as MenuItem[]
          }
        />
      )}

      {/* Google Drive: My Drive and Shared with me, one level down, while the account is open. */}
      {drivePart !== undefined && (
        <div className={`s-fold ${subOpen ? "open" : ""}`}>
          <div>
            <div className="acct-sub" role="group" aria-label={`${name} folders`}>
              {(
                [
                  { key: "my", label: "My Drive", Icon: UserRound, go: () => void openMyDrive(a.id, name) },
                  { key: "shared", label: "Shared with me", Icon: Users, go: () => onSelect(a.id) },
                ] as const
              ).map(({ key, label, Icon, go }, i) => (
                <div
                  key={key}
                  className={`acct-sub-row ${drivePart === key ? "path-on" : drivePart === "shared" && i === 0 ? "path-above" : ""}`}
                >
                  <span className="acct-sub-branch" aria-hidden />
                  <button
                    onClick={go}
                    aria-current={drivePart === key ? "page" : undefined}
                    className={`acct-sub-item ${drivePart === key ? "on" : ""}`}
                  >
                    <Icon size={14} />
                    <span className="acct-name truncate">{label}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {confirming && (
        <div className="flex items-center gap-2 py-1.5 pl-[47px] text-[12.5px]">
          <span className="text-[var(--mut)]">Remove?</span>
          <button
            className="font-medium text-[var(--err)]"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(a.id);
            }}
          >
            Confirm
          </button>
          <button
            className="text-[var(--mut)] hover:text-[var(--ink)]"
            onClick={(e) => {
              e.stopPropagation();
              onToggleConfirm(a.id);
            }}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
});
