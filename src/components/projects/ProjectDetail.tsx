import { CopyButton } from "../ui/CopyText";
import { People } from "../ui/Avatar";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useKept } from "../../lib/kept";
import { AlertCircle, Check, ChevronRight, ExternalLink, HardDrive, Link as LinkIcon, Trash2 } from "lucide-react";
import { useProjects } from "../../store/projects";
import { safeFolderName } from "../../lib/projects/match";
import { allSourcesDone, newSourceUrls, projectStage, type SourceState } from "../../lib/projects/pipeline";
import type { NotionProject } from "../../lib/tauri/projects";
import { AsyncButton } from "../ui/AsyncButton";
import { Dialog } from "../ui/Dialog";
import type { Row } from "./model";
import { ActionButton, startLinks } from "./ActionButton";
import { Deliveries } from "./Deliveries";
import { ConfirmSize, OpenFolder } from "./LinkActions";
import { canOpenInFdm } from "../../lib/projects/renders";
import { DriveCheck } from "./DriveCheck";
import { FolderIcon } from "../ui/FileIcon";
import { PresenceList } from "./PresenceList";
import { PlatformIcon, brandColor, platformOf } from "./LinkChip";
import { friendlyPath } from "../../lib/projects/location";
import { groupLinks } from "../../lib/projects/link-groups";
import { dedupeLinks } from "../../lib/projects/links";
import { openNotionLink, openWebLink } from "../../lib/tauri/commands";
import { timelineFor } from "../../lib/projects/timeline";
import { ago, hasDeliveries, shortDay } from "./model";

/** When the panel last re-read a card's comments (comments don't change a card's last-edited time). */
const panelFetchedAt = new Map<string, number>();
const COMMENT_REFRESH_MS = 60_000;

const norm = (s: string) => s.trim().toLowerCase();

