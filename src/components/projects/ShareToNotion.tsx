import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { notionPostComment } from "../../lib/tauri/projects";
import { dropboxShareLink, shareInfo, type Account } from "../../lib/tauri/commands";
import { toParts } from "../../lib/projects/mentions";
import { namesFor, useLinkNames } from "../../lib/projects/open-render";
import { useProjects } from "../../store/projects";
import { useHome } from "../../store/home";
import { useToasts } from "../../store/toast";
import { PickProject } from "../ReviewNotion";
import { ProviderIcon } from "../icons";
import { Dialog } from "../ui/Dialog";
import { FileIcon } from "../ui/FileIcon";
import { MentionArea, postsAs } from "./CommentBox";
import { ProjectBar, useProjectFor, useTaggedText } from "./NotionTarget";

export interface SharedItem { path: string; name: string; isDir: boolean; id?: string }

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Dropbox files or folders, linked in a comment on their project's Notion card. A link they have
 * already is used; otherwise one is made, and only when Send is pressed.
 */
export function ShareToNotion({ account, items, onClose }: { account: Account; items: SharedItem[]; onClose: () => void }) {
  const author = useHome((s) => s.userName);
  const { card, matches, choose } = useProjectFor(items[0]);
  const { text, picked, setPicked, type } = useTaggedText(card?.id, "");
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Whether anyone gets to see something they couldn't before. Undefined: not known.
  const [fresh, setFresh] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    Promise.all(items.map((i) => shareInfo(account.id, { path: i.path, id: i.id ?? "", isDir: i.isDir }))).then((l) => alive && setFresh(l.some((s) => !s?.link?.url)), () => {});
    return () => void (alive = false);
    // The items don't change while the dialog is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = async () => {
    if (!card || busy) return;
    setBusy(true);
    setError("");
    try {
      const links = [];
      for (const i of items) {
        const link = await dropboxShareLink(account.id, i.path);
        useLinkNames.getState().learn(link, i.name);
        links.push({ text: i.name, link });
      }
      const words = toParts(text, picked, await namesFor(text));
      // Each link on a line of its own, where FDM shows it as a card.
      const parts = [...words, ...links.flatMap((l, n) => (n || words.length ? [{ text: "\n" }, l] : [l]))];
      await notionPostComment(card.id, parts, author || null);
      void useProjects.getState().refreshComments(card.id);
      useToasts.getState().push(`Shared to ${card.name}`, "success");
      onClose();
    } catch (e) {
      setError(said(e));
      setBusy(false);
    }
  };

  if (picking) return <PickProject title="Choose the project" file={items[0].name} matches={matches} onPick={(p) => { choose(p); setPicking(false); }} onClose={() => setPicking(false)} />;
  return (
    <Dialog
      onClose={onClose}
      busy={busy}
      width={560}
      title="Share link to Notion"
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn primary" onClick={() => void send()} disabled={busy || !card}>
            {busy && <Loader2 size={14} className="animate-spin" />} Share
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <ProjectBar card={card} busy={busy} onChange={() => setPicking(true)} />
        <ul className="flex max-h-[200px] flex-col gap-1.5 overflow-y-auto" aria-label="What's shared">
          {items.map((i) => (
            <li key={i.path} className="link-card">
              <FileIcon name={i.name} isDir={i.isDir} size={20} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--ink)]" title={i.path}>{i.name}</span>
              <ProviderIcon provider="dropbox" size={14} />
            </li>
          ))}
        </ul>
        {card && <div className="flex"><MentionArea cardId={card.id} text={text} onText={type} picked={picked} onPicked={setPicked} busy={busy} onSubmit={() => void send()} placeholder="Add a comment, or @ to tag someone…" note={postsAs(author)} /></div>}
        {error && <p role="alert" className="text-[12.5px] text-[var(--err)] [overflow-wrap:anywhere]">{error}</p>}
        <p className="text-[12.5px] text-[var(--mut)]">
          {fresh === false ? (items.length > 1 ? "Uses the links they already have." : "Uses the link it already has.") : "Sharing makes a Dropbox link if there isn't one yet. Anyone with it can view and download."}
        </p>
      </div>
    </Dialog>
  );
}
