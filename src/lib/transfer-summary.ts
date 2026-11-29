import { invoke } from "@tauri-apps/api/core";
import { useTransfers } from "../store/transfers";

/** Shape served to the browser extension at GET /fdm/status. */
export interface TransferSummary {
  speed: number;
  active: { name: string; pct: number | null; speed: number; eta: number | null; upload: boolean }[];
  queued: number;
  updatedAt: number;
}

const MAX_ROWS = 6;

export function buildSummary(state: ReturnType<typeof useTransfers.getState>): TransferSummary {
  const live = [...state.jobs, ...state.uploads].filter((j) => !j.finished && !j.cancelled);
  return {
    speed: live.reduce((s, j) => s + Math.max(0, j.speed), 0),
    active: live.slice(0, MAX_ROWS).map((j) => ({
      name: j.name,
      pct: j.totalBytes > 0 ? Math.min(100, Math.round((j.bytes / j.totalBytes) * 100)) : null,
      speed: Math.max(0, j.speed),
      eta: j.eta ?? null,
      upload: j.kind === "upload",
    })),
    queued: state.queue.filter((q) => !q.paused).length,
    updatedAt: Date.now(),
  };
}

/**
 * Publish the transfer summary to the Rust side (throttled to ~1/s) so the
 * extension popup can show what's downloading. Returns a cleanup.
 */
export function startTransferSummary(): () => void {
  let last = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  const push = () => {
    timer = null;
    const s = buildSummary(useTransfers.getState());
    const key = JSON.stringify({ ...s, updatedAt: 0 });
    if (key === last) return;
    last = key;
    void invoke("set_transfer_summary", { summary: s }).catch(() => {});
  };
  push();
  const unsub = useTransfers.subscribe(() => {
    if (!timer) timer = setTimeout(push, 1000);
  });
  return () => {
    unsub();
    if (timer) clearTimeout(timer);
  };
}
