import { useEffect, useMemo, useRef, useState } from "react";
import { notionReviewCard, type NotionProject, type Person } from "../../lib/tauri/projects";
import { matchProjects } from "../../lib/projects/review-match";
import { useProjects } from "../../store/projects";
import { useLiveMatches } from "../ReviewNotion";
import { StatusPill } from "../NotionStatus";

/** Only a clear match is chosen for you: the couple's names in the folder (see matchProjects). */
const SURE = 70;

/** The project a file or folder belongs to: found by its name, until another is chosen. */
export function useProjectFor(item: { path: string; name: string }, project?: NotionProject) {
  const projects = useProjects((s) => s.projects);
  // Projects may not have been opened yet this session.
  useEffect(() => {
    const st = useProjects.getState();
    if (!st.projectsLoaded && !st.loading) void st.sync({ quiet: true });
  }, []);
  // Matched by the folder's name as if it were a file, so the couple's names there count the most.
  const live = useLiveMatches(item.name, !project);
  const matches = useMemo(() => {
    const all = [...projects, ...live.filter((l) => !projects.some((x) => x.id === l.id))];
    return matchProjects(`${item.path}/${item.name}`, all);
  }, [projects, live, item.path, item.name]);
  const [chosen, choose] = useState<NotionProject | null>(project ?? null);
  return { card: chosen ?? (matches[0]?.score >= SURE ? matches[0].project : null), matches: matches.map((m) => m.project), choose };
}

/** What to post: the card's account manager is tagged before `words`, until something else is typed. */
export function useTaggedText(id: string | undefined, words: string) {
  const [text, setText] = useState(words);
  const [picked, setPicked] = useState<Person[]>([]);
  const typed = useRef(false);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    notionReviewCard(id).then((c) => {
      if (!alive || typed.current) return;
      const who = c?.accountManagers ?? [];
      setPicked(who);
      setText([...who.map((w) => `@${w.name}`), words].join(" "));
    }, () => {});
    return () => void (alive = false);
  }, [id, words]);
  return { text, picked, setPicked, type: (t: string) => { typed.current = true; setText(t); } };
}

export function ProjectBar({ card, busy, onChange }: { card: NotionProject | null; busy: boolean; onChange: () => void }) {
  return (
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
      <button type="button" className={`link-act ${card ? "" : "!text-[var(--ink)]"}`} disabled={busy} onClick={onChange}>{card ? "Change" : "Choose project"}</button>
    </div>
  );
}
