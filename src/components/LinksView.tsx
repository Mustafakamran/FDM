import { useState } from "react";
import { Link as LinkIcon, Plus, ChevronRight, Trash2, FolderOpen } from "lucide-react";
import { useApp } from "../store/app";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { ProviderIcon, providerName } from "./icons";
import { Button, EmptyState, PageHeader } from "./ui";
import { AddLinkDialog } from "./AddLinkDialog";

/** True for a pasted share-link account (a Drive folder link or a Dropbox link). */
function isLinkAccount(id: string): boolean {
  return id.startsWith("drivelink_") || id.startsWith("dropboxlink_");
}

/**
 * "Shared Links" - every folder share-link the user has pasted in (drivelink_ /
 * dropboxlink_). These piggyback a real account's login and are kept out of the
 * ACCOUNTS list + storage counts, so this screen is where you see how many you've
 * loaded, open them, add more, or remove them.
 */
export function LinksView() {
  const accounts = useApp((s) => s.accounts);
  const selectAccount = useApp((s) => s.selectAccount);
  const removeAccount = useApp((s) => s.removeAccount);
  const meta = useAccountMeta((s) => s.byId);
  const [addOpen, setAddOpen] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);

  const links = accounts.filter((a) => isLinkAccount(a.id));

  return (
    <div className="scroll-fade flex h-full flex-col gap-[14px] overflow-y-auto pb-0 pl-1 pr-4 pt-3">
      <PageHeader
        title="Shared Links"
        sub={
          links.length > 0
            ? `${links.length} link${links.length === 1 ? "" : "s"} added`
            : "Drive and Dropbox folder links you've added."
        }
        actions={
          <Button variant="primary" onClick={() => setAddOpen(true)}>
            <Plus size={15} /> Add link
          </Button>
        }
      />

      {links.length === 0 ? (
        <EmptyState
          icon={<LinkIcon size={20} />}
          title="No shared links yet"
          body="Paste a Drive or Dropbox folder link to add one."
        />
      ) : (
        <div className="ui-panel flex flex-col gap-[2px] p-[6px]">
          {links.map((a) => (
            <div
              key={a.id}
              role="button"
              tabIndex={0}
              onClick={() => selectAccount(a.id)}
              className="group flex w-full cursor-pointer items-center gap-3 rounded-[var(--r-ctl)] px-3 py-[9px] text-left transition-colors hover:bg-[var(--hover)]"
            >
              <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[var(--r-ctl)] bg-[var(--well)]">
                <FolderOpen size={17} className="text-[var(--ink)]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium text-[var(--ink)]">{accountLabel(meta[a.id]?.label, a)}</span>
                <span className="flex items-center gap-1.5 text-[12.5px] text-[var(--mut)]">
                  <ProviderIcon provider={a.provider} size={11} /> {providerName(a.provider)} link
                </span>
              </span>
              {confirm === a.id ? (
                <span className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                  <button onClick={() => { void removeAccount(a.id); setConfirm(null); }} className="btn h-[28px] bg-[var(--errw)] px-2.5 text-[12px] text-[var(--err)] shadow-none">Remove</button>
                  <button onClick={() => setConfirm(null)} className="btn ghost h-[28px] px-2.5 text-[12px] text-[var(--mut)]">Cancel</button>
                </span>
              ) : (
                <button
                  onClick={(e) => { e.stopPropagation(); setConfirm(a.id); }}
                  data-tip="Remove link"
                  aria-label={`Remove ${accountLabel(meta[a.id]?.label, a)}`}
                  className="icon-btn h-[28px] w-[28px] opacity-0 hover:!text-[var(--err)] group-hover:opacity-100"
                >
                  <Trash2 size={14} />
                </button>
              )}
              <ChevronRight size={16} className="shrink-0 text-[var(--faint)] opacity-0 transition-opacity group-hover:opacity-100" />
            </div>
          ))}
        </div>
      )}

      {addOpen && <AddLinkDialog onClose={() => setAddOpen(false)} />}
    </div>
  );
}
