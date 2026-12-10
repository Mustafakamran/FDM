import { useState } from "react";
import { pixelDissolve } from "../lib/pixel-dissolve";
import { Download, FolderOpen, Link as LinkIcon, Plus, Trash2 } from "lucide-react";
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
import { ContextMenu } from "./ui/ContextMenu";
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
  const [menu, setMenu] = useState<{ x: number; y: number; a: Account } | null>(null);

  const links = accounts.filter((a) => isLinkAccount(a.id));
  const nameOf = (a: Account) => accountLabel(meta[a.id]?.label, a);

  /** Everything in the link: its root folder, into a folder the user picks. */
  const downloadAll = async (a: Account) => {
    const dest = await pickDownloadDest();
    if (!dest) return;
    enqueue(a.id, [{ path: "", name: nameOf(a), isDir: true, size: 0, id: "" }], dest);
    toast(`Queued ${nameOf(a)}`, "success");
  };

  return (
    <div className="scroll-fade flex h-full flex-col gap-[14px] overflow-y-auto pb-6 pl-1 pr-4 pt-3">
      <PageHeader
        title="Shared Links"
        sub={links.length > 0 ? `${links.length} link${links.length === 1 ? "" : "s"} · open one to browse, or download it all` : "Drive and Dropbox folder links you've added."}
        actions={
          <Button variant="primary" onClick={() => setAddOpen(true)}>
            <Plus size={15} /> Add link
          </Button>
        }
      />

      {links.length === 0 ? (
        <EmptyState icon={<LinkIcon size={20} />} title="No shared links yet" body="Paste a Drive or Dropbox folder link to add one." />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-[14px]">
          {links.map((a) => {
            const name = nameOf(a);
            return (
              <article
                key={a.id}
                data-link-id={a.id}
                aria-label={name}
                onDoubleClick={() => selectAccount(a.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ x: e.clientX, y: e.clientY, a });
                }}
                className="ui-card group flex flex-col gap-3 transition-shadow hover:shadow-[var(--shadow-pop)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="relative">
                    <FolderIcon size={46} />
                    <span className="absolute -bottom-1 -right-1.5 grid h-[20px] w-[20px] place-items-center rounded-full bg-[var(--panel)] shadow-[var(--shadow-ring)]">
                      <ProviderIcon provider={a.provider} size={11} />
                    </span>
                  </span>
                  <button
                    onClick={() => setRemoving(a)}
                    aria-label={`Remove ${name}`}
                    data-tip="Remove link"
                    className="icon-btn h-[28px] w-[28px] opacity-0 transition-opacity hover:!text-[var(--err)] focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <div className="min-w-0">
                  <h3 className="line-clamp-2 text-[14.5px] font-medium leading-snug text-[var(--ink)]" title={name}>{name}</h3>
                  <p className="mt-0.5 text-[12px] text-[var(--mut)]">{providerName(a.provider)} link</p>
                </div>
                <div className="mt-auto flex gap-2">
                  <button className="btn primary flex-1 justify-center" onClick={() => void downloadAll(a)} aria-label={`Download ${name}`}>
                    <Download size={14} /> Download
                  </button>
                  <button className="btn" onClick={() => selectAccount(a.id)} aria-label={`Open ${name}`} data-tip="Browse its files">
                    <FolderOpen size={14} /> Open
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "Open", icon: FolderOpen, onClick: () => selectAccount(menu.a.id) },
            { label: "Download everything", icon: Download, onClick: () => void downloadAll(menu.a) },
            { label: "Remove link", icon: Trash2, danger: true, separator: true, onClick: () => setRemoving(menu.a) },
          ]}
        />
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
                  // The card breaks into pixels, then the link goes.
                  const el = document.querySelector<HTMLElement>(`[data-link-id="${CSS.escape(id)}"]`);
                  void (el ? pixelDissolve(el) : Promise.resolve()).then(() => removeAccount(id));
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
