import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { LibraryList, type LibraryGroup, type LibraryItem } from "./ui/LibraryList";
import { FolderLinkIcon } from "./icons";
import { FolderIcon } from "./ui/FileIcon";
import { useApp } from "../store/app";
import { useTransfers } from "../store/transfers";
import { useToasts } from "../store/toast";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { pickDownloadDest } from "../lib/ingest";
import type { Account } from "../lib/tauri/commands";
import { ProviderIcon, providerName } from "./icons";
import { Button, EmptyState, PageHeader } from "./ui";
import { Dialog } from "./ui/Dialog";
import { AddLinkDialog } from "./AddLinkDialog";

/** True for a pasted share-link account (a Drive folder link or a Dropbox link). */
function isLinkAccount(id: string): boolean {
  return id.startsWith("drivelink_") || id.startsWith("dropboxlink_");
}

/**
 * "Shared Links" - every folder share-link the user has added (drivelink_ / dropboxlink_), shown as
 * folders: open one to browse it, or download everything in it with one button. They piggyback a
 * real account's login and are kept out of the Accounts list and storage counts.
 */
export function LinksView() {
  const accounts = useApp((s) => s.accounts);
  const selectAccount = useApp((s) => s.selectAccount);
  const removeAccount = useApp((s) => s.removeAccount);
  const enqueue = useTransfers((s) => s.enqueue);
  const toast = useToasts((s) => s.push);
  const meta = useAccountMeta((s) => s.byId);
  const [addOpen, setAddOpen] = useState(false);
  const [removing, setRemoving] = useState<Account | null>(null);

  const links = accounts.filter((a) => isLinkAccount(a.id));
  const nameOf = (a: Account) => accountLabel(meta[a.id]?.label, a);

  /** Everything in the link: its root folder, into a folder the user picks. */
  const downloadAll = async (a: Account) => {
    const dest = await pickDownloadDest();
    if (!dest) return;
    enqueue(a.id, [{ path: "", name: nameOf(a), isDir: true, size: 0, id: "" }], dest);
    toast(`Queued ${nameOf(a)}`, "success");
  };

  const item = (a: Account): LibraryItem => {
    const name = nameOf(a);
    const badge = (size: number, badgeSize: number) => (
      <span className="relative inline-block">
        <FolderIcon size={size} />
        <span
          className="absolute -bottom-1 -right-1.5 grid place-items-center rounded-full bg-[var(--panel)] shadow-[var(--shadow-ring)]"
          style={{ width: badgeSize + 9, height: badgeSize + 9 }}
        >
          <ProviderIcon provider={a.provider} size={badgeSize} />
        </span>
      </span>
    );
    return {
      id: a.id,
      name,
      icon: badge(26, 9),
      bigIcon: badge(64, 14),
      account: providerName(a.provider),
      type: `${providerName(a.provider)} link`,
      onOpen: () => selectAccount(a.id),
      onDownload: () => void downloadAll(a),
      onRemove: () => setRemoving(a),
      removeLabel: "Remove link",
    };
  };
  // Grouped by where the links live.
  const groups: LibraryGroup[] = (["drive", "dropbox"] as const)
    .map((p) => ({ p, list: links.filter((a) => a.provider === p) }))
    .filter((g) => g.list.length > 0)
    .map(({ p, list }) => ({
      key: p,
      label: `${providerName(p)} links`,
      title: (
        <span className="inline-flex items-center gap-1.5">
          <ProviderIcon provider={p} size={12} /> {providerName(p)} links
        </span>
      ),
      items: list.map(item),
    }));

  return (
    <div className="flex h-full flex-col gap-[14px] overflow-hidden pb-3 pl-1 pr-4 pt-3">
      <PageHeader
        title="Shared Links"
        sub={links.length > 0 ? "Drive and Dropbox folder links - double-click to browse, or download everything in one" : "Drive and Dropbox folder links you've added."}
        actions={
          <Button variant="primary" onClick={() => setAddOpen(true)}>
            <Plus size={15} /> Add link
          </Button>
        }
      />

      {links.length === 0 ? (
        <EmptyState icon={<FolderLinkIcon size={20} />} title="No shared links yet" body="Paste a Drive or Dropbox folder link to add one." />
      ) : (
        <LibraryList groups={groups} />
      )}

      {removing && (
        <Dialog
          onClose={() => setRemoving(null)}
          tone="danger"
          icon={<Trash2 size={17} />}
          title="Remove this link?"
          subtitle={nameOf(removing)}
          footer={
            <>
              <button className="btn" onClick={() => setRemoving(null)}>Cancel</button>
              <button
                className="btn danger-solid"
                onClick={() => {
                  const id = removing.id;
                  setRemoving(null);
                  void removeAccount(id);
                }}
              >
                Remove link
              </button>
            </>
          }
        >
          It leaves FDM&apos;s Shared Links. Nothing in {providerName(removing.provider)} is deleted, and you can add the link again anytime.
        </Dialog>
      )}

      {addOpen && <AddLinkDialog onClose={() => setAddOpen(false)} />}
    </div>
  );
}
