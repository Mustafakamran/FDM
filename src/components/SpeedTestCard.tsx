import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { ArrowDown, ArrowUp, Gauge, Zap, Server } from "lucide-react";
import { startSpeedTest, cancelSpeedTest } from "../lib/tauri/commands";
import { SpeedGraph } from "./ui/SpeedGraph";

interface DoneResult {
  downloadMbps: number;
  uploadMbps: number;
  peakDownMbps: number;
  peakUpMbps: number;
  pingMs: number | null;
}
interface Meta {
  clientIp: string;
  clientLoc: string;
  serverColo: string;
}

const HISTORY_LENGTH = 48;
type Phase = "download" | "upload" | null;

/** Measures the raw internet connection (download + upload + ping) against
 * Cloudflare's edge - like fast.com - independent of any connected drive. */
export function SpeedTestCard() {
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [phase, setPhase] = useState<Phase>(null);
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [down, setDown] = useState(0);
  const [up, setUp] = useState(0);
  const [downHist, setDownHist] = useState<number[]>([]);
  const [upHist, setUpHist] = useState<number[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [result, setResult] = useState<DoneResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runId = useRef(0);

  useEffect(() => {
    const unlisten: Promise<() => void>[] = [];
    unlisten.push(listen<Meta>("speedtest-meta", (e) => setMeta(e.payload)));
    unlisten.push(listen<{ pingMs: number | null }>("speedtest-ping", (e) => setPingMs(e.payload.pingMs)));
    unlisten.push(
      listen<{ phase: Phase; mbps: number }>("speedtest-progress", (e) => {
        const { phase: p, mbps } = e.payload;
        setPhase(p);
        if (p === "upload") {
          setUp(mbps);
          setUpHist((h) => [...h, mbps].slice(-HISTORY_LENGTH));
        } else {
          setDown(mbps);
          setDownHist((h) => [...h, mbps].slice(-HISTORY_LENGTH));
        }
      }),
    );
    unlisten.push(
      listen<DoneResult>("speedtest-done", (e) => {
        setResult(e.payload);
        setDown(e.payload.downloadMbps);
        setUp(e.payload.uploadMbps);
        setPhase(null);
        setState("done");
      }),
    );
    unlisten.push(listen<{ error: string }>("speedtest-error", (e) => { setError(e.payload.error); setState("error"); }));
    unlisten.push(listen("speedtest-cancelled", () => { setState("idle"); setPhase(null); }));
    return () => unlisten.forEach((p) => void p.then((f) => f()));
  }, []);

  const run = () => {
    runId.current++;
    setState("running");
    setPhase(null);
    setPingMs(null);
    setDown(0);
    setUp(0);
    setDownHist([]);
    setUpHist([]);
    setResult(null);
    setError(null);
    void startSpeedTest().catch((e) => { setError(e instanceof Error ? e.message : String(e)); setState("error"); });
  };
  const cancel = () => void cancelSpeedTest();

  const activeHist = phase === "upload" ? upHist : downHist;
  const phaseLabel = state === "done" ? "Complete" : phase === "upload" ? "Testing upload…" : phase === "download" ? "Testing download…" : "Starting…";

  const running = state === "running";
  const ran = running || state === "done";
  const heroLabel = running ? phaseLabel : state === "done" ? "Download" : "Download";
  const downMB = down > 0 ? down / 8 : null;

  return (
    <div>
      {/* Hero: download speed + the action. */}
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[12.5px] text-[var(--mut)]">
            {running ? (
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--acc)] opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--acc)]" />
              </span>
            ) : (
              <ArrowDown size={13} />
            )}
            {heroLabel}
          </div>
          <div className="tnum mt-1 flex items-baseline gap-1.5 leading-none">
            <span className={`text-[34px] font-semibold tracking-[-0.03em] ${ran && down > 0 ? "text-[var(--ink)]" : "text-[var(--faint)]"}`}>
              {ran && down > 0 ? down.toFixed(1) : "\u2014"}
            </span>
            <span className="text-[13px] font-medium text-[var(--mut)]">Mbps</span>
          </div>
          <div className="tnum mt-1.5 text-[12px] text-[var(--mut)]">
            {downMB != null && ran ? `${downMB.toFixed(downMB < 10 ? 2 : 1)} MB/s` : state === "idle" ? "Download, upload and ping · about 15s" : "\u00a0"}
          </div>
        </div>
        {running ? (
          <button onClick={cancel} className="btn shrink-0">
            Cancel
          </button>
        ) : (
          <button onClick={run} className="btn primary shrink-0">
            <Zap size={14} /> {state === "done" || state === "error" ? "Run again" : "Run test"}
          </button>
        )}
      </div>

      {state === "error" && <p className="mt-3 text-[12.5px] text-[var(--err)]">{error}</p>}

      {ran && (
        <>
          {/* Secondary stats */}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Stat icon={<ArrowUp size={13} />} label="Upload" value={up > 0 ? up.toFixed(1) : null} unit="Mbps" active={phase === "upload"} />
            <Stat icon={<Gauge size={13} />} label="Ping" value={pingMs != null && pingMs > 0 ? pingMs.toFixed(0) : null} unit="ms" />
          </div>

          <div className="mt-4 h-14">
            <SpeedGraph samples={activeHist} color="var(--acc)" />
          </div>

          {(meta || result) && (
            <div
              className="tnum mt-3 flex items-center gap-1.5 truncate text-[12px] text-[var(--mut)]"
              data-tip={meta ? `Your IP ${meta.clientIp}${meta.clientLoc ? ` · ${meta.clientLoc}` : ""}` : undefined}
            >
              <Server size={12} className="shrink-0" />
              <span className="truncate">
                Cloudflare{meta?.serverColo ? ` · ${meta.serverColo}` : ""}
                {result ? ` · peak ${result.peakDownMbps.toFixed(0)}↓ ${result.peakUpMbps.toFixed(0)}↑ Mbps` : ""}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Compact secondary metric pill (no borders - tone only). */
function Stat({ icon, label, value, unit, active }: { icon: React.ReactNode; label: string; value: string | null; unit: string; active?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-2 rounded-[var(--r-ctl)] px-3 py-2.5 transition-colors ${active ? "bg-[var(--accw)]" : "bg-[var(--well)]"}`}>
      <span className="flex items-center gap-1.5 text-[12.5px] text-[var(--mut)]">
        {icon} {label}
      </span>
      <span className="tnum whitespace-nowrap text-[15px] font-semibold text-[var(--ink)]">
        {value ?? "-"}
        <span className="ml-1 text-[11.5px] font-medium text-[var(--mut)]">{unit}</span>
      </span>
    </div>
  );
}