/** The selected project: its steps, every link and who posted it, where the files go, drive copies. */
export function ProjectDetail({ row, header, onChooseDrive }: { row: Row; header?: React.ReactNode; onChooseDrive: () => void }) {
  const { p, entry } = row;
  const stored = useProjects((s) => s.sources[p.id]);
  const sources = useMemo(() => stored ?? dedupeLinks([...p.rawLinks, ...p.briefLinks]), [stored, p.rawLinks, p.briefLinks]);
  const authors = useProjects((s) => s.commentAuthors[p.id]);
  const commentsKnown = useProjects((s) => !!s.commentsKnown[p.id]);
  const renders = useProjects((s) => s.renders[p.id]);
  const dropDrive = useProjects((s) => s.dropDrive);
  const startSource = useProjects((s) => s.startSource);
  const removeLocal = useProjects((s) => s.removeLocal);
  const refreshComments = useProjects((s) => s.refreshComments);
  const [removing, setRemoving] = useState(false);
  // Link groups fold. Until toggled, a group is open if it's Raw Data (the footage), short (two
  // links or fewer), or holds a link that needs the user (a problem, or a folder to confirm).
  const [open, setOpen] = useKept<Record<string, boolean>>(`projects:links:${p.id}`, {});
  const groupNeedsOpen = (t: string) => {
    const g = groupLinks(p, sources, authors).find((x) => x.title === t);
    if (!g) return false;
    const needs = g.links.some(({ url }) => {
      const st = entry?.sources.find((x) => x.url === url);
      return !!st && (st.status === "failed" || !!st.choices?.length);
    });
    return t === "Raw Data" || g.links.length <= 2 || needs;
  };
  const isOpen = (t: string) => open[t] ?? groupNeedsOpen(t);
  const toggleGroup = (t: string) => setOpen((o) => ({ ...o, [t]: !isOpen(t) }));
  const [removeBusy, setRemoveBusy] = useState(false);

  useEffect(() => {
    const last = panelFetchedAt.get(p.id) ?? 0;
    if (Date.now() - last < COMMENT_REFRESH_MS) return;
    panelFetchedAt.set(p.id, Date.now());
    void refreshComments(p.id);
  }, [p.id, refreshComments]);

  const { action, note } = row.state;
  const presence = row.presence;
  // Links posted after the work moved on: shown, but not pushed as the next thing to do.
  const lateLinks = !["download", "fdm", "on-drive"].includes(row.stage);
  // Once an editor has worked on it the footage is long since down: links are only for reference.
  const past = ["review", "revision", "approved", "finished"].includes(row.stage);
  const newUrls = past ? [] : newSourceUrls(stored, entry);
  const stage = projectStage(entry);
  const status = norm(p.progress);
  const downloaded = (entry && allSourcesDone(entry)) || ["downloaded", "copied", "copying"].includes(status) || !["download", "fdm", "on-drive"].includes(row.stage);
  const onDrive = stage === "on-drive" || presence.some((x) => x.state === "on");
  const notionDone = !!entry?.notionCopiedSent || status === "copied";
  const targets = p.hardDrives.length ? p.hardDrives.join(" and ") : "the drive on the card";
  const steps = [
    { label: "Download", done: downloaded, detail: downloadDetail(action.kind, sources.length) },
    {
      label: `Copy to ${targets}`,
      done: onDrive,
      detail: onDrive ? "Verified copy on the drive" : downloaded ? drivesDetail(presence.map((x) => x.state)) : waitingDetail(presence.map((x) => x.state)),
    },
    { label: "Notion: Copied", done: notionDone, detail: notionDone ? "Card updated" : "FDM updates the card for you" },
  ];
  const nowIndex = steps.findIndex((s) => !s.done);
  const history = timelineFor(p, entry, presence, row.review, row.uploads);

  const facts = ([
    ["Assignee", (p.assigneeNames ?? []).filter(Boolean)],
    ["Account manager", p.accountManagerNames.filter(Boolean)],
    ["Start date", shortDay(p.startDate)],
    ["Approved", shortDay(p.approvedDate)],
  ] as [string, string | string[]][]).filter(([, v]) => v.length);

  const origin = (u: string) => {
    if (p.rawLinks.some((r) => r.trim() === u.trim())) return "Raw Data";
    if (p.briefLinks.some((r) => r.trim() === u.trim())) return "Brief";
    const who = authors?.[u.trim()];
    return who ? `comment · ${who}` : "comment";
  };

  // Chosen when the download starts (PC + folder); until then there's nothing to show but that.
  const staging = entry?.location
    ? `${entry.location.pc} > ${friendlyPath(entry.projectDir)}`
    : entry?.projectDir ?? null;
  const driveDest = (name: string) => `${name}/${safeFolderName(p.client || "No client")}/${safeFolderName(p.name)}`;
  const chosen = entry?.chosenDrives ?? [];
  const verifiedOn = chosen.filter((n) => entry?.drives[n]?.status === "verified");

  const confirmRemove = async () => {
    setRemoveBusy(true);
    try {
      await removeLocal(p);
    } finally {
      setRemoveBusy(false);
      setRemoving(false);
    }
  };

  return (
    <aside className="flex flex-col gap-4 p-[18px] pb-20" aria-label="Project details">
      {header}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 data-copy={p.name} className="text-[17px] font-semibold leading-tight tracking-[-0.01em] text-[var(--ink)]">
            <span className="select-text">{p.name}</span>
            <CopyButton text={p.name} label="Copy project name" className="ml-1 align-[-3px]" />
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[12.5px] text-[var(--faint)]">
            <span className="select-text">{p.client || "No client"}</span>
            <span aria-hidden>·</span>
            <span>{row.orphanStatus ? `Notion: ${row.orphanStatus}` : p.progress || "No status"}</span>
            {p.url && (
              <button type="button" onClick={() => void openNotionLink(p.url)} className="inline-flex items-center gap-1 text-[var(--mut)] hover:text-[var(--ink)]">
                Open in Notion <ExternalLink size={12} />
              </button>
            )}
          </div>
        </div>
      </div>

      {hasDeliveries(row.stage) && !!renders?.length && (
        <Section title="Renders from the editor">
          <Deliveries key={p.id} p={p} renders={renders} />
        </Section>
      )}

      {["download", "fdm", "on-drive"].includes(row.stage) && (
      <ol className="proj-timeline">
        {steps.map((s, i) => (
          <li key={s.label} className={s.done ? "done" : i === nowIndex ? "now" : ""}>
            <span className="mark" aria-hidden />
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--ink)]">{s.label}</div>
              <div className="text-[12px] text-[var(--faint)]">{s.detail}</div>
            </div>
          </li>
        ))}
      </ol>
      )}

      {history.length > 0 && (
        <Section title="History">
          <ol className="proj-history">
            {history.map((h, i) => (
              <li key={i}>
                <span className="min-w-0 flex-1 text-[12.5px] text-[var(--ink)]">{h.text}</span>
                <span className="shrink-0 text-[11.5px] text-[var(--faint)]">
                  {h.from}
                  {h.at ? ` · ${ago(new Date(h.at).toISOString())}` : ""}
                </span>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {facts.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5 text-[12.5px]">
          {facts.map(([k, v]) => (
            <Fragment key={k}>
              <dt className="text-[var(--faint)]">{k}</dt>
              <dd className="truncate text-[var(--ink)]" title={String(v)}>{typeof v === "string" ? v : <People names={v} size={18} />}</dd>
            </Fragment>
          ))}
        </dl>
      )}

      {action.kind !== "none" && (
        <div className="flex justify-start">
          <ActionButton action={action} p={p} entry={entry} sources={sources} onChooseDrive={onChooseDrive} />
        </div>
      )}

      <Section title="Drives">
        <PresenceList presence={presence} target={row.stage === "download" || (row.stage === "fdm" && action.kind !== "on-drive")} />
      </Section>

      <Section title="Links">
        {sources.length === 0 ? (
          <p className="text-[12.5px] text-[var(--faint)]">{commentsKnown ? "No download link in Notion yet" : "Checking comments…"}</p>
        ) : (
          <div className="flex flex-col gap-3">
          {groupLinks(p, sources, authors).map((g) => (
          <div key={g.title} role="group" aria-label={g.title} className="flex flex-col gap-1.5">
          <button
            type="button"
            aria-expanded={isOpen(g.title)}
            onClick={() => toggleGroup(g.title)}
            className="flex items-center gap-1.5 self-start rounded-[var(--r-ctl)] text-[11.5px] text-[var(--faint)] hover:text-[var(--ink)]"
          >
            <ChevronRight size={12} className={`transition-transform duration-200 ${isOpen(g.title) ? "rotate-90" : ""}`} aria-hidden />
            <span className="font-medium text-[var(--mut)]">{g.title}</span>
            <span className="tnum">{g.links.length}</span>
          </button>
          {isOpen(g.title) && (
          <ul className="fold-in flex flex-col gap-1.5">
            {g.links.map(({ url: u, by }) => (
              <li key={u} className="min-w-0 rounded-[var(--r-inner)] bg-[var(--well)] px-3 py-2">
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px] font-medium text-[var(--ink)]" title={platformOf(u).label}>
                    <span className="shrink-0" style={{ color: brandColor(u) }}><PlatformIcon url={u} size={13} /></span>
                    <span className="truncate">{platformOf(u).label}</span>
                  </span>
                  {by && <span className="max-w-[45%] shrink-0 truncate text-[11.5px] text-[var(--faint)]">by {by}</span>}
                </div>
                <button
                  type="button"
                  onClick={() => void openWebLink(u)}
                  data-tip={`Open in browser · ${u}`}
                  className="flex w-full items-center gap-1 truncate text-left text-[12px] text-[var(--mut)] hover:text-[var(--ink)]"
                >
                  <span className="truncate">{u.replace(/^https?:\/\//, "")}</span>
                  <ExternalLink size={11} className="shrink-0" aria-hidden />
                </button>
                {canOpenInFdm(u) && <div className="mt-1 flex flex-wrap gap-1.5"><OpenFolder p={p} url={u} />{row.stage === "download" && <ConfirmSize p={p} url={u} />}</div>}
                {!past && <SourceNote p={p} url={u} src={entry?.sources.find((x) => x.url === u)} />}
                {!lateLinks && <DriveCheck p={p} url={u} src={entry?.sources.find((x) => x.url === u)} />}
              </li>
            ))}
          </ul>
          )}
          </div>
          ))}
          </div>
        )}
      </Section>

      {note?.kind === "failed" && (
        <Section title="Last download">
          <div className="flex items-center justify-between gap-2 rounded-[var(--r-inner)] bg-[var(--well)] px-3 py-2">
            <span className="min-w-0 text-[12.5px] text-[var(--warn)]">{note.text}</span>
            <AsyncButton variant="secondary" onAction={async () => { for (const u of note.retry ?? []) await startSource(p, u); }}>Retry</AsyncButton>
          </div>
        </Section>
      )}

      {note?.kind === "not-copied" && note.copy && (
        <Section title="Drive">
          <div className="flex items-center justify-between gap-2 rounded-[var(--r-inner)] bg-[var(--well)] px-3 py-2">
            <span className="min-w-0 text-[12.5px] text-[var(--warn)]">{note.text}</span>
            <ActionButton action={note.copy} p={p} entry={entry} sources={sources} onChooseDrive={onChooseDrive} />
          </div>
        </Section>
      )}

      {newUrls.length > 0 && (
        <Section title={lateLinks ? "New links" : "New files"}>
          {newUrls.map((u) => (
            <div key={u} className="flex items-center justify-between gap-2 rounded-[var(--r-inner)] bg-[var(--well)] px-3 py-2">
              <span className="min-w-0 truncate text-[12.5px] text-[var(--ink)]">
                {lateLinks && authors?.[u.trim()] ? `New link from ${authors[u.trim()]}` : platformOf(u).label} <span className="text-[var(--faint)]">· {origin(u)}</span>
              </span>
              {lateLinks ? (
                <button className="btn h-[28px] shrink-0 px-2.5 text-[12px]" onClick={() => void openWebLink(u)}>Open</button>
              ) : (
                <AsyncButton variant="secondary" onAction={() => startSource(p, u)}>Download</AsyncButton>
              )}
            </div>
          ))}
        </Section>
      )}

      {!lateLinks && (
      <Section title="Where the files go">
        <div className="rounded-[var(--r-inner)] bg-[var(--well)] px-3 py-2 text-[12px] leading-relaxed text-[var(--mut)]">
          <div className="break-words" title={entry?.projectDir}>{staging ?? "You'll choose the PC and folder when you start the download"}</div>
          {p.hardDrives.map((d) => (
            <div key={d} className="break-words">→ {driveDest(d)}</div>
          ))}
        </div>
      </Section>
      )}

      {entry && Object.keys(entry.drives).length > 0 && (
        <Section title="Drive copies">
          <ul className="flex flex-col gap-1.5">
            {Object.entries(entry.drives).map(([name, d]) => (
              <li key={name} className="flex flex-col gap-1 text-[12.5px]">
                <span className={d.status === "verified" ? "text-[var(--ok)]" : d.status === "failed" ? "text-[var(--err)]" : "text-[var(--mut)]"}>
                  {name}: {d.status === "verified" ? "verified" : d.status === "failed" ? d.error || "failed" : "copying…"}
                </span>
                {d.status === "failed" && chosen.includes(name) && (
                  <button className="btn self-start" onClick={() => dropDrive(p, name)}>Don&apos;t copy to {name}</button>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {entry?.notionNote && <p className="text-[12.5px] text-[var(--mut)]">{entry.notionNote}</p>}

      {action.kind === "on-drive" && action.canRemoveLocal && (
        <button className="btn danger self-start" onClick={() => setRemoving(true)}>
          <Trash2 size={14} /> Remove local copy
        </button>
      )}

      {removing && entry && (
        <Dialog
          onClose={() => setRemoving(false)}
          title="Remove the local copy?"
          icon={<Trash2 size={18} />}
          tone="danger"
          width={480}
          busy={removeBusy}
          footer={
            <>
              <button className="btn" onClick={() => setRemoving(false)} disabled={removeBusy}>Cancel</button>
              <button className="btn danger-solid" onClick={() => void confirmRemove()} disabled={removeBusy}>Permanently delete local copy</button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="font-medium text-[var(--ink)]">
              The local staging copy of {p.name} ({p.client}) will be permanently deleted from this computer.
            </p>
            <p className="break-all text-[12.5px] text-[var(--mut)]">{entry.projectDir}</p>
            <div>A verified copy stays on:</div>
            <ul className="flex flex-col gap-1">
              {verifiedOn.map((n) => (
                <li key={n} className="flex items-center gap-2 rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2 text-[var(--ink)]">
                  <Check size={14} className="text-[var(--ok)]" /> {n}
                </li>
              ))}
            </ul>
            <p>This cannot be undone and it does not go to the Trash.</p>
          </div>
        </Dialog>
      )}
    </aside>
  );
}

/**
 * What FDM is doing with one link, under it: where a Drive folder was found, a same-named folder to
 * confirm, or why the link can't be downloaded and what to do about it.
 */
function SourceNote({ p, url, src }: { p: NotionProject; url: string; src?: SourceState }) {
  const startSource = useProjects((s) => s.startSource);
  const useDriveFolder = useProjects((s) => s.useDriveFolder);
  const useSharedLink = useProjects((s) => s.useSharedLink);
  if (!src) return null;
  const active = src.status === "queued" || src.status === "done";

  if (src.choices?.length) {
    return (
      <div className="mt-2 flex flex-col gap-2 rounded-[var(--r-ctl)] bg-[var(--panel)] p-2.5">
        {src.choices.map((c) => (
          <div key={`${c.accountId}|${c.path}`} className="flex flex-col gap-1.5">
            <p className="flex gap-2 text-[12.5px] leading-snug text-[var(--ink-soft)]">
              <FolderIcon size={15} className="mt-[2px]" />
              <span>
                Found “{c.name}” in {c.accountLabel}
                <span className="block truncate text-[11.5px] text-[var(--faint)]" title={c.path}>{c.path}</span>
              </span>
            </p>
            <button className="btn primary self-start" onClick={() => void useDriveFolder(p, url, c)}>Download this folder</button>
          </div>
        ))}
        <p className="text-[11.5px] leading-snug text-[var(--faint)]">Same couple name, but not the folder in the link. Check it&apos;s the right one.</p>
        <button className="btn self-start" onClick={() => void useSharedLink(p, url)}>Use the link instead</button>
      </div>
    );
  }

  if (src.status === "skipped") {
    return (
      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px] text-[var(--faint)]">
        <span>Not downloading (you left it unticked)</span>
        <button className="text-[var(--mut)] hover:text-[var(--ink)]" onClick={() => void startLinks(p, [url])}>Download this too</button>
      </div>
    );
  }

  if (src.status === "failed" && src.error) {
    return (
      <div role="status" aria-label="Link problem" className="mt-2 flex min-w-0 flex-col gap-2 rounded-[var(--r-ctl)] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] p-2.5">
        <p className="flex min-w-0 gap-2 text-[12.5px] leading-snug text-[var(--ink-soft)]">
          <AlertCircle size={14} className="mt-[2px] shrink-0 text-[var(--warn)]" />
          {/* The link itself is shown above: in the message it only gets in the way (and overflows). */}
          <span className="min-w-0 [overflow-wrap:anywhere]">{src.error.replace(/https?:\/\/\S+/g, "the link")}</span>
        </p>
        <div className="flex gap-2">
          <button className="btn" onClick={() => void openWebLink(url)}>Open link</button>
          <button className="btn" onClick={() => void startSource(p, url)}>Try again</button>
        </div>
      </div>
    );
  }

  if (active && src.found) {
    return (
      <p className="mt-1.5 flex items-center gap-1.5 truncate text-[11.5px] text-[var(--mut)]" title={src.found.path}>
        <HardDrive size={12} className="shrink-0" /> From your {src.found.accountLabel} account · {src.found.path}
      </p>
    );
  }
  if (active && src.viaLink) {
    return (
      <p className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-[var(--mut)]">
        <LinkIcon size={12} className="shrink-0" /> Through a Shared Link
      </p>
    );
  }
  return null;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h4 className="text-[12px] font-medium text-[var(--mut)]">{title}</h4>
      {children}
    </section>
  );
}

function downloadDetail(kind: string, links: number): string {
  if (kind === "open-link") return "FDM can't download this host yet — open the link in your browser";
  if (kind === "busy") return "In progress";
  if (kind === "checking") return "Checking the account manager's comments for a link";
  if (kind === "no-link") return "No link in Raw Data, Brief or comments yet";
  if (kind === "client-missing") return "Add the client in Notion first";
  return links ? `${links} link${links === 1 ? "" : "s"}` : "Downloaded outside FDM";
}

function waitingDetail(states: string[]): string {
  if (states.length === 0) return "Add a Hard Drive on the Notion card";
  return states.every((s) => s === "offline") ? "After the download · drive not connected" : "After the download · drive connected";
}

function drivesDetail(states: string[]): string {
  if (states.length === 0) return "Add a Hard Drive on the Notion card";
  if (states.includes("missing")) return "Drive connected, folder not found";
  if (states.every((s) => s === "offline")) return "Drive not connected";
  return "Waiting for the download";
}
