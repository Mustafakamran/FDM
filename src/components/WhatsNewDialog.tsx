import { useEffect, useMemo, useState } from "react";
import { formatUiBuild, UI_BUILD, UI_NOTES } from "../lib/ui-build";
import {
  ArrowDownUp,
  Folder,
  Gamepad2,
  Globe,
  History,
  Keyboard,
  Shapes,
  ChevronDown,
  LayoutGrid,
  PieChart,
  PlayCircle,
  RefreshCw,
  Search,
  Check,
  Copy,
  Info,
  MonitorPlay,
  X,
  type LucideIcon,
} from "lucide-react";
import { useUiUpdate } from "../store/ui-update";
import { CubeGlyph } from "./ui/Logo";
import { GITHUB_REPO, GitHubMark } from "./AboutSection";
import { openWebLink } from "../lib/tauri/commands";
import { dayLabel, loadChangelog, splitItem, syncChangelog, takeUnseen, type ChangeEntry } from "../lib/changelog";

/** Sidebar / Settings / dev menu: open What's new on demand. */
export const SHOW_WHATS_NEW_EVENT = "fdm:show-whats-new";

/** A fitting icon for a change, from its wording. */
// Matched against the change's title, most specific first.
const ICONS: [RegExp, LucideIcon][] = [
  [/review|footage/i, MonitorPlay],
  [/copy|copied/i, Copy],
  [/\babout\b/i, Info],
  [/history|connection/i, History],
  [/browser|extension/i, Globe],
  [/update|version|what's new/i, RefreshCw],
  [/game|dice|snake|tic-tac/i, Gamepad2],
  [/home|widget|greeting/i, LayoutGrid],
  [/search|filter/i, Search],
  [/storage|ring/i, PieChart],
  [/viewer|preview|video/i, PlayCircle],
  [/icon/i, Shapes],
  [/shortcut|key/i, Keyboard],
  [/transfer|download|upload/i, ArrowDownUp],
  [/file|folder/i, Folder],
];
function iconFor(title: string): LucideIcon {
  return ICONS.find(([re]) => re.test(title))?.[1] ?? Check;
}

function entryName(e: ChangeEntry): string {
  return e.kind === "app" ? `FDM ${e.version}` : "Interface update";
}
function entryWhen(e: ChangeEntry): string {
  return e.kind === "interface" ? formatUiBuild(Math.round(e.at / 1000)) : dayLabel(e.at);
}

/** One update's changes, each with an icon, a short title and the detail. */
export function ChangeItems({ entry, animate = false }: { entry: ChangeEntry; animate?: boolean }) {
  return (
    <ul className="wn-items">
      {entry.items.map((raw, i) => {
        const { title, body } = splitItem(raw);
        const Icon = iconFor(title);
        return (
          <li key={raw} className={animate ? "animate-item" : ""} style={animate ? { animationDelay: `${80 + i * 40}ms` } : undefined}>
            <span className="wn-icon">
              <Icon size={15} />
            </span>
            <div className="min-w-0">
              <div className="wn-title">{title}</div>
              {body && <div className="wn-body">{body}</div>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * What's new: opens once after any update (app or instant interface update) with that update's
 * changes, and on demand. Every past update is listed on the left.
 */
export function WhatsNewDialog() {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [list, setList] = useState<ChangeEntry[]>([]);
  const [sel, setSel] = useState("");

  useEffect(() => {
    // Remember this interface's notes, then show whichever update arrived since last time.
    syncChangelog({ build: UI_BUILD, notes: UI_NOTES });
    const unseen = takeUnseen();
    if (!unseen) return;
    const t = window.setTimeout(() => {
      setList(loadChangelog());
      setSel(unseen);
      setOpen(true);
    }, 900);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    const show = () => {
      const l = loadChangelog();
      setList(l);
      setSel(l[0]?.id ?? "");
      setLeaving(false);
      setOpen(true);
    };
    window.addEventListener(SHOW_WHATS_NEW_EVENT, show);
    return () => window.removeEventListener(SHOW_WHATS_NEW_EVENT, show);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = () => {
    setLeaving(true);
    window.setTimeout(() => {
      setOpen(false);
      setLeaving(false);
    }, 200);
  };

  const entry = list.find((e) => e.id === sel) ?? list[0];
  if (!open || !entry) return null;
  const latest = list[0]?.id;

  return (
    <div className={`wn-scrim ${leaving ? "opacity-0" : "animate-fade"}`} onMouseDown={close}>
      <div
        role="dialog"
        aria-label="What's new"
        className={`wn-sheet dlg-card ${leaving ? "scale-95" : "animate-pop"}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {list.length > 1 && (
          <nav className="wn-rail" aria-label="Updates">
            <div className="wn-rail-head">
              <CubeGlyph size={22} color="var(--acc)" />
              <span>What&apos;s new</span>
            </div>
            {list.map((e) => (
              <button key={e.id} className={`wn-rail-item ${e.id === entry.id ? "on" : ""}`} onClick={() => setSel(e.id)}>
                <span className="wn-rail-name">
                  {entryName(e)}
                  {e.id === latest && <span className="wn-new">New</span>}
                </span>
                <span className="wn-rail-when">
                  {entryWhen(e)} · {e.items.length} {e.items.length === 1 ? "change" : "changes"}
                </span>
              </button>
            ))}
          </nav>
        )}
        <section className="wn-main" key={entry.id}>
          <header className="wn-head">
            <div className="min-w-0">
              <div className="wn-kicker">{entry.kind === "app" ? "App update" : "Interface update"} · {entryWhen(entry)}</div>
              <h2 className="wn-h">{entry.kind === "app" ? `What's new in FDM ${entry.version}` : "What changed"}</h2>
            </div>
            <button className="icon-btn" onClick={close} aria-label="Close" data-tip="Close">
              <X size={16} />
            </button>
          </header>
          <div className="wn-scroll">
            <ChangeItems entry={entry} animate />
          </div>
          <footer className="wn-foot">
            <button onClick={close} className="btn primary h-[36px] px-5" autoFocus>
              Got it
            </button>
          </footer>
        </section>
      </div>
    </div>
  );
}

/** How many updates Settings lists; the rest are on GitHub. */
const RECENT = 5;

/** Settings › Updates: the latest updates this install received, newest open, older ones folded. */
export function WhatsNewHistory() {
  const list = useMemo(() => loadChangelog().slice(0, RECENT), []);
  const [openId, setOpenId] = useState(list[0]?.id ?? "");
  return (
    <div className="wn-history">
      {list.map((e) => {
        const isOpen = e.id === openId;
        return (
          <div key={e.id} className={`wn-hist ${isOpen ? "is-open" : ""}`}>
            <button className="wn-hist-row" onClick={() => setOpenId(isOpen ? "" : e.id)} aria-expanded={isOpen}>
              <span className="wn-rail-name">{entryName(e)}</span>
              <span className="wn-rail-when ml-auto">
                {entryWhen(e)} · {e.items.length} {e.items.length === 1 ? "change" : "changes"}
              </span>
              <ChevronDown size={15} className="wn-hist-chev" />
            </button>
            {isOpen && (
              <div className="pb-2">
                <ChangeItems entry={e} />
              </div>
            )}
          </div>
        );
      })}
      <div className="flex justify-end pb-3 pt-3">
        <button className="btn" onClick={() => void openWebLink(`${GITHUB_REPO}/releases`)}>
          <GitHubMark /> All updates on GitHub
        </button>
      </div>
    </div>
  );
}

/**
 * A new interface was downloaded in the background (instant UI update): reload to switch to it.
 * Takes a second - no installer, no restart.
 */
export function UiUpdateCard({ collapsed }: { collapsed: boolean }) {
  const { phase, notes, build, reload } = useUiUpdate();
  if (phase !== "ready") return null;
  const when = formatUiBuild(build);
  if (collapsed)
    return (
      <button className="s-upd3-rail is-ready animate-pop" onClick={reload} aria-label="Reload to update" data-tip="New interface ready - click to reload">
        <RefreshCw size={15} />
        <span className="s-upd3-dot" />
      </button>
    );
  // Same folder-style card as the app update (SidebarUpdate) - one look for every update.
  return (
    <section className="s-upd4 animate-pop is-ready" aria-label="Interface update">
      <div className="s-upd4-artbox" aria-hidden>
        <div className="s-upd4-art" />
      </div>
      <span className="s-upd4-ver" title={when ? `Built ${when}` : undefined}>New interface</span>
      <div className="s-upd4-body">
        <span className="s-upd4-tab" aria-hidden />
        <svg className="s-upd4-curve" viewBox="0 0 30 14" preserveAspectRatio="none" aria-hidden>
          <path d="M0 0 C 13 0, 15 14, 30 14 L 0 14 Z" />
        </svg>
        <div className="relative text-[14px] font-semibold leading-tight text-[var(--ink)]">Interface update ready</div>
        {notes.length === 0 ? (
          <div className="relative mt-[3px] text-[12px] leading-snug text-[var(--mut)]">Takes a second - no restart</div>
        ) : (
          <ul className="s-upd4-notes relative mt-[6px]">
            {notes.slice(0, 3).map((n) => (
              <li key={n}>{n}</li>
            ))}
            {notes.length > 3 && <li className="is-more">+{notes.length - 3} more</li>}
          </ul>
        )}
        <button className="s-upd4-btn" onClick={reload}>
          <RefreshCw size={13} strokeWidth={2.4} /> Reload to update
        </button>
      </div>
    </section>
  );
}
