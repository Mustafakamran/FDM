import { useEffect, useMemo, useRef, useState } from "react";
import { SlidersHorizontal, Pause, Play, Square, RotateCcw, Grid3x3, ArrowDownUp, BarChart3, Clock as ClockIcon, Dices, Download, Flame, FolderClock, Gamepad2, Gauge, HardDrive, History, PieChart, Users, MessageSquareText, FolderOpen, Plus, Star, Trophy, X } from "lucide-react";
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
import { aiMove, winner, type Cell, type Level } from "../../lib/tictactoe";
import { loadRaw, saveRaw } from "../../lib/persisted";
import { FileIcon } from "../ui/FileIcon";
import { LOCAL_ACCOUNT, openLocalFile, pickLocalFile } from "../../lib/local-review";
import { useToasts } from "../../store/toast";
import { PlainPopover } from "../ui/PlainPopover";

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
          return { acct, path, name: path.split(/[\\/]/).pop() || path, count: r.comments.length, status: r.status, last };
        })
        .filter((r) => (r.count > 0 || r.status === "reviewed") && (r.acct === LOCAL_ACCOUNT || accounts.some((a) => a.id === r.acct)))
        .sort((a, b) => (a.status === b.status ? b.last - a.last : a.status === "in_progress" ? -1 : 1)),
    [byFile, accounts],
  );
  const open = (acct: string, path: string, name: string) => {
    // A render on this computer: open it again from disk (it may have moved or been deleted).
    if (acct === LOCAL_ACCOUNT) {
      // Moved or deleted: the Local reviews screen shows where it was and relinks it.
      void openLocalFile(path).catch(() => {
        useToasts.getState().push(`${name} isn't where it was - relink it here`, "info");
        useApp.getState().showLocalReviews();
      });
      return;
    }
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
    <WidgetCard
      title="Review queue"
      sub={rows.length ? `${waiting} in review · ${rows.length - waiting} reviewed` : "Files you've commented on"}
      actions={
        <button
          className="icon-btn"
          aria-label="Review a video on this computer"
          data-tip="Review a video on this computer"
          onClick={() => void pickLocalFile().catch((err) => useToasts.getState().push(`Couldn't open it: ${err instanceof Error ? err.message : String(err)}`, "error"))}
        >
          <FolderOpen size={15} />
        </button>
      }
      bodyClass="overflow-y-auto"
    >
      {rows.length === 0 ? (
        <Empty>Open a video's Review tab and add a comment - it shows up here. To review a render on this computer, open it from the folder button or drop it on Home.</Empty>
      ) : (
        <div className="flex flex-col">
          {rows.map((r) => (
            <button key={`${r.acct}|${r.path}`} onClick={() => open(r.acct, r.path, r.name)} className="flex items-center gap-2.5 rounded-[var(--r-ctl)] px-1.5 py-[6px] text-left transition-colors hover:bg-[var(--hover)]">
              <FileIcon name={r.name} isDir={false} size={24} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-[var(--ink)]">{r.name}</span>
                <span className="flex items-center gap-1 text-[11.5px] text-[var(--mut)]">
                  <MessageSquareText size={11} /> {r.count} note{r.count === 1 ? "" : "s"}
                  {r.acct === LOCAL_ACCOUNT && <span className="truncate"> · on this computer</span>}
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

/** Pip positions per face, on a 3x3 grid (0-8). */
const PIP_SLOTS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
/** How each face sits on the cube, and the cube rotation that brings it to the front. */
const FACES: { n: number; place: string; show: [number, number] }[] = [
  { n: 1, place: "rotateY(0deg)", show: [0, 0] },
  { n: 6, place: "rotateY(180deg)", show: [0, 180] },
  { n: 3, place: "rotateY(90deg)", show: [0, -90] },
  { n: 4, place: "rotateY(-90deg)", show: [0, 90] },
  { n: 2, place: "rotateX(90deg)", show: [-90, 0] },
  { n: 5, place: "rotateX(-90deg)", show: [90, 0] },
];

function Cube({ rot, rolling, delay }: { rot: { x: number; y: number }; rolling: boolean; delay: number }) {
  return (
    <span className={`die3d ${rolling ? "is-rolling" : ""}`} style={{ animationDelay: `${delay}ms` }}>
      <span className="die3d-cube" style={{ transform: `rotateX(${rot.x}deg) rotateY(${rot.y}deg)`, transitionDelay: `${delay}ms` }}>
        {FACES.map((f) => (
          <span key={f.n} className="die3d-face" style={{ transform: `${f.place} translateZ(var(--die-half))` }}>
            {Array.from({ length: 9 }, (_, k) => (
              <span key={k} className={PIP_SLOTS[f.n].includes(k) ? "die3d-pip" : ""} />
            ))}
          </span>
        ))}
      </span>
      <span className="die3d-shadow" style={{ animationDelay: `${delay}ms` }} />
    </span>
  );
}

/** A rotation that lands on face `n`, after at least two extra tumbles from `prev`. */
function landOn(n: number, prev: { x: number; y: number }) {
  const [bx, by] = FACES.find((f) => f.n === n)!.show;
  const spin = (p: number, base: number) => Math.ceil(p / 360) * 360 + 720 + 360 * Math.floor(Math.random() * 2) + base;
  return { x: spin(prev.x, bx), y: spin(prev.y, by) };
}

export function DiceWidget() {
  const [vals, setVals] = useState<[number, number]>([3, 4]);
  const [rots, setRots] = useState(() => [landOn(3, { x: 0, y: 0 }), landOn(4, { x: 0, y: 0 })]);
  const [rolling, setRolling] = useState(false);
  const [settled, setSettled] = useState(true);
  const [last, setLast] = useState<number[]>([]);
  const roll = () => {
    if (rolling) return;
    const v: [number, number] = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
    setVals(v);
    setRots((r) => [landOn(v[0], r[0]), landOn(v[1], r[1])]);
    setRolling(true);
    setSettled(false);
    setTimeout(() => {
      setRolling(false);
      setSettled(true);
      setLast((l) => [v[0] + v[1], ...l].slice(0, 6));
    }, 1250);
  };
  const total = vals[0] + vals[1];
  return (
    <WidgetCard title="Dice" sub={last.length ? `Last rolls: ${last.slice(0, 5).join(" · ")}` : "Can't decide? Roll for it."} actions={<Dices size={18} className="text-[var(--acc)]" />}>
      <button onClick={roll} className="dice-stage" aria-label={`Roll the dice${last.length ? ` (rolled ${total})` : ""}`}>
        <span className="flex items-end gap-6">
          <Cube rot={rots[0]} rolling={rolling} delay={0} />
          <Cube rot={rots[1]} rolling={rolling} delay={90} />
        </span>
        <span className={`dice-total ${settled && last.length ? "is-shown" : ""}`}>
          <span className="tnum">{total}</span>
        </span>
        <span className="text-[11.5px] text-[var(--faint)]">{rolling ? "Rolling…" : "Click to roll"}</span>
      </button>
    </WidgetCard>
  );
}

// ---- Snake --------------------------------------------------------------------------------

const KEYDIR: Record<string, Dir> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", w: "up", s: "down", a: "left", d: "right" };
const BEST_KEY = "home_snake_best";
const OPTS_KEY = "home_snake_opts";
type Food = "apple" | "star" | "gem" | "file";
type Look = "rounded" | "square" | "dots" | "rainbow";
type Speed = "chill" | "normal" | "fast";
interface SnakeOpts {
  wrap: boolean;
  food: Food;
  look: Look;
  speed: Speed;
}
const DEFAULT_OPTS: SnakeOpts = { wrap: false, food: "apple", look: "rounded", speed: "normal" };
const SPEED_MS: Record<Speed, number> = { chill: 170, normal: 130, fast: 90 };
const CELL = 22;

function loadOpts(): SnakeOpts {
  try {
    return { ...DEFAULT_OPTS, ...JSON.parse(loadRaw(OPTS_KEY, "{}")) };
  } catch {
    return DEFAULT_OPTS;
  }
}

/** `color` at `alpha`, via the canvas's own colour parsing (handles hex, rgb() and named colours). */
function withAlpha(ctx: CanvasRenderingContext2D, color: string, alpha: number): string {
  ctx.fillStyle = "#000";
  ctx.fillStyle = color;
  const c = String(ctx.fillStyle);
  const hex = c.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }
  const rgb = c.match(/rgba?\(([^)]+)\)/);
  if (rgb) {
    const [r, g, b] = rgb[1].split(",").map((v) => v.trim());
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return `rgba(0, 0, 0, ${alpha})`;
}

function drawFood(ctx: CanvasRenderingContext2D, kind: Food, cx: number, cy: number, r: number, acc: string) {
  ctx.save();
  if (kind === "apple") {
    ctx.fillStyle = "#e5484d";
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.12, r * 0.82, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#30a46c";
    ctx.beginPath();
    ctx.ellipse(cx + r * 0.3, cy - r * 0.75, r * 0.34, r * 0.17, -0.6, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === "star") {
    ctx.fillStyle = "#f5b301";
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const rr = k % 2 === 0 ? r : r * 0.45;
      ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
  } else if (kind === "gem") {
    ctx.fillStyle = "#22b8cf";
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r * 0.8, cy - r * 0.2);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r * 0.8, cy - r * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r * 0.35, cy - r * 0.2);
    ctx.lineTo(cx - r * 0.35, cy - r * 0.2);
    ctx.closePath();
    ctx.fill();
  } else {
    // a little page with a folded corner, in the accent colour
    const w = r * 1.5;
    const h = r * 1.85;
    const x = cx - w / 2;
    const y = cy - h / 2;
    const f = w * 0.38;
    ctx.fillStyle = acc;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w - f, y);
    ctx.lineTo(x + w, y + f);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.fillRect(x + w * 0.2, y + h * 0.55, w * 0.6, h * 0.08);
    ctx.fillRect(x + w * 0.2, y + h * 0.72, w * 0.42, h * 0.08);
  }
  ctx.restore();
}

export function SnakeWidget() {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const optsBtn = useRef<HTMLButtonElement>(null);
  const [opts, setOptsState] = useState<SnakeOpts>(loadOpts);
  const [optsOpen, setOptsOpen] = useState(false);
  const [board, setBoard] = useState({ cols: 16, rows: 12 });
  const game = useRef<Game>(newGame(16, 12));
  const [state, setState] = useState<"idle" | "playing" | "paused" | "over">("idle");
  const [score, setScore] = useState(0);
  const [best, setBest] = useState(() => Number(loadRaw(BEST_KEY, "0")) || 0);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const setOpts = (patch: Partial<SnakeOpts>) => {
    const next = { ...opts, ...patch };
    setOptsState(next);
    saveRaw(OPTS_KEY, JSON.stringify(next));
    game.current = { ...game.current, wrap: next.wrap };
  };

  const draw = () => {
    const cv = canvasRef.current;
    if (!cv) return;
    const g = game.current;
    const dpr = window.devicePixelRatio || 1;
    const W = g.cols * CELL;
    const H = g.rows * CELL;
    if (cv.width !== W * dpr || cv.height !== H * dpr) {
      cv.width = W * dpr;
      cv.height = H * dpr;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
    }
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(cv);
    const acc = css.getPropertyValue("--acc").trim() || "#3b5bdb";
    ctx.clearRect(0, 0, W, H);
    // Board: a calm surface with a soft accent glow from the middle and a faint dot at each cell.
    ctx.fillStyle = css.getPropertyValue("--well").trim() || "#eee";
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.7);
    glow.addColorStop(0, withAlpha(ctx, acc, 0.1));
    glow.addColorStop(1, withAlpha(ctx, acc, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = css.getPropertyValue("--edge-strong").trim() || "rgba(0,0,0,0.12)";
    for (let y = 0; y < g.rows; y++)
      for (let x = 0; x < g.cols; x++) {
        ctx.beginPath();
        ctx.arc((x + 0.5) * CELL, (y + 0.5) * CELL, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
    drawFood(ctx, optsRef.current.food, (g.food.x + 0.5) * CELL, (g.food.y + 0.5) * CELL, CELL * 0.4, acc);
    const look = optsRef.current.look;
    g.snake.forEach((c, i) => {
      const x = c.x * CELL;
      const y = c.y * CELL;
      ctx.fillStyle = look === "rainbow" ? `hsl(${(i * 18 + score * 12) % 360} 75% 55%)` : acc;
      ctx.globalAlpha = look === "rainbow" || look === "square" ? 1 : i === 0 ? 1 : Math.max(0.5, 1 - i * 0.035);
      ctx.beginPath();
      if (look === "dots") ctx.arc(x + CELL / 2, y + CELL / 2, CELL * (i === 0 ? 0.46 : 0.38), 0, Math.PI * 2);
      else if (look === "square") ctx.rect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);
      else ctx.roundRect(x + 1.5, y + 1.5, CELL - 3, CELL - 3, CELL * 0.3);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    // eyes on the head, looking where it's going
    const h = g.snake[0];
    const dx = g.dir === "left" ? -1 : g.dir === "right" ? 1 : 0;
    const dy = g.dir === "up" ? -1 : g.dir === "down" ? 1 : 0;
    ctx.fillStyle = "#fff";
    for (const side of [-1, 1]) {
      const ex = (h.x + 0.5) * CELL + dx * CELL * 0.18 + (dy !== 0 ? side * CELL * 0.18 : 0);
      const ey = (h.y + 0.5) * CELL + dy * CELL * 0.18 + (dx !== 0 ? side * CELL * 0.18 : 0);
      ctx.beginPath();
      ctx.arc(ex, ey, CELL * 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  // The board fills the card: as many cells as fit, re-sized whenever a new game starts.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      const cols = Math.max(8, Math.floor(el.clientWidth / CELL));
      const rows = Math.max(6, Math.floor(el.clientHeight / CELL));
      setBoard((b) => (b.cols === cols && b.rows === rows ? b : { cols, rows }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (state === "playing" || state === "paused") return;
    game.current = newGame(board.cols, board.rows, Math.random, opts.wrap);
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board]);
  useEffect(() => {
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts]);

  useEffect(() => {
    if (state !== "playing") return;
    const ms = Math.max(60, SPEED_MS[opts.speed] - game.current.score * 2);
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
    }, ms);
    const pauseIfHidden = () => document.hidden && setState("paused");
    document.addEventListener("visibilitychange", pauseIfHidden);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", pauseIfHidden);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, score, opts.speed]);

  const start = () => {
    if (state === "over" || state === "idle") {
      game.current = newGame(board.cols, board.rows, Math.random, opts.wrap);
      setScore(0);
    }
    setState("playing");
    boxRef.current?.focus();
    draw();
  };

  // End the run: keep the best score, reset the board, back to the start screen.
  const stop = () => {
    setBest((b) => {
      const nb = Math.max(b, game.current.score);
      saveRaw(BEST_KEY, String(nb));
      return nb;
    });
    game.current = newGame(board.cols, board.rows, Math.random, opts.wrap);
    setScore(0);
    setState("idle");
    draw();
  };

  const Seg = <T extends string>({ value, options, onPick }: { value: T; options: [T, string][]; onPick: (v: T) => void }) => (
    <div className="seg w-full">
      {options.map(([v, label]) => (
        <button key={v} className={`min-w-0 flex-1 justify-center px-1.5 ${v === value ? "on" : ""}`} onClick={() => onPick(v)}>
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <WidgetCard
      title="Snake"
      sub={`Score ${score} · Best ${best}${opts.wrap ? " · no walls" : ""}`}
      actions={
        <div className="relative flex items-center gap-1">
          {(state === "playing" || state === "paused") && (
            <>
              <button
                className="icon-btn h-7 w-7"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => (state === "playing" ? setState("paused") : start())}
                aria-label={state === "playing" ? "Pause" : "Resume"}
                data-tip={state === "playing" ? "Pause" : "Resume"}
              >
                {state === "playing" ? <Pause size={15} /> : <Play size={15} />}
              </button>
              <button className="icon-btn h-7 w-7" onMouseDown={(e) => e.preventDefault()} onClick={stop} aria-label="Stop game" data-tip="Stop">
                <Square size={13} />
              </button>
            </>
          )}
          <button ref={optsBtn} className={`icon-btn h-7 w-7 ${optsOpen ? "on" : ""}`} onClick={() => setOptsOpen((o) => !o)} aria-label="Snake options" data-tip="Options">
            <SlidersHorizontal size={15} />
          </button>
          <PlainPopover anchorRef={optsBtn} open={optsOpen} onClose={() => setOptsOpen(false)} width={330} className="p-3">
            <div className="snake-opt-label">Walls</div>
            <Seg value={opts.wrap ? "wrap" : "walls"} options={[["walls", "End the game"], ["wrap", "Go through"]]} onPick={(v) => setOpts({ wrap: v === "wrap" })} />
            <div className="snake-opt-label">Food</div>
            <Seg value={opts.food} options={[["apple", "Apple"], ["star", "Star"], ["gem", "Gem"], ["file", "File"]]} onPick={(food) => setOpts({ food })} />
            <div className="snake-opt-label">Snake</div>
            <Seg value={opts.look} options={[["rounded", "Rounded"], ["square", "Classic"], ["dots", "Dots"], ["rainbow", "Rainbow"]]} onPick={(look) => setOpts({ look })} />
            <div className="snake-opt-label">Speed</div>
            <Seg value={opts.speed} options={[["chill", "Chill"], ["normal", "Normal"], ["fast", "Fast"]]} onPick={(speed) => setOpts({ speed })} />
          </PlainPopover>
        </div>
      }
    >
      <div
        ref={boxRef}
        tabIndex={0}
        className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-[var(--r-inner)] outline-none"
        onKeyDown={(e) => {
          const d = KEYDIR[e.key];
          if (d && state === "playing") {
            e.preventDefault();
            game.current = turn(game.current, d);
          } else if (e.key === "Escape" && (state === "playing" || state === "paused")) {
            e.preventDefault();
            stop();
          } else if (e.key === " ") {
            e.preventDefault();
            if (state === "playing") setState("paused");
            else start();
          }
        }}
        onBlur={() => state === "playing" && setState("paused")}
      >
        <canvas ref={canvasRef} className="rounded-[var(--r-inner)]" />
        {state !== "playing" && (
          <button onClick={start} className="snake-veil">
            <span className="text-[15px] font-semibold text-[var(--ink)]">{state === "over" ? `Game over · ${score}` : state === "paused" ? "Paused" : "Snake"}</span>
            <span className="text-[12px] text-[var(--mut)]">{state === "paused" ? "Click to carry on" : "Click to play"}</span>
          </button>
        )}
      </div>
    </WidgetCard>
  );
}

/** What each widget is, for the Add widget menu. */
/* ---------------- Tic-tac-toe ---------------- */

const TTT_KEY = "home_ttt";
type TttSave = { level: Level; you: number; cpu: number; draws: number };

function TttMark({ mark }: { mark: "X" | "O" }) {
  return (
    <svg viewBox="0 0 40 40" className="ttt-mark" aria-hidden>
      {mark === "X" ? (
        <>
          <path d="M11 11 L29 29" pathLength={1} />
          <path d="M29 11 L11 29" pathLength={1} className="ttt-stroke-2" />
        </>
      ) : (
        <circle cx="20" cy="20" r="10" pathLength={1} />
      )}
    </svg>
  );
}

/** You (X) against FDM (O). Starts alternate each round; Easy slips up, Hard never loses. */
export function TicTacToeWidget() {
  const [save, setSave] = useState<TttSave>(() => {
    try {
      return { level: "easy", you: 0, cpu: 0, draws: 0, ...JSON.parse(loadRaw(TTT_KEY, "{}")) };
    } catch {
      return { level: "easy", you: 0, cpu: 0, draws: 0 };
    }
  });
  const [board, setBoard] = useState<Cell[]>(() => Array(9).fill(null));
  const [youStart, setYouStart] = useState(true);
  const [thinking, setThinking] = useState(false);
  const result = winner(board);
  const persist = (next: TttSave) => {
    setSave(next);
    saveRaw(TTT_KEY, JSON.stringify(next));
  };

  // Tally the finished round once.
  const counted = useRef(false);
  useEffect(() => {
    if (!result || counted.current) return;
    counted.current = true;
    persist(
      result === "draw"
        ? { ...save, draws: save.draws + 1 }
        : result.mark === "X"
          ? { ...save, you: save.you + 1 }
          : { ...save, cpu: save.cpu + 1 },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  // FDM's turn: whenever O has fewer marks than it should and the game is on.
  const xs = board.filter((c) => c === "X").length;
  const os = board.filter((c) => c === "O").length;
  const cpuTurn = !result && (youStart ? xs > os : xs === os);
  useEffect(() => {
    if (!cpuTurn) return;
    setThinking(true);
    const t = setTimeout(() => {
      setBoard((b) => {
        const nb = b.slice();
        nb[aiMove(b, "O", save.level)] = "O";
        return nb;
      });
      setThinking(false);
    }, 380);
    return () => clearTimeout(t);
  }, [cpuTurn, save.level]);

  const play = (i: number) => {
    if (board[i] || result || cpuTurn) return;
    const nb = board.slice();
    nb[i] = "X";
    setBoard(nb);
  };
  const newRound = () => {
    counted.current = false;
    setBoard(Array(9).fill(null));
    setYouStart((y) => !y);
  };

  const line: number[] = result && result !== "draw" ? result.line : [];
  const status = result
    ? result === "draw"
      ? "Draw"
      : result.mark === "X"
        ? "You win"
        : "FDM wins"
    : cpuTurn || thinking
      ? "FDM is thinking…"
      : "Your move";

  return (
    <WidgetCard
      title="Tic-tac-toe"
      sub={`You ${save.you} · FDM ${save.cpu} · Draws ${save.draws}`}
      actions={
        <div className="flex items-center gap-1">
          <div className="seg">
            {(["easy", "hard"] as const).map((l) => (
              <button key={l} className={`px-2.5 ${save.level === l ? "on" : ""}`} onClick={() => persist({ ...save, level: l })}>
                {l === "easy" ? "Easy" : "Hard"}
              </button>
            ))}
          </div>
          <button className="icon-btn h-7 w-7" onClick={newRound} aria-label="New round" data-tip="New round">
            <RotateCcw size={14} />
          </button>
        </div>
      }
      bodyClass="flex flex-col items-center justify-center gap-2"
    >
      <div className="ttt-wrap">
      <div className="ttt-board">
        {board.map((c, i) => (
          <button
            key={i}
            className={`ttt-cell ${line.includes(i) ? "is-win" : ""} ${result && !line.includes(i) ? "is-dim" : ""}`}
            onClick={() => play(i)}
            disabled={!!c || !!result || cpuTurn}
            aria-label={c ? `Square ${i + 1}: ${c === "X" ? "you" : "FDM"}` : `Play square ${i + 1}`}
          >
            {c && <TttMark mark={c} />}
          </button>
        ))}
      </div>
      </div>
      <button className={`ttt-status ${result ? "is-over" : ""}`} onClick={result ? newRound : undefined} disabled={!result}>
        {status}
        {result && <span className="text-[var(--mut)]"> · play again</span>}
      </button>
    </WidgetCard>
  );
}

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
  tictactoe: { title: "Tic-tac-toe", desc: "Beat FDM, Easy or Hard", icon: <Grid3x3 size={15} /> },
};
