import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { loadJson, saveJson } from "../lib/persisted";

/** A LibreSpeed test server (the public list's own field names). */
export interface SpeedServer {
  name: string;
  server: string;
  dlURL: string;
  ulURL: string;
  pingURL: string;
}

export interface SpeedResult {
  at: number;
  /** "Auto (Cloudflare)" or the LibreSpeed server's name. */
  server: string;
  down: number;
  up: number;
  ping: number | null;
  peakDown: number;
  peakUp: number;
}

export type SpeedPhase = "download" | "upload" | null;

export const SPEEDTEST_HISTORY_KEY = "speedtest_history_v1";
const SERVER_KEY = "speedtest_server_v1";
const MAX_HISTORY = 200;
const GRAPH_LENGTH = 48;
export const AUTO_SERVER = "Auto (Cloudflare)";

interface SpeedTestState {
  status: "idle" | "running" | "done" | "error";
  phase: SpeedPhase;
  pingMs: number | null;
  down: number;
  up: number;
  downHist: number[];
  upHist: number[];
  /** Cloudflare's colo / the client IP (auto), or the chosen server's name. */
  meta: { clientIp?: string; clientLoc?: string; serverColo?: string; serverName?: string } | null;
  error: string | null;
  /** null = Auto (Cloudflare's nearest edge). */
  server: SpeedServer | null;
  servers: SpeedServer[] | null;
  serversError: string | null;
  history: SpeedResult[];
  run: () => Promise<void>;
  cancel: () => Promise<void>;
  setServer: (s: SpeedServer | null) => void;
  loadServers: () => Promise<void>;
  clearHistory: () => void;
}

let wired = false;
let serversLoading: Promise<void> | null = null;

/**
 * One speed test shared by the Home card and the Connection screen: live progress (from the
 * backend's events), the chosen server (Auto = Cloudflare, or a LibreSpeed server picked by
 * region) and the history of past results.
 */
export const useSpeedTest = create<SpeedTestState>((set, get) => {
  const wire = () => {
    if (wired) return;
    wired = true;
    void listen<SpeedTestState["meta"]>("speedtest-meta", (e) => set({ meta: e.payload }));
    void listen<{ pingMs: number | null }>("speedtest-ping", (e) => set({ pingMs: e.payload.pingMs }));
    void listen<{ phase: SpeedPhase; mbps: number }>("speedtest-progress", (e) => {
      const { phase, mbps } = e.payload;
      if (phase === "upload") set((s) => ({ phase, up: mbps, upHist: [...s.upHist, mbps].slice(-GRAPH_LENGTH) }));
      else set((s) => ({ phase, down: mbps, downHist: [...s.downHist, mbps].slice(-GRAPH_LENGTH) }));
    });
    void listen<{ downloadMbps: number; uploadMbps: number; peakDownMbps: number; peakUpMbps: number; pingMs: number | null }>("speedtest-done", (e) => {
      const r = e.payload;
      const entry: SpeedResult = {
        at: Date.now(),
        server: get().server?.name ?? AUTO_SERVER,
        down: r.downloadMbps,
        up: r.uploadMbps,
        ping: r.pingMs ?? get().pingMs,
        peakDown: r.peakDownMbps,
        peakUp: r.peakUpMbps,
      };
      const history = [entry, ...get().history].slice(0, MAX_HISTORY);
      saveJson(SPEEDTEST_HISTORY_KEY, history);
      set({ status: "done", phase: null, down: r.downloadMbps, up: r.uploadMbps, history });
    });
    void listen<{ error: string }>("speedtest-error", (e) => set({ status: "error", error: e.payload.error, phase: null }));
    void listen("speedtest-cancelled", () => set({ status: "idle", phase: null }));
  };

  return {
    status: "idle",
    phase: null,
    pingMs: null,
    down: 0,
    up: 0,
    downHist: [],
    upHist: [],
    meta: null,
    error: null,
    server: loadJson<SpeedServer | null>(SERVER_KEY, null),
    servers: null,
    serversError: null,
    history: loadJson<SpeedResult[]>(SPEEDTEST_HISTORY_KEY, []),

    run: async () => {
      wire();
      set({ status: "running", phase: null, pingMs: null, down: 0, up: 0, downHist: [], upHist: [], meta: null, error: null });
      try {
        await invoke("start_speed_test", { server: get().server });
      } catch (e) {
        set({ status: "error", error: e instanceof Error ? e.message : String(e) });
      }
    },
    cancel: async () => {
      await invoke("cancel_speed_test");
    },
    setServer: (server) => {
      saveJson(SERVER_KEY, server);
      set({ server });
    },
    loadServers: () => {
      if (get().servers) return Promise.resolve();
      serversLoading ??= invoke<SpeedServer[]>("speedtest_servers")
        .then((servers) => {
          if (!Array.isArray(servers)) throw new Error("the list is unavailable right now");
          set({ servers: [...servers].sort((a, b) => a.name.localeCompare(b.name)), serversError: null });
        })
        .catch((e) => set({ serversError: e instanceof Error ? e.message : String(e) }))
        .finally(() => {
          serversLoading = null;
        });
      return serversLoading;
    },
    clearHistory: () => {
      saveJson(SPEEDTEST_HISTORY_KEY, []);
      set({ history: [] });
    },
  };
});
