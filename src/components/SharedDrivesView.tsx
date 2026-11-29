import { useEffect } from "react";
import { HardDrive, Download, ChevronRight, RefreshCw } from "lucide-react";
import { useApp } from "../store/app";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { useSharedDrives } from "../store/shared-drives";
import { useDriveTabs } from "../store/drive-tabs";
import { pickDownloadDest } from "../lib/ingest";
import { downloadTeamDrive } from "../lib/drive-link";
import { type Account, type SharedDrive } from "../lib/tauri/commands";
import { ProviderIcon } from "./icons";
import { CardHead, EmptyState, PageHeader } from "./ui";

/**
 * "Shared Drives" - the client Google Shared Drives (Team Drives) each connected
 * Google Drive can reach, which live outside "Shared with me" and so never appear
 * in a normal listing. Grouped under their parent drive; open one to browse and
 * download its files/folders in the full file browser, or download the whole
 * drive. (Opening does NOT add a sidebar account.)
 */
export function SharedDrivesView() {
  const accounts = useApp((s) => s.accounts);
  const meta = useAccountMeta((s) => s.byId);
  // Real Google Drive accounts only - the parents (not drivelink_/teamdrive_ links).
  const drives = accounts.filter((a) => a.provider === "drive" && a.id.startsWith("drive_"));
  // Opening a drive is handled app-wide by the Shared Drive dock (a persistent
  // tab rail + slide-over rendered in the shell), so it survives screen changes.
  const openDrive = useDriveTabs((s) => s.open);

  return (
    <div className="scroll-fade flex h-full flex-col gap-[14px] overflow-y-auto pb-0 pl-1 pr-4 pt-3">
      <PageHeader title="Shared Drives" sub="Team drives your Google accounts can access." />

      {drives.length === 0 ? (
        <EmptyState
          icon={<HardDrive size={20} />}
          title="No Google Drive connected"
          body="Connect a Google Drive account to see them."
        />
      ) : (
        <div className="flex flex-col gap-[14px]">
          {drives.map((account) => (
            <DriveGroup key={account.id} account={account} label={accountLabel(meta[account.id]?.label, account)} onOpen={(drive) => openDrive(account, drive)} />
          ))}
        </div>
      )}
    </div>
  );
}

/** One parent Google Drive → the Shared Drives it can access (served from cache,
 *  refreshed in the background so re-opening the screen is instant). */
function DriveGroup({ account, label, onOpen }: { account: Account; label: string; onOpen: (drive: SharedDrive) => void }) {
  const cached = useSharedDrives((s) => s.byAccount[account.id]);
  const loading = useSharedDrives((s) => s.loading[account.id]);
  const refresh = useSharedDrives((s) => s.refresh);
  const drives = cached?.list;

  useEffect(() => { void refresh(account.id); }, [account.id, refresh]);

  return (
    <div className="ui-card">
      <CardHead
        title={
          <span className="flex items-center gap-2">
            <ProviderIcon provider={account.provider} size={16} /> {label}
          </span>
        }
        sub={drives ? `${drives.length} Shared Drive${drives.length === 1 ? "" : "s"}` : "Loading Shared Drives…"}
        actions={
          <button onClick={() => void refresh(account.id)} data-tip="Refresh" aria-label="Refresh Shared Drives" className="icon-btn">
            <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
          </button>
        }
        className="mb-2"
      />
      <div className="-mx-[10px] -mb-[8px] flex flex-col gap-[2px]">
        {drives === undefined ? (
          // First-ever fetch (no cache yet): skeleton rows instead of a spinner wall.
          <>
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3 px-3 py-[9px]">
                <span className="h-[34px] w-[34px] shrink-0 skeleton rounded-[var(--r-ctl)]" />
                <span className="flex-1"><span className="block h-3 w-40 skeleton rounded" /></span>
              </div>
            ))}
          </>
        ) : drives.length === 0 ? (
          <div className="px-3 py-3 text-[13px] text-[var(--mut)]">No Shared Drives available to this account.</div>
        ) : (
          drives.map((d) => <TeamDriveRow key={d.id} account={account} drive={d} onOpen={() => onOpen(d)} />)
        )}
      </div>
    </div>
  );
}

/** A Shared Drive row - click to browse it in the slide-over; download the whole drive. */
function TeamDriveRow({ account, drive, onOpen }: { account: Account; drive: SharedDrive; onOpen: () => void }) {
  const download = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const dest = await pickDownloadDest();
    if (!dest) return;
    void downloadTeamDrive(account.id, drive.name, drive.id, dest);
  };
  return (
    <button
      onClick={onOpen}
      className="group flex w-full items-center gap-3 rounded-[var(--r-ctl)] px-3 py-[9px] text-left transition-colors hover:bg-[var(--hover)]"
    >
      <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[var(--r-ctl)] bg-[var(--well)]">
        <HardDrive size={17} className="text-[var(--ink)]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium text-[var(--ink)]">{drive.name}</span>
        <span className="block truncate text-[12.5px] text-[var(--mut)]">Shared Drive · click to browse</span>
      </span>
      <span
        role="button"
        tabIndex={0}
        onClick={download}
        onKeyDown={(e) => { if (e.key === "Enter") void download(e as unknown as React.MouseEvent); }}
        data-tip="Download drive"
        aria-label={`Download ${drive.name}`}
        className="icon-btn opacity-0 group-hover:opacity-100"
      >
        <Download size={15} />
      </span>
      <ChevronRight size={16} className="shrink-0 text-[var(--faint)] opacity-0 transition-opacity group-hover:opacity-100" />
    </button>
  );
}
