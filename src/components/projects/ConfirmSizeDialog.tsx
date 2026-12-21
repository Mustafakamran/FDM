import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { notionPostComment, notionReviewCard, type NotionProject, type Person } from "../../lib/tauri/projects";
import type { Account } from "../../lib/tauri/commands";
import { folderSize } from "../../lib/rc/browse";
import { matchProjects } from "../../lib/projects/review-match";
import { toParts } from "../../lib/projects/mentions";
import { drawSizes, filesText } from "../../lib/projects/size-picture";
import { formatBytes } from "../../lib/format";
import { useProjects } from "../../store/projects";
import { useHome } from "../../store/home";
import { useTheme } from "../../store/theme";
import { useToasts } from "../../store/toast";
import { PickProject, useLiveMatches } from "../ReviewNotion";
import { StatusPill } from "../NotionStatus";
import { Dialog } from "../ui/Dialog";
import { MentionArea, postsAs } from "./CommentBox";

/** A folder to confirm; its size and count when FDM already has them (they're counted again anyway). */
export interface SizedFolder { path: string; name: string; date: string; bytes?: number; files?: number }

const WORDS = "Confirm GB and total file";
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Only a clear match is chosen for you: the couple's names in the folder (see matchProjects). */
const SURE = 70;

/**
 * Folders' sizes and file counts, posted on a project's Notion card as a picture for the account
 * manager to confirm. Counted fresh from the cloud; nothing is posted until Send.
 */
export function ConfirmSizeDialog({ account, folders, project, onClose }: { account: Account; folders: SizedFolder[]; project?: NotionProject; onClose: () => void }) {
  const author = useHome((s) => s.userName);
  const projects = useProjects((s) => s.projects);
  // Projects may not have been opened yet this session.
  useEffect(() => {
    const st = useProjects.getState();
    if (!st.projectsLoaded && !st.loading) void st.sync({ quiet: true });
  }, []);
  // Matched by the folder's name as if it were a file, so the couple's names there count the most.
  const live = useLiveMatches(folders[0].name, !project);
  const matches = useMemo(() => {
    const all = [...projects, ...live.filter((l) => !projects.some((x) => x.id === l.id))];
    return matchProjects(`${folders[0].path}/${folders[0].name}`, all);
  }, [projects, live, folders]);
  const [chosen, setChosen] = useState<NotionProject | null>(project ?? null);
  const card = chosen ?? (matches[0]?.score >= SURE ? matches[0].project : null);
  const [picking, setPicking] = useState(false);

  // ---- the numbers
  const [counted, setCounted] = useState<Record<string, { bytes: number; files: number }>>({});
  const [failed, setFailed] = useState("");
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let alive = true;
    setFailed("");
    void (async () => {
      for (const f of folders) {
        try {
          const r = await folderSize(account, f.path);
          if (!alive) return;
          setCounted((c) => ({ ...c, [f.path]: { bytes: r.bytes, files: r.count } }));
        } catch (e) {
          if (alive) setFailed(said(e));
          return;
        }
      }
    })();
    return () => void (alive = false);
    // The folders don't change while the dialog is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again]);
  const rows = folders.map((f) => ({ name: f.name, date: f.date, ...(counted[f.path] ?? { bytes: f.bytes ?? -1, files: f.files ?? -1 }) }));
  const known = rows.every((r) => r.bytes >= 0 && r.files >= 0);
  const fresh = folders.every((f) => counted[f.path]);
  const key = JSON.stringify(rows);
  const dark = useTheme((s) => s.theme) === "dark";
  const picture = useMemo(() => (known ? drawSizes(rows, dark) : ""), [known, key, dark]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the words: the card's account manager is tagged until something else is typed
  const [text, setText] = useState(WORDS);
  const [picked, setPicked] = useState<Person[]>([]);
  const typed = useRef(false);
  const id = card?.id;
  useEffect(() => {
    if (!id) return;
    let alive = true;
    notionReviewCard(id).then((c) => {
      if (!alive || typed.current) return;
      const who = c?.accountManagers ?? [];
      setPicked(who);
      setText([...who.map((w) => `@${w.name}`), WORDS].join(" "));
    }, () => {});
    return () => void (alive = false);
  }, [id]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    if (!card || !picture || busy) return;
    setBusy(true);
    setError("");
    try {
      await notionPostComment(card.id, toParts(text, picked), author || null, { name: `${folders[0].name.replace(/[^\p{L}\p{N} &+._-]/gu, "").trim().slice(0, 80) || "Folder"} size.png`, base64: picture.slice(picture.indexOf(",") + 1) });
      useToasts.getState().push(`Size sent to ${card.name}`, "success");
      onClose();
    } catch (e) {
      setError(said(e));
    } finally {
      setBusy(false);
    }
  };

  if (picking) return <PickProject title="Choose the project" file={folders[0].name} matches={matches.map((m) => m.project)} onPick={(p) => { setChosen(p); setPicking(false); }} onClose={() => setPicking(false)} />;
  return (
    <Dialog
      onClose={onClose}
      busy={busy}
      width={560}
      title="Confirm size in Notion"
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn primary" onClick={() => void send()} disabled={busy || !card || !fresh || !text.trim()}>
            {busy && <Loader2 size={14} className="animate-spin" />} Send
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <div className="flex min-h-[46px] items-center gap-3 rounded-[var(--r-inner)] bg-[var(--well)] px-3 py-2">
          {card ? (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-medium text-[var(--ink)]">{card.name}</span>
                <span className="block truncate text-[12px] text-[var(--mut)]">{card.client || "No client"}</span>
              </span>
              <StatusPill name={card.progress} />
            </>
          ) : (
            <span className="flex-1 text-[13px] text-[var(--mut)]">FDM isn&apos;t sure which project this is</span>
          )}
          <button type="button" className={`link-act ${card ? "" : "!text-[var(--ink)]"}`} disabled={busy} onClick={() => setPicking(true)}>{card ? "Change" : "Choose project"}</button>
        </div>

        {picture ? (
          <img src={picture} alt={rows.map((r) => `${r.name}: ${filesText(r.files)}, ${formatBytes(r.bytes)}`).join("; ")} className={`w-full rounded-[var(--r-inner)] transition-opacity ${fresh ? "" : "opacity-60"}`} />
        ) : (
          <div className="h-[66px] animate-pulse rounded-[var(--r-inner)] bg-[var(--well)]" />
        )}
        {failed ? (
          <p role="alert" className="flex items-start justify-between gap-3 text-[12.5px] text-[var(--err)]">
            <span className="min-w-0 [overflow-wrap:anywhere]">Couldn&apos;t count the files: {failed}</span>
            <button type="button" className="shrink-0 font-medium text-[var(--ink)]" onClick={() => setAgain((n) => n + 1)}>Try again</button>
          </p>
        ) : !fresh ? (
          <p className="flex items-center gap-2 text-[12.5px] text-[var(--mut)]"><Loader2 size={13} className="animate-spin" /> Counting the files in the cloud. A large folder can take a minute.</p>
        ) : null}

        {card && <div className="flex"><MentionArea cardId={card.id} text={text} onText={(t) => { typed.current = true; setText(t); }} picked={picked} onPicked={setPicked} busy={busy} onSubmit={() => void send()} note={postsAs(author)} error={error} /></div>}
      </div>
    </Dialog>
  );
}
