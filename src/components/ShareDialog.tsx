import { useEffect, useState } from "react";
import { Check, Globe, Link2, Loader2, Lock, UserPlus, Users } from "lucide-react";
import { Dialog } from "./ui/Dialog";
import { FilterMenu, type FilterOption } from "./ui/FilterMenu";
import {
  shareInfo,
  shareInvite,
  shareSetLink,
  shareUpdate,
  type Account,
  type ShareInfo,
  type ShareItemRef,
  type SharePerson,
  type ShareRole,
} from "../lib/tauri/commands";
import { providerName } from "./icons";
import { copyText } from "../lib/clipboard";
import { parseEmails } from "../lib/share-emails";

const ROLE_LABEL: Record<ShareRole, string> = { owner: "Owner", editor: "Editor", commenter: "Commenter", viewer: "Viewer" };

/**
 * Share a Google Drive or Dropbox file or folder: invite people with a role, see who has access
 * and change or remove it, and set who the link works for. Every change goes straight to the
 * provider; the list reloads from its answer.
 */
export function ShareDialog({ account, item, name, onClose }: { account: Account; item: ShareItemRef; name: string; onClose: () => void }) {
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [emails, setEmails] = useState("");
  const [inviteRole, setInviteRole] = useState<ShareRole>("viewer");
  const [notify, setNotify] = useState(true);
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    shareInfo(account.id, item)
      .then((i) => alive && setInfo(i))
      .catch((e) => alive && setErr(msg(e)));
    return () => {
      alive = false;
    };
  }, [account.id, item]);

  const run = async (key: string, f: () => Promise<ShareInfo>) => {
    setBusy(key);
    setErr("");
    try {
      setInfo(await f());
      return true;
    } catch (e) {
      setErr(msg(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const list = parseEmails(emails);
  const invite = async () => {
    if (!list.valid.length) return;
    const ok = await run("invite", () => shareInvite(account.id, item, list.valid, inviteRole, message, notify));
    if (ok) {
      setEmails("");
      setMessage("");
    }
  };

  const copyLink = async () => {
    let url = info?.link.url ?? "";
    // Dropbox: no link yet - make one that keeps the current access (never a surprise public link).
    if (!url && info) {
      const next = await shareSetLink(account.id, item, info.link.access, info.link.role).catch((e) => {
        setErr(msg(e));
        return null;
      });
      if (!next) return;
      setInfo(next);
      url = next.link.url;
    }
    if (!url) return;
    await copyText(url).catch(() => setErr("Couldn't copy the link."));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const roleOpts = (info?.roles ?? ["viewer", "editor"]).map<FilterOption>((r) => ({ value: r, label: ROLE_LABEL[r] }));
  const manage = !!info?.canManage;

  return (
    <Dialog
      onClose={onClose}
      width={540}
      icon={<Users size={17} />}
      title={`Share “${name}”`}
      subtitle={providerName(account.provider)}
      footer={
        <>
          <button className="btn" onClick={() => void copyLink()} disabled={!info || busy !== null}>
            {copied ? <Check size={15} /> : <Link2 size={15} />} {copied ? "Link copied" : "Copy link"}
          </button>
          <span className="flex-1" />
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      {!info && !err && (
        <div className="flex items-center gap-2 py-6 text-[13px] text-[var(--mut)]">
          <Loader2 size={15} className="animate-spin" /> Checking who has access…
        </div>
      )}
      {err && <p className="share-err">{err}</p>}

      {info && (
        <div className="flex flex-col gap-5">
          {manage && (
            <section>
              <div className="share-invite">
                <UserPlus size={15} className="shrink-0 text-[var(--mut)]" />
                <input
                  value={emails}
                  onChange={(e) => setEmails(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void invite()}
                  placeholder="Add people by email"
                  aria-label="Emails to invite"
                  className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none"
                />
                <FilterMenu label="Role" icon={null} value={inviteRole} options={roleOpts.filter((o) => o.value !== "owner")} on onChange={(v) => setInviteRole(v as ShareRole)} />
              </div>
              {list.invalid.length > 0 && <p className="share-hint is-bad">Not an email address: {list.invalid.join(", ")}</p>}
              {list.valid.length > 0 && (
                <div className="mt-2.5 flex flex-col gap-2">
                  <label className="flex items-center gap-2 text-[12.5px] text-[var(--ink-soft)]">
                    <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Send them an email
                  </label>
                  {notify && (
                    <textarea
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      placeholder="Message (optional)"
                      rows={2}
                      className="field resize-none px-3 py-2 text-[13px]"
                    />
                  )}
                  <div className="flex justify-end">
                    <button className="btn primary" onClick={() => void invite()} disabled={busy !== null}>
                      {busy === "invite" ? <Loader2 size={15} className="animate-spin" /> : <UserPlus size={15} />} Invite {list.valid.length > 1 ? `${list.valid.length} people` : ""}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          <section>
            <div className="share-label">People with access</div>
            {info.people.length === 0 ? (
              <p className="share-hint">Only you, so far.</p>
            ) : (
              <ul className="share-people">
                {info.people.map((p) => (
                  <PersonRow
                    key={p.id}
                    p={p}
                    roles={roleOpts}
                    editable={manage && p.role !== "owner" && !p.isYou}
                    busy={busy === p.id}
                    onRole={(r) => void run(p.id, () => shareUpdate(account.id, item, p.id, r as ShareRole | "remove"))}
                  />
                ))}
              </ul>
            )}
          </section>

          <section>
            <div className="share-label">General access</div>
            <div className="share-general">
              <span className={`share-gicon ${info.link.access === "anyone" ? "is-open" : ""}`}>
                {info.link.access === "anyone" ? <Globe size={16} /> : <Lock size={16} />}
              </span>
              <div className="min-w-0 flex-1">
                {manage ? (
                  <FilterMenu
                    label="Access"
                    icon={null}
                    value={info.link.access}
                    on
                    options={[
                      { value: "restricted", label: "Only people with access" },
                      { value: "anyone", label: "Anyone with the link" },
                    ]}
                    onChange={(v) => void run("link", () => shareSetLink(account.id, item, v as "restricted" | "anyone", info.link.role === "owner" ? "viewer" : info.link.role))}
                  />
                ) : (
                  <div className="text-[13px] font-medium">{info.link.access === "anyone" ? "Anyone with the link" : "Only people with access"}</div>
                )}
                <div className="share-hint mt-0.5">
                  {info.link.access === "anyone" ? `Anyone on the internet with the link can ${verb(info.link.role)}.` : "Only the people above can open it with the link."}
                </div>
              </div>
              {busy === "link" ? (
                <Loader2 size={15} className="animate-spin text-[var(--mut)]" />
              ) : (
                info.link.access === "anyone" &&
                manage &&
                account.provider === "drive" && (
                  <FilterMenu
                    label="Role"
                    icon={null}
                    value={info.link.role}
                    on
                    options={roleOpts.filter((o) => o.value !== "owner")}
                    onChange={(v) => void run("link", () => shareSetLink(account.id, item, "anyone", v as ShareRole))}
                  />
                )
              )}
            </div>
          </section>
        </div>
      )}
    </Dialog>
  );
}

function PersonRow({ p, roles, editable, busy, onRole }: { p: SharePerson; roles: FilterOption[]; editable: boolean; busy: boolean; onRole: (r: string) => void }) {
  return (
    <li className="share-person">
      <span className="share-avatar" aria-hidden style={{ background: avatarColor(p.email || p.name) }}>
        {(p.name || p.email).trim().charAt(0).toUpperCase()}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] font-medium text-[var(--ink)]">
          {p.name}
          {p.isYou && <span className="font-normal text-[var(--mut)]"> (you)</span>}
          {p.pending && <span className="share-pending">Invited</span>}
        </div>
        {p.email && p.email !== p.name && <div className="truncate text-[12px] text-[var(--mut)]">{p.email}</div>}
      </div>
      {busy ? (
        <Loader2 size={15} className="animate-spin text-[var(--mut)]" />
      ) : editable ? (
        <FilterMenu
          label="Role"
          icon={null}
          value={p.role}
          on
          options={[...roles.filter((o) => o.value !== "owner"), { value: "remove", label: "Remove access", group: " " }]}
          onChange={onRole}
        />
      ) : (
        <span className="text-[12.5px] text-[var(--mut)]">{ROLE_LABEL[p.role]}</span>
      )}
    </li>
  );
}

function verb(r: ShareRole): string {
  return r === "editor" ? "edit" : r === "commenter" ? "comment" : "view";
}

function msg(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  // An interface update running on an app from before sharing existed.
  if (/share_\w+.*not found|not found.*share_/i.test(m)) return "Sharing needs the latest FDM. Install the update, then try again.";
  return m;
}

/** A steady pastel per person, so the same person always gets the same colour. */
function avatarColor(seed: string): string {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 52%)`;
}
