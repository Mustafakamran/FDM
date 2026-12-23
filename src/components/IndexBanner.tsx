import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FolderSearch, X } from "lucide-react";
import { useIndex, type IndexEntry } from "../store/index-store";
import { useApp } from "../store/app";
import { formatBytes } from "../lib/format";
import { StatusPill } from "./ui/StatusPill";
import { useLinkCopies } from "../store/link-copy";
import { CopyPill } from "./projects/CopyToDropbox";
import { CatalogPill, useCatalogPill } from "./CatalogProgress";

const n = (v: number, one: string) => `${v.toLocaleString()} ${one}${v === 1 ? "" : "s"}`;

/** "45s", "3m 05s", "1h 02m". */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const two = (v: number) => String(v).padStart(2, "0");
  return s < 3600 ? `${Math.floor(s / 60)}m ${two(s % 60)}s` : `${Math.floor(s / 3600)}h ${two(Math.floor((s % 3600) / 60))}m`;
}

/** A folder's place inside the one being indexed: its last two steps. */
export function inside(path: string, root?: string): string {
  const rel = root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
  return rel.split("/").filter(Boolean).slice(-2).join(" / ");
}

const day = (iso?: string) => {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) ? new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "";
};

/**
 * What's being indexed right now, as a pill at the top centre like the Notion sync's: one for each
 * account, with Stop (and copies of Dropbox links going on). Opened, it shows what has been found so far. When a crawl finishes or fails,
 * the result is a notification (index-store) and its pill goes away.
 */
export function IndexBanner() {
  const byAccount = useIndex((s) => s.byAccount);
  const accounts = useApp((s) => s.accounts);
  const labels = useMemo(() => new Map(accounts.map((a) => [a.id, a.label])), [accounts]);
  const active = Object.entries(byAccount).filter(([, e]) => e.status === "crawling" || e.status === "loading");

  // Pop-ups at the top centre (ToastHost) make room for the pills, whatever their height.
  const stack = useRef<HTMLDivElement>(null);
  const copies = useLinkCopies((s) => s.running);
  const reading = useCatalogPill();
  const shown = reading || active.length + copies.length > 0;
  useEffect(() => {
    const el = stack.current;
    if (!shown || !el) return;
    const root = document.documentElement.style;
    const room = () => root.setProperty("--index-pill-h", `${el.offsetHeight + 10}px`);
    room();
    const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(room);
    size?.observe(el);
    return () => {
      size?.disconnect();
      root.removeProperty("--index-pill-h");
    };
  }, [shown]);

  if (!shown) return null;
  // On the window itself, so it lines up with the Notion pill whatever page is open.
  return createPortal(
    <div ref={stack} className="index-stack">
      {reading && <CatalogPill />}
      {copies.map((c) => <CopyPill key={c.id} c={c} />)}
      {active.map(([id, e]) => (
        <IndexPill key={`${id}:${e.targetPath ?? ""}`} id={id} entry={e} account={labels.get(id) ?? id} />
      ))}
    </div>,
    document.body,
  );
}

function IndexPill({ id, entry, account }: { id: string; entry: IndexEntry; account: string }) {
  const cancel = useIndex((s) => s.cancel);
  const [open, setOpen] = useState(false);
  // The pill appears as the work starts.
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(started);
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [open]);

  const p = entry.progress;
  // Reading a whole drive's list: it comes as items, not folder by folder.
  const flat = p.done === 0 && p.files > 0;
  const known = p.total > 0 && !flat;
  const f = known ? Math.min(1, p.done / p.total) : null;
  const name = entry.target ?? account;
  const count = flat ? n(p.files, "item") : known ? `${p.done.toLocaleString()} of ${n(p.total, "folder")}` : p.done > 0 ? n(p.done, "folder") : "Starting";
  // With the folder it read last, where there's room for it.
  const detail = p.current ? `${count} · ${inside(p.current, entry.targetPath)}` : count;
  const ran = now - started;
  const from = day(p.dateMin);
  const to = day(p.dateMax);
  const facts: [string, string][] = [
    ["Account", account],
    ["Folder", entry.targetPath || (entry.target ? entry.target : "Everything")],
    ...(p.current ? [["Just read", inside(p.current, entry.targetPath)] as [string, string]] : []),
    // The total keeps growing while folders are still being discovered.
    ["Folders", known ? `${p.done.toLocaleString()} read, ${Math.max(0, p.total - p.done).toLocaleString()} left of those found so far` : count],
    ["Files", p.files > 0 ? `${p.files.toLocaleString()}${p.bytes ? ` · ${formatBytes(p.bytes)}` : ""}` : "None yet"],
    ...(from && to ? [["Dates", from === to ? from : `${from} to ${to}`] as [string, string]] : []),
    ["Running for", `${elapsed(ran)}${ran > 5000 && p.done > 0 ? ` · ${n(Math.max(1, Math.round(p.done / (ran / 1000))), "folder")} a second` : ""}`],
  ];

  return (
    <StatusPill
      className="is-stacked"
      icon={<FolderSearch size={14} className="shrink-0 text-[var(--acc)]" aria-hidden />}
      title={name}
      detail={detail}
      fraction={f}
      open={open}
      onToggle={() => setOpen((o) => !o)}
      label={`Indexing ${name}: ${count}`}
      action={
        <button
          onClick={() => void cancel(id)}
          data-tip="Stop indexing"
          aria-label="Stop indexing"
          className="grid h-6 w-6 place-items-center rounded-[var(--r-sm)] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
        >
          <X size={14} />
        </button>
      }
    >
      <dl className="sync-facts" aria-label="Indexing details">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </StatusPill>
  );
}
