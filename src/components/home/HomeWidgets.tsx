import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownUp, BarChart3, Clock as ClockIcon, Dices, Download, Flame, FolderClock, Gamepad2, Gauge, HardDrive, History, PieChart, Users, MessageSquareText, Plus, Star, Trophy, X } from "lucide-react";
import { useHistory } from "../../store/history";
import { useStarred } from "../../store/starred";
import { useReview } from "../../store/review";
import { useApp } from "../../store/app";
import { useHighlight } from "../../store/highlight";
import { useHome } from "../../store/home";
import { revealPath } from "../../lib/tauri/commands";
import { formatBytes } from "../../lib/format";
import { downloadStreak, heatmap, milestone } from "../../lib/home-stats";
import { newGame, step, turn, type Dir, type Game } from "../../lib/snake";
import { loadRaw, saveRaw } from "../../lib/persisted";
import { FileIcon } from "../ui/FileIcon";

/** A Home widget's card: title row, then a body that fills the rest of its grid cell. */
export function WidgetCard({ title, sub, actions, children, bodyClass = "" }: { title: string; sub?: string; actions?: React.ReactNode; children: React.ReactNode; bodyClass?: string }) {
  return (
    <div className="ui-card flex h-full min-h-0 flex-col overflow-hidden">
      <div className="mb-3 flex shrink-0 items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[16px] font-medium tracking-[-0.01em] text-[var(--ink)]">{title}</div>
          {sub && <div className="mt-0.5 truncate text-[12.5px] text-[var(--mut)]">{sub}</div>}
        </div>
        {actions}
      </div>
      <div className={`min-h-0 flex-1 ${bodyClass}`}>{children}</div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full items-center justify-center rounded-[var(--r-inner)] bg-[var(--well)] px-4 text-center text-[12.5px] text-[var(--mut)]">{children}</div>;
}

function ago(t: number): string {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

const sep = (dir: string) => (dir.includes("\\") && !dir.includes("/") ? "\\" : "/");

// ---- Recent downloads ---------------------------------------------------------------------

export function RecentDownloadsWidget() {
  const items = useHistory((s) => s.items);
  const recent = useMemo(() => items.filter((h) => h.status === "success").sort((a, b) => b.at - a.at).slice(0, 8), [items]);
  return (
    <WidgetCard title="Recent downloads" sub="Click one to show it on this computer" bodyClass="overflow-y-auto">
      {recent.length === 0 ? (
        <Empty>Finished downloads show up here.</Empty>
      ) : (
        <div className="flex flex-col">
          {recent.map((h) => (
            <button
              key={h.id ?? `${h.jobId}-${h.at}`}
              onClick={() => void revealPath(h.dest + (h.dest.endsWith("/") || h.dest.endsWith("\\") ? "" : sep(h.dest)) + h.name).catch(() => {})}
              className="flex items-center gap-2.5 rounded-[var(--r-ctl)] px-1.5 py-[6px] text-left transition-colors hover:bg-[var(--hover)]"
            >
              <FileIcon name={h.name} isDir={false} size={24} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-[var(--ink)]">{h.name}</span>
                <span className="tnum block text-[11.5px] text-[var(--mut)]">
                  {formatBytes(h.size)} · {ago(h.at)}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </WidgetCard>
  );
}

// ---- Starred (pinned) ---------------------------------------------------------------------

export function PinnedWidget() {
  const byAccount = useStarred((s) => s.byAccount);
  const accounts = useApp((s) => s.accounts);
  const setView = useApp((s) => s.setView);
  const pins = useMemo(
    () =>
      Object.entries(byAccount).flatMap(([acct, paths]) =>
        accounts.some((a) => a.id === acct) ? paths.map((p) => ({ acct, path: p, name: p.split("/").pop() || p })) : [],
      ),
    [byAccount, accounts],
  );
  const open = (acct: string, path: string) => {
    const isFolder = !/\.[A-Za-z0-9]{1,8}$/.test(path);
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    setView({ kind: "browse", accountId: acct, section: "all", path: isFolder ? path : parent });
    if (!isFolder) useHighlight.getState().set(acct, path);
  };
  return (
    <WidgetCard title="Starred" sub="Your starred files and folders, one click away" bodyClass="overflow-y-auto">
      {pins.length === 0 ? (
        <Empty>
          Star a file or folder (<Star size={11} className="mx-0.5 inline -translate-y-px" />) to pin it here.
        </Empty>
      ) : (
        <div className="flex flex-col">
          {pins.map((p) => {
            const isFolder = !/\.[A-Za-z0-9]{1,8}$/.test(p.path);
            return (
              <button key={`${p.acct}|${p.path}`} onClick={() => open(p.acct, p.path)} className="flex items-center gap-2.5 rounded-[var(--r-ctl)] px-1.5 py-[6px] text-left transition-colors hover:bg-[var(--hover)]">
                <FileIcon name={p.name} isDir={isFolder} size={22} />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--ink)]">{p.name}</span>
              </button>
            );
          })}
        </div>
      )}
    </WidgetCard>
  );
}

// ---- Review queue -------------------------------------------------------------------------

export function ReviewQueueWidget() {
  const byFile = useReview((s) => s.byFile);
  const accounts = useApp((s) => s.accounts);
  const setView = useApp((s) => s.setView);
  const openReview = useApp((s) => s.openReview);
  const rows = useMemo(
    () =>
      Object.entries(byFile)
        .map(([key, r]) => {
          const [acct, ...rest] = key.split("|");
          const path = rest.join("|");
          const last = r.comments.reduce((m, c) => Math.max(m, c.createdAt || 0), 0);
          return { acct, path, name: path.split("/").pop() || path, count: r.comments.length, status: r.status, last };
        })
        .filter((r) => (r.count > 0 || r.status === "reviewed") && accounts.some((a) => a.id === r.acct))
        .sort((a, b) => (a.status === b.status ? b.last - a.last : a.status === "in_progress" ? -1 : 1)),
    [byFile, accounts],
  );
  const open = (acct: string, path: string, name: string) => {
    // Dropbox files open by path; Drive files need their id, so land on the file in its folder.
    if (acct.startsWith("dropbox_")) {
      openReview(acct, { path, name, fileId: "", size: 0, ext: name.split(".").pop() ?? "" });
      return;
    }
    setView({ kind: "browse", accountId: acct, section: "all", path: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "" });
    useHighlight.getState().set(acct, path);
  };
  const waiting = rows.filter((r) => r.status === "in_progress").length;
  return (
    <WidgetCard title="Review queue" sub={rows.length ? `${waiting} in review · ${rows.length - waiting} reviewed` : "Files you've commented on"} bodyClass="overflow-y-auto">
      {rows.length === 0 ? (
        <Empty>Open a video's Review tab and add a comment - it shows up here.</Empty>
      ) : (
        <div className="flex flex-col">
          {rows.map((r) => (
            <button key={`${r.acct}|${r.path}`} onClick={() => open(r.acct, r.path, r.name)} className="flex items-center gap-2.5 rounded-[var(--r-ctl)] px-1.5 py-[6px] text-left transition-colors hover:bg-[var(--hover)]">
              <FileIcon name={r.name} isDir={false} size={24} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-[var(--ink)]">{r.name}</span>
                <span className="flex items-center gap-1 text-[11.5px] text-[var(--mut)]">
                  <MessageSquareText size={11} /> {r.count} note{r.count === 1 ? "" : "s"}
                </span>
              </span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${r.status === "reviewed" ? "bg-[var(--accw)] text-[var(--acc)]" : "bg-[var(--well)] text-[var(--mut)]"}`}>
                {r.status === "reviewed" ? "Reviewed" : "In review"}
              </span>
            </button>
          ))}
        </div>
      )}
    </WidgetCard>
  );
}

// ---- Streak + heat-map --------------------------------------------------------------------

export function StreakWidget() {
  const items = useHistory((s) => s.items);
  const ok = useMemo(() => items.filter((h) => h.status === "success"), [items]);
  const now = useMemo(() => new Date(), []);
  const streak = downloadStreak(ok, now);
  const cells = useMemo(() => heatmap(ok, now, 18), [ok, now]);
  const days = cells.filter((c) => c.bytes > 0).length;
  return (
    <WidgetCard
      title="Streak"
      sub={`${days} active day${days === 1 ? "" : "s"} in the last 18 weeks`}
      actions={
        <span className="flex items-center gap-1.5 rounded-full bg-[var(--accw)] px-2.5 py-1 text-[13px] font-semibold text-[var(--acc)]">
          <Flame size={14} /> {streak} day{streak === 1 ? "" : "s"}
        </span>
      }
      bodyClass="flex items-center"
    >
      <div className="heat" role="img" aria-label={`Download activity, ${days} active days`}>
        {cells.map((c) => (
          <span key={c.key} className={`heat-cell l${c.level} ${c.future ? "is-future" : ""}`} data-tip={c.future ? undefined : `${new Date(c.date).toLocaleDateString(undefined, { day: "numeric", month: "short" })} · ${c.bytes ? formatBytes(c.bytes) : "nothing"}`} />
        ))}
      </div>
    </WidgetCard>
  );
}

// ---- Milestones ---------------------------------------------------------------------------

export function MilestonesWidget() {
  const items = useHistory((s) => s.items);
  const total = useMemo(() => items.filter((h) => h.status === "success").reduce((s, h) => s + h.size, 0), [items]);
  const m = milestone(total);
  const hours4k = total / 20e9; // ~45 Mbps 4K delivery ≈ 20 GB an hour
  return (
    <WidgetCard title="Milestones" sub="Everything FDM has brought in" actions={<Trophy size={18} className="text-[var(--acc)]" />}>
      <div className="flex h-full flex-col justify-between gap-3">
        <div>
          <div className="tnum text-[28px] font-medium tracking-[-0.03em] text-[var(--ink)]">{formatBytes(total)}</div>
          <div className="text-[12.5px] text-[var(--mut)]">
            about {hours4k >= 10 ? Math.round(hours4k) : hours4k.toFixed(1)} hours of 4K video{m.reached ? ` · ${m.reached.label} badge` : ""}
          </div>
        </div>
        {m.next ? (
          <div>
            <div className="mb-1.5 flex justify-between text-[11.5px] text-[var(--mut)]">
              <span>Next: {m.next.label}</span>
              <span className="tnum">{Math.round(m.progress * 100)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--well)]">
              <div className="h-full rounded-full bg-[var(--acc)] transition-[width] duration-1000" style={{ width: `${Math.max(2, m.progress * 100)}%` }} />
            </div>
          </div>
        ) : (
          <div className="text-[12.5px] font-medium text-[var(--acc)]">Every badge earned.</div>
        )}
      </div>
    </WidgetCard>
  );
}

// ---- World clock --------------------------------------------------------------------------

const CITIES: [string, string][] = [
  ["America/Los_Angeles", "Los Angeles"],
  ["America/Denver", "Denver"],
  ["America/Chicago", "Chicago"],
  ["America/New_York", "New York"],
  ["America/Sao_Paulo", "São Paulo"],
  ["Europe/London", "London"],
  ["Europe/Paris", "Paris"],
  ["Europe/Berlin", "Berlin"],
  ["Africa/Cairo", "Cairo"],
  ["Asia/Dubai", "Dubai"],
  ["Asia/Karachi", "Karachi"],
  ["Asia/Kolkata", "Mumbai"],
  ["Asia/Singapore", "Singapore"],
  ["Asia/Tokyo", "Tokyo"],
  ["Australia/Sydney", "Sydney"],
  ["Pacific/Auckland", "Auckland"],
];
const cityName = (z: string) => CITIES.find(([id]) => id === z)?.[1] ?? z.split("/").pop()?.replace(/_/g, " ") ?? z;

export function ClockWidget() {
  const clocks = useHome((s) => s.clocks);
  const setClocks = useHome((s) => s.setClocks);
  const [now, setNow] = useState(() => new Date());
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const fmt = (z?: string) => now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone: z });
  const dayDiff = (z: string) => {
    const here = now.toLocaleDateString("en-CA");
    const there = now.toLocaleDateString("en-CA", { timeZone: z });
    return there > here ? "Tomorrow" : there < here ? "Yesterday" : "Today";
  };
  return (
    <WidgetCard
      title="World clock"
      sub={now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
      actions={
        <button className="icon-btn h-7 w-7" onClick={() => setAdding((a) => !a)} aria-label="Add a city" data-tip="Add a city">
          {adding ? <X size={14} /> : <Plus size={14} />}
        </button>
      }
      bodyClass="overflow-y-auto"
    >
      <div className="tnum mb-2 text-[30px] font-medium leading-none tracking-[-0.03em] text-[var(--ink)]">{fmt()}</div>
      {adding && (
        <div className="mb-2 flex flex-wrap gap-1">
          {CITIES.filter(([z]) => !clocks.includes(z)).map(([z, n]) => (
            <button
              key={z}
              className="rounded-full bg-[var(--well)] px-2 py-0.5 text-[11.5px] text-[var(--ink)] hover:bg-[var(--hover)]"
              onClick={() => {
                setClocks([...clocks, z]);
                setAdding(false);
              }}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-col">
        {clocks.map((z) => (
          <div key={z} className="group flex items-center gap-2 border-t border-[var(--line)] py-[6px]">
            <ClockIcon size={13} className="shrink-0 text-[var(--faint)]" />
            <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--ink)]">{cityName(z)}</span>
            <span className="text-[11px] text-[var(--faint)]">{dayDiff(z)}</span>
            <span className="tnum text-[13px] font-semibold text-[var(--ink)]">{fmt(z)}</span>
            <button className="opacity-0 transition-opacity group-hover:opacity-100" onClick={() => setClocks(clocks.filter((c) => c !== z))} aria-label={`Remove ${cityName(z)}`}>
              <X size={12} className="text-[var(--mut)]" />
            </button>
          </div>
        ))}
      </div>
    </WidgetCard>
  );
}

// ---- Dice ---------------------------------------------------------------------------------

const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[26, 26], [50, 50], [74, 74]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]],
  6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
};

function Die({ n, rolling }: { n: number; rolling: boolean }) {
  return (
    <svg viewBox="0 0 100 100" className={`die ${rolling ? "is-rolling" : ""}`} aria-hidden>
      <rect x="4" y="4" width="92" height="92" rx="20" className="die-face" />
      {PIPS[n].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="8.5" className="die-pip" />
      ))}
    </svg>
  );
}

export function DiceWidget() {
  const [dice, setDice] = useState<[number, number]>([3, 4]);
  const [rolling, setRolling] = useState(false);
  const [last, setLast] = useState<number[]>([]);
  const roll = () => {
    if (rolling) return;
    setRolling(true);
    let k = 0;
    const tick = () => {
      const d: [number, number] = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
      setDice(d);
      if (++k < 9) setTimeout(tick, 45 + k * 12);
      else {
        setRolling(false);
        setLast((l) => [d[0] + d[1], ...l].slice(0, 6));
      }
    };
    tick();
  };
  return (
    <WidgetCard title="Dice" sub={last.length ? `Rolled ${last[0]}` : "Can't decide? Roll for it."} actions={<Dices size={18} className="text-[var(--acc)]" />}>
      <button onClick={roll} className="flex h-full w-full flex-col items-center justify-center gap-3" aria-label="Roll the dice">
        <span className="flex gap-3">
          <Die n={dice[0]} rolling={rolling} />
          <Die n={dice[1]} rolling={rolling} />
        </span>
        <span className="text-[11.5px] text-[var(--faint)]">{last.length > 1 ? `Last: ${last.slice(1).join(" · ")}` : "Click to roll"}</span>
      </button>
    </WidgetCard>
  );
}

// ---- Snake --------------------------------------------------------------------------------

const KEYDIR: Record<string, Dir> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", w: "up", s: "down", a: "left", d: "right" };
const BEST_KEY = "home_snake_best";

export function SnakeWidget() {
  const N = 16;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game>(newGame(N));
  const [state, setState] = useState<"idle" | "playing" | "paused" | "over">("idle");
  const [score, setScore] = useState(0);
  const [best, setBest] = useState(() => Number(loadRaw(BEST_KEY, "0")) || 0);

  const draw = () => {
    const cv = canvasRef.current;
    if (!cv) return;
    const size = cv.clientWidth;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(size * dpr)) {
      cv.width = Math.round(size * dpr);
      cv.height = Math.round(size * dpr);
    }
    const ctx = cv.getContext("2d")!;
    const css = getComputedStyle(cv);
    const cell = (size * dpr) / N;
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = css.getPropertyValue("--well") || "#eee";
    ctx.fillRect(0, 0, cv.width, cv.height);
    const g = game.current;
    ctx.fillStyle = css.getPropertyValue("--err") || "#e5484d";
    ctx.beginPath();
    ctx.arc((g.food.x + 0.5) * cell, (g.food.y + 0.5) * cell, cell * 0.32, 0, Math.PI * 2);
    ctx.fill();
    const acc = css.getPropertyValue("--acc") || "#3b5bdb";
    g.snake.forEach((c, i) => {
      ctx.globalAlpha = i === 0 ? 1 : Math.max(0.45, 1 - i * 0.04);
      ctx.fillStyle = acc;
      const p = cell * 0.08;
      ctx.beginPath();
      ctx.roundRect(c.x * cell + p, c.y * cell + p, cell - 2 * p, cell - 2 * p, cell * 0.25);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  };

  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (canvasRef.current) ro.observe(canvasRef.current);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (state !== "playing") return;
    const speed = Math.max(70, 140 - game.current.score * 3);
    const t = setInterval(() => {
      game.current = step(game.current);
      setScore(game.current.score);
      if (game.current.over) {
        setState("over");
        setBest((b) => {
          const nb = Math.max(b, game.current.score);
          saveRaw(BEST_KEY, String(nb));
          return nb;
        });
      }
      draw();
    }, speed);
    const pauseIfHidden = () => document.hidden && setState("paused");
    document.addEventListener("visibilitychange", pauseIfHidden);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", pauseIfHidden);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, score]);

  const start = () => {
    if (state === "over" || state === "idle") {
      game.current = newGame(N);
      setScore(0);
    }
    setState("playing");
    wrapRef.current?.focus();
    draw();
  };

  return (
    <WidgetCard title="Snake" sub={`Score ${score} · Best ${best}`} actions={<Gamepad2 size={18} className="text-[var(--acc)]" />}>
      <div
        ref={wrapRef}
        tabIndex={0}
        className="relative flex h-full items-center justify-center outline-none"
        onKeyDown={(e) => {
          const d = KEYDIR[e.key];
          if (d && state === "playing") {
            e.preventDefault();
            game.current = turn(game.current, d);
          } else if (e.key === " ") {
            e.preventDefault();
            if (state === "playing") setState("paused");
            else start();
          }
        }}
        onBlur={() => state === "playing" && setState("paused")}
      >
        <canvas ref={canvasRef} className="aspect-square h-full max-h-full max-w-full rounded-[var(--r-inner)]" />
        {state !== "playing" && (
          <button onClick={start} className="absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-[var(--r-inner)] bg-[color-mix(in_srgb,var(--panel)_70%,transparent)] text-center backdrop-blur-[2px]">
            <span className="text-[15px] font-semibold text-[var(--ink)]">{state === "over" ? `Game over · ${score}` : state === "paused" ? "Paused" : "Snake"}</span>
            <span className="text-[12px] text-[var(--mut)]">{state === "paused" ? "Click or press Space to carry on" : "Click to play · arrow keys or WASD"}</span>
          </button>
        )}
      </div>
    </WidgetCard>
  );
}

/** What each widget is, for the Add widget menu. */
export const WIDGET_INFO: Record<string, { title: string; desc: string; icon: React.ReactNode }> = {
  "tile-active": { title: "Active transfers count", desc: "How many transfers are running", icon: <ArrowDownUp size={15} /> },
  "tile-storage": { title: "Storage used", desc: "Total across your accounts", icon: <HardDrive size={15} /> },
  "tile-recent": { title: "Recent folders count", desc: "New folders to download", icon: <FolderClock size={15} /> },
  "tile-today": { title: "Downloaded today", desc: "Today's total and all time", icon: <Download size={15} /> },
  transfers: { title: "Active transfers", desc: "Live progress of what's running", icon: <ArrowDownUp size={15} /> },
  week: { title: "Last 7 days", desc: "Downloads per day, bars or line", icon: <BarChart3 size={15} /> },
  connection: { title: "Connection", desc: "Run an internet speed test", icon: <Gauge size={15} /> },
  storage: { title: "Storage ring", desc: "Used vs total capacity", icon: <PieChart size={15} /> },
  accounts: { title: "Accounts", desc: "Storage per connected account", icon: <Users size={15} /> },
  "recent-downloads": { title: "Recent downloads", desc: "Your latest finished downloads", icon: <History size={15} /> },
  pinned: { title: "Starred", desc: "Starred files and folders", icon: <Star size={15} /> },
  review: { title: "Review queue", desc: "Renders you're reviewing", icon: <MessageSquareText size={15} /> },
  streak: { title: "Streak", desc: "Days in a row + activity heat-map", icon: <Flame size={15} /> },
  milestones: { title: "Milestones", desc: "Data moved, badges to earn", icon: <Trophy size={15} /> },
  clock: { title: "World clock", desc: "Your time and your clients'", icon: <ClockIcon size={15} /> },
  dice: { title: "Dice", desc: "Roll two dice", icon: <Dices size={15} /> },
  snake: { title: "Snake", desc: "A quick game between renders", icon: <Gamepad2 size={15} /> },
};
