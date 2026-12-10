import { useEffect } from "react";
import { HardDrive } from "lucide-react";
import { useApp } from "../store/app";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { useSharedDrives } from "../store/shared-drives";
import { useDriveTabs } from "../store/drive-tabs";
import { pickDownloadDest } from "../lib/ingest";
import { downloadTeamDrive } from "../lib/drive-link";
import { ProviderIcon } from "./icons";
import { EmptyState, PageHeader } from "./ui";
import { LibraryList, type LibraryGroup } from "./ui/LibraryList";

/** A Shared Drive's icon: a drive tile (row size or details-panel size). */
function DriveTile({ size }: { size: number }) {
  return (
    <span
      className="grid shrink-0 place-items-center rounded-[22%] bg-[var(--accw)] text-[var(--acc)]"
      style={{ width: size, height: size }}
    >
      <HardDrive size={Math.round(size * 0.55)} />
    </span>
  );
}

/**
 * "Shared Drives" - the client Google Shared Drives (Team Drives) each connected Google Drive can
 * reach, which live outside "Shared with me" and so never appear in a normal listing. Laid out like
 * the Files list, grouped under the account that reaches them; double-click to browse one (the
 * Shared Drive dock), or download a whole drive. (Opening does NOT add a sidebar account.)
 */
export function SharedDrivesView() {
  const accounts = useApp((s) => s.accounts);
  const meta = useAccountMeta((s) => s.byId);
  const byAccount = useSharedDrives((s) => s.byAccount);
  const loading = useSharedDrives((s) => s.loading);
  const refresh = useSharedDrives((s) => s.refresh);
  const openDrive = useDriveTabs((s) => s.open);
  // Real Google Drive accounts only - the parents (not drivelink_/teamdrive_ links).
  const drives = accounts.filter((a) => a.provider === "drive" && a.id.startsWith("drive_"));
  const ids = drives.map((a) => a.id).join("|");

  // Served from cache, refreshed in the background so re-opening the screen is instant.
  useEffect(() => {
    for (const id of ids.split("|").filter(Boolean)) void refresh(id);
  }, [ids, refresh]);

  const groups: LibraryGroup[] = drives.map((account) => {
    const label = accountLabel(meta[account.id]?.label, account);
    const list = byAccount[account.id]?.list;
    return {
      key: account.id,
      label,
      title: (
        <span className="inline-flex items-center gap-1.5">
          <ProviderIcon provider={account.provider} size={12} /> {label}
        </span>
      ),
      loading: list === undefined,
      refreshing: !!loading[account.id],
      onRefresh: () => void refresh(account.id),
      empty: "No Shared Drives available to this account.",
      items: (list ?? []).map((d) => ({
        id: `${account.id}:${d.id}`,
        name: d.name,
        icon: <DriveTile size={26} />,
        bigIcon: <DriveTile size={64} />,
        account: label,
        type: "Shared Drive",
        onOpen: () => openDrive(account, d),
        onDownload: () =>
          void pickDownloadDest().then((dest) => {
            if (dest) void downloadTeamDrive(account.id, d.name, d.id, dest);
          }),
      })),
    };
  });

  return (
    <div className="flex h-full flex-col gap-[14px] overflow-hidden pb-3 pl-1 pr-4 pt-3">
      <PageHeader title="Shared Drives" sub="Team drives your Google accounts can reach - double-click to browse, or download a whole drive" />
      {drives.length === 0 ? (
        <EmptyState icon={<HardDrive size={20} />} title="No Google Drive connected" body="Connect a Google Drive account to see them." />
      ) : (
        <LibraryList groups={groups} />
      )}
    </div>
  );
}
