import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, FolderSearch, X } from "lucide-react";
import { useIndex, type IndexProgressData as Progress } from "../store/index-store";
import { useApp } from "../store/app";
import { formatBytes } from "../lib/format";

/**
 * Floating indexing status - the crawl equivalent of the Transfers drawer. Shows
 * every account that's currently indexing / re-indexing (folders scanned, files
 * found, bytes) with a Cancel, wherever you are in the app. A crawl that
 * finishes (or fails) stays as a result card until it's dismissed - only a
 * user Cancel removes it straight away.
 */
export function IndexBanner() {
  const byAccount = useIndex((s) => s.byAccount);
  const cancel = useIndex((s) => s.cancel);
  const accounts = useApp((s) => s.accounts);
  const labelOf = useMemo(() => {
    const m = new Map(accounts.map((a) => [a.id, a.label]));
    return (id: string) => m.get(id) ?? id;
  }, [accounts]);

  const active = Object.entries(byAccount).filter(([, e]) => e.status === "crawling" || e.status === "loading");

  // Remember each live crawl's last progress: the store resets progress when
  // the crawl ends, but the finished card should show the final numbers.
  const live = useRef(new Map<string, { target?: string; progress: Progress }>());
  const cancelled = useRef(new Set<string>());
  const [finished, setFinished] = useState<Record<string, { target?: string; progress: Progress; error?: string }>>({});
  useEffect(() => {
    const ended: typeof finished = {};
    for (const [id, last] of live.current) {
      const e = byAccount[id];
      if (e?.status === "crawling") continue;
      live.current.delete(id);
      if (cancelled.current.delete(id)) continue;
      ended[id] = { ...last, error: e?.status === "error" ? e.error ?? "Indexing failed" : undefined };
    }
    for (const [id, e] of Object.entries(byAccount)) {
      if (e.status === "crawling") live.current.set(id, { target: e.target, progress: e.progress });
    }
    setFinished((cur) => {
      let next = cur;
      // A new crawl on the same account replaces its old result card.
      for (const id of Object.keys(cur)) if (byAccount[id]?.status === "crawling") next = omit(next, id);
      return Object.keys(ended).length ? { ...next, ...ended } : next;
    });
  }, [byAccount]);

  const stop = (id: string) => {
    cancelled.current.add(id);
    void cancel(id);
  };
  const dismiss = (id: string) => setFinished((cur) => omit(cur, id));

  const done = Object.entries(finished);
  if (active.length === 0 && done.length === 0) return null;

  return (
    <div className="pointer-events-none fixed top-[66px] left-1/2 z-40 flex w-[360px] max-w-[calc(100vw-24px)] -translate-x-1/2 flex-col gap-2">
      {active.map(([id, e]) => {
        const p = e.progress;
        const known = p.total > 0;
        const pct = known ? Math.min(100, (p.done / p.total) * 100) : 0;
        const meta = [
          known ? `${p.done.toLocaleString()} of ${p.total.toLocaleString()} folders` : `${p.done.toLocaleString()} folders`,
          p.files > 0 ? `${p.files.toLocaleString()} files` : null,
          (p.bytes ?? 0) > 0 ? formatBytes(p.bytes ?? 0) : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <div
            key={id}
            className="animate-pop pointer-events-auto flex items-center gap-2.5 rounded-[var(--r-inner)] bg-[var(--raised)] py-2 pl-2 pr-2 shadow-[var(--shadow-pop)]"
          >
            <ProgressRing pct={known ? pct : null} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--ink)]">
                {e.target ?? labelOf(id)}
              </div>
              <div className="tnum truncate text-[11.5px] leading-[16px] text-[var(--mut)]">
                Indexing · {meta}
              </div>
            </div>
            {known && <span className="tnum shrink-0 text-[12px] font-medium text-[var(--mut)]">{Math.round(pct)}%</span>}
            <button
              onClick={() => stop(id)}
              data-tip="Stop indexing"
              aria-label="Stop indexing"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-[var(--r-sm)] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
      {done.map(([id, d]) => {
        const p = d.progress;
        const meta = [
          `${p.done.toLocaleString()} folders`,
          p.files > 0 ? `${p.files.toLocaleString()} files` : null,
          (p.bytes ?? 0) > 0 ? formatBytes(p.bytes ?? 0) : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <div
            key={`done-${id}`}
            className="animate-pop pointer-events-auto flex items-center gap-2.5 rounded-[var(--r-inner)] bg-[var(--raised)] py-2 pl-2 pr-2 shadow-[var(--shadow-pop)]"
          >
            <span
              className={`grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full ${
                d.error ? "bg-[color-mix(in_srgb,var(--err)_14%,transparent)] text-[var(--err)]" : "bg-[var(--accw)] text-[var(--acc)]"
              }`}
            >
              {d.error ? <AlertCircle size={15} /> : <Check size={15} strokeWidth={2.4} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--ink)]">{d.target ?? labelOf(id)}</div>
              <div className="tnum truncate text-[11.5px] leading-[16px] text-[var(--mut)]" title={d.error}>
                {d.error ? `Indexing failed · ${d.error}` : `Indexed · ${meta}`}
              </div>
            </div>
            <button
              onClick={() => dismiss(id)}
              data-tip="Dismiss"
              aria-label="Dismiss"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-[var(--r-sm)] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

function omit<T>(o: Record<string, T>, k: string): Record<string, T> {
  if (!(k in o)) return o;
  const { [k]: _, ...rest } = o;
  return rest;
}

/** Round badge with a progress ring around the icon; spins when the total is
 *  not known yet (still discovering folders). */
function ProgressRing({ pct }: { pct: number | null }) {
  const R = 13;
  const C = 2 * Math.PI * R;
  const dash = pct === null ? C * 0.28 : (C * pct) / 100;
  return (
    <span className="relative grid h-[30px] w-[30px] shrink-0 place-items-center">
      <svg viewBox="0 0 30 30" className={`absolute inset-0 -rotate-90 ${pct === null ? "animate-spin" : ""}`}>
        <circle cx="15" cy="15" r={R} fill="none" stroke="var(--well)" strokeWidth="2.5" />
        <circle
          cx="15"
          cy="15"
          r={R}
          fill="none"
          stroke="var(--acc)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${C}`}
          style={{ transition: "stroke-dasharray 0.4s var(--ease-out)" }}
        />
      </svg>
      <FolderSearch size={13} className="text-[var(--acc)]" />
    </span>
  );
}
