import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Gauge, Zap, Server } from "lucide-react";
import { useSpeedTest, AUTO_SERVER } from "../store/speedtest";
import { SpeedGraph } from "./ui/SpeedGraph";

/** Speed test status line under the numbers. */
export function phaseLabel(status: string, phase: string | null): string {
  if (status === "done") return "Complete";
  return phase === "upload" ? "Testing upload…" : phase === "download" ? "Testing download…" : "Starting…";
}

/**
 * The connection test, compact (Home): download speed, upload and ping, the live graph and the
 * server it ran against. Shares its state with the full Connection screen.
 */
export function SpeedTestCard({ graphHeight = 56, fill = false }: { graphHeight?: number; fill?: boolean }) {
  // Filling a Home card: the speed line takes the height left under the numbers. When that's too
  // little (a short card) and the card is wide, it moves up beside the big number instead, so the
  // line is always there; the server line stays at the bottom with the Download / Upload switch.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [below, setBelow] = useState<HTMLDivElement | null>(null);
  const [rootW, setRootW] = useState(0);
  const [belowH, setBelowH] = useState(graphHeight);
  useEffect(() => {
    if (!fill || !root || !below) return;
    const ro = new ResizeObserver(() => {
      setRootW(root.clientWidth);
      setBelowH(Math.floor(below.clientHeight));
    });
    ro.observe(root);
    ro.observe(below);
    return () => ro.disconnect();
  }, [fill, root, below]);
  const st = useSpeedTest();
  const running = st.status === "running";
  const ran = running || st.status === "done";
  const downMB = st.down > 0 ? st.down / 8 : null;
  // While testing, the chart follows the phase; once done you pick which run to look at.
  const [picked, setPicked] = useState<"download" | "upload">("download");
  const series = running ? (st.phase === "upload" ? "upload" : "download") : picked;
  const activeHist = series === "upload" ? st.upHist : st.downHist;
  const serverName = st.server?.name ?? AUTO_SERVER;

  const lineBelow = !fill || belowH >= (rootW >= 520 ? 44 : 24);
  const lineBeside = fill && !lineBelow && rootW >= 300;
  const graph = (h: number) => (
    <SpeedGraph samples={activeHist} height={h} color="var(--acc)" format={(v) => `${v.toFixed(1)} Mbps`} seriesLabel={series === "upload" ? "Upload" : "Download"} />
  );
  const toggle = !running && st.upHist.length > 1 && (
    <div className="seg" role="group" aria-label="Chart">
      <button className={picked === "download" ? "on" : ""} aria-pressed={picked === "download"} onClick={() => setPicked("download")}>
        Download
      </button>
      <button className={picked === "upload" ? "on" : ""} aria-pressed={picked === "upload"} onClick={() => setPicked("upload")}>
        Upload
      </button>
    </div>
  );

  return (
    <div ref={setRoot} className={fill ? "flex min-h-0 flex-1 flex-col" : ""}>
      <div className="flex shrink-0 items-start justify-between gap-4">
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
            {running ? phaseLabel(st.status, st.phase) : "Download"}
          </div>
          <div className="tnum mt-1 flex items-baseline gap-1.5 leading-none">
            <span className={`text-[34px] font-semibold tracking-[-0.03em] ${ran && st.down > 0 ? "text-[var(--ink)]" : "text-[var(--faint)]"}`}>
              {ran && st.down > 0 ? st.down.toFixed(1) : "—"}
            </span>
            <span className="text-[13px] font-medium text-[var(--mut)]">Mbps</span>
          </div>
          <div className="tnum mt-1.5 text-[12px] text-[var(--mut)]">
            {downMB != null && ran ? `${downMB.toFixed(downMB < 10 ? 2 : 1)} MB/s` : st.status === "idle" ? "Download, upload and ping · about 15s" : " "}
          </div>
        </div>
        {ran && lineBeside && <div className="mt-2 min-w-0 flex-1 self-center">{graph(64)}</div>}
        {running ? (
          <button onClick={() => void st.cancel()} className="btn shrink-0">
            Cancel
          </button>
        ) : (
          <button onClick={() => void st.run()} className="btn primary shrink-0">
            <Zap size={14} /> {st.status === "done" || st.status === "error" ? "Run again" : "Run test"}
          </button>
        )}
      </div>

      {st.status === "error" && <p className="mt-3 text-[12.5px] text-[var(--err)]">{st.error}</p>}

      {ran && (
        <div className="mt-4 grid shrink-0 grid-cols-2 gap-2">
          <Stat icon={<ArrowUp size={13} />} label="Upload" value={st.up > 0 ? st.up.toFixed(1) : null} unit="Mbps" active={st.phase === "upload"} />
          <Stat icon={<Gauge size={13} />} label="Ping" value={st.pingMs != null && st.pingMs > 0 ? st.pingMs.toFixed(0) : null} unit="ms" />
        </div>
      )}
      {ran && !fill && toggle && <div className="mt-4 flex justify-end">{toggle}</div>}
      {fill ? (
        // Always present (empty when the line sits beside the number) so its height is measurable.
        <div ref={setBelow} className="mt-3 min-h-0 flex-1">
          {ran && lineBelow && belowH > 0 && graph(belowH)}
        </div>
      ) : (
        ran && <div className="mt-3" style={{ height: graphHeight }}>{graph(graphHeight)}</div>
      )}

      <div className={`flex shrink-0 items-center gap-3 ${fill ? "pt-3" : "mt-3"}`}>
        <div
          className="tnum flex min-w-0 flex-1 items-center gap-1.5 truncate text-[12px] text-[var(--mut)]"
          data-tip={st.meta?.clientIp ? `Your IP ${st.meta.clientIp}${st.meta.clientLoc ? ` · ${st.meta.clientLoc}` : ""}` : undefined}
        >
          <Server size={12} className="shrink-0" />
          <span className="truncate">
            {serverName}
            {!st.server && st.meta?.serverColo ? ` · ${st.meta.serverColo}` : ""}
          </span>
        </div>
        {fill && ran && toggle && <div className="shrink-0 origin-right scale-90">{toggle}</div>}
      </div>
    </div>
  );
}

/** Compact secondary metric pill (no borders - tone only). */
export function Stat({ icon, label, value, unit, active }: { icon: React.ReactNode; label: string; value: string | null; unit: string; active?: boolean }) {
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
