import { useEffect, useMemo, useState } from "react";
import { FolderOpen } from "lucide-react";
import { useProjects } from "../../store/projects";
import { groupDriveContents, type DriveGroup } from "../../lib/projects/flow";
import { driveTree, type ChildEntry, type ExtDrive, type NotionProject, type TopEntry } from "../../lib/tauri/projects";
import { revealPath } from "../../lib/tauri/commands";

/** The whole drive, structured by client → couple (with each card's status), then non-clients, then Misc. */
export function DriveContents({ drive, known, focus }: { drive: ExtDrive; known: NotionProject[]; focus?: string }) {
  const clients = useProjects((s) => s.knownClients);
  const [tree, setTree] = useState<TopEntry[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setTree(null);
    driveTree(drive.path)
      .then((t) => { if (alive) setTree(t ?? []); })
      .catch((e) => { if (alive) setProblem(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [drive.path]);

  const groups = useMemo(() => (tree ? groupDriveContents(tree, known, clients()) : []), [tree, known, clients]);

  if (problem) return <p className="text-[12.5px] text-[var(--err)]">Couldn&apos;t read {drive.name}: {problem}</p>;
  if (!tree) return <p className="text-[12.5px] text-[var(--mut)]">Reading {drive.name}…</p>;
  if (groups.length === 0) return <p className="text-[13px] text-[var(--mut)]">{drive.name} is empty.</p>;

  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <GroupBlock key={g.kind === "misc" ? "misc" : g.path} g={g} focus={focus} />
      ))}
    </div>
  );
}

function GroupBlock({ g, focus }: { g: DriveGroup; focus?: string }) {
  if (g.kind === "misc") {
    return (
      <Block title="Misc" sub="Apps, installers and loose files">
        {g.entries.map((e) => (
          <Line key={e.path} path={e.path} focus={focus} title={e.name} />
        ))}
      </Block>
    );
  }
  if (g.kind === "unmatched") {
    return (
      <Block title={g.folderName} sub="Not a Notion client" path={g.path}>
        {g.children.map((c) => (
          <Line key={c.path} path={c.path} focus={focus} title={c.name} />
        ))}
      </Block>
    );
  }
  const sub = `${g.folderName !== g.client ? `folder “${g.folderName}” · ` : ""}${g.projects.length} project${g.projects.length === 1 ? "" : "s"}`;
  return (
    <Block title={g.client} sub={sub} path={g.path}>
      {g.projects.map((x) => (
        <Line
          key={x.child.path}
          path={x.child.path}
          focus={focus}
          title={x.child.name}
          note={x.match === "partial" ? "Maybe this card" : undefined}
          cards={x.group?.cards.map((c) => `${c.name} · ${c.progress || "no status"}`)}
        />
      ))}
      {g.notInNotion.map((c) => (
        <Line key={c.path} path={c.path} focus={focus} title={c.name} note="Not in Notion" />
      ))}
      {g.other.length > 0 && <OtherFolders items={g.other} />}
    </Block>
  );
}

function Block({ title, sub, path, children }: { title: string; sub: string; path?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="proj-list">
      <div data-copy={title} className="flex items-baseline justify-between gap-3 px-4 pb-1.5 pt-3">
        <div className="min-w-0">
          <span className="text-[14px] font-semibold text-[var(--ink)]">{title}</span>
          <span className="ml-2 text-[12px] text-[var(--faint)]">{sub}</span>
        </div>
        {path && <span className="truncate text-[11.5px] text-[var(--faint)]" title={path}>{path}</span>}
      </div>
      <ul>{children}</ul>
    </section>
  );
}

function Line({ path, title, note, cards, focus }: { path: string; title: string; note?: string; cards?: string[]; focus?: string }) {
  return (
    <li data-folder={path} data-copy={title} className={`drive-row ${focus === path ? "is-focus" : ""}`}>
      <span />
      <div className="min-w-0">
        <div className="truncate text-[13px] font-medium text-[var(--ink)]">
          {title}
          {note && <span className="ml-2 text-[12px] text-[var(--faint)]">{note}</span>}
        </div>
        {cards && cards.length > 0 && <div className="truncate text-[12px] text-[var(--mut)]">{cards.join(" · ")}</div>}
        <div className="truncate text-[11.5px] text-[var(--faint)]" title={path}>{path}</div>
      </div>
      <span />
      <button className="icon-btn justify-self-end" aria-label="Show in Finder" data-tip="Show in Finder" onClick={() => void revealPath(path).catch(() => {})}>
        <FolderOpen size={15} />
      </button>
    </li>
  );
}

function OtherFolders({ items }: { items: ChildEntry[] }) {
  return (
    <li className="drive-row is-keep">
      <span />
      <div className="min-w-0 text-[12.5px] text-[var(--mut)]">
        Other folders: <span className="text-[var(--ink)]">{items.map((i) => i.name).join(", ")}</span>
      </div>
      <span />
      <span />
    </li>
  );
}
