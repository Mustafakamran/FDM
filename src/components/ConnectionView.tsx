import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, Globe2, Search, Trash2, Zap } from "lucide-react";
import { useApp } from "../store/app";
import { useSpeedTest, AUTO_SERVER, type SpeedServer } from "../store/speedtest";
import { PageHeader } from "./ui";
import { Dialog } from "./ui/Dialog";
import { SpeedTestCard } from "./SpeedTestCard";

/** "Amsterdam, Netherlands (Clouvider)" → { place: "Amsterdam", country: "Netherlands", sponsor: "Clouvider" }. */
export function splitServerName(name: string) {
  const sponsor = name.match(/\(([^)]*)\)\s*$/)?.[1] ?? "";
  const where = name.replace(/\s*\([^)]*\)\s*$/, "");
  const parts = where.split(",").map((p) => p.trim()).filter(Boolean);
  const country = parts.length > 1 ? parts[parts.length - 1] : "";
  const place = parts.length > 1 ? parts.slice(0, -1).join(", ") : where;
  return { place, country, sponsor };
}

const when = (t: number) =>
  new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * The connection screen: run a test (Auto = Cloudflare's nearest edge, or a LibreSpeed server
 * picked by region), watch it live, and see past results.
 */
export function ConnectionView() {
  const setView = useApp((s) => s.setView);
  const st = useSpeedTest();
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    void st.loadServers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Servers grouped by country, filtered by the search (city, country or sponsor).
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, SpeedServer[]>();
    for (const s of st.servers ?? []) {
      if (q && !s.name.toLowerCase().includes(q)) continue;
      const c = splitServerName(s.name).country || "Other";
      map.set(c, [...(map.get(c) ?? []), s]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [st.servers, query]);
  const showAuto = !query.trim() || AUTO_SERVER.toLowerCase().includes(query.trim().toLowerCase()) || "nearest".includes(query.trim().toLowerCase());
  const running = st.status === "running";

  return (
    <div className="scroll-fade flex h-full flex-col gap-[14px] overflow-y-auto pb-6 pl-1 pr-4 pt-3">
      <PageHeader
        title="Connection"
        sub="Your internet speed, tested against a server near you or one you pick"
        actions={
          <button className="btn" onClick={() => setView({ kind: "home" })} aria-label="Back to Home">
            <ArrowLeft size={14} /> Home
          </button>
        }
      />

      <div className="grid min-h-0 grid-cols-1 gap-[14px] lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="ui-card">
          <SpeedTestCard graphHeight={120} />
        </div>

        {/* Test server: Auto first, then LibreSpeed servers by country. */}
        <div className="ui-card flex max-h-[420px] min-h-0 flex-col">
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="text-[15px] font-semibold text-[var(--ink)]">Test server</h3>
            <span className="text-[11.5px] text-[var(--faint)]">{st.servers ? `${st.servers.length} servers` : ""}</span>
          </div>
          <label className="relative mb-2 flex items-center">
            <Search size={13} className="pointer-events-none absolute left-2.5 text-[var(--mut)]" />
            <input
              type="search"
              aria-label="Search servers"
              placeholder="City, country or provider"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="field w-full !pl-8"
              disabled={running}
            />
          </label>
          <div role="listbox" aria-label="Test server" className="scroll-fade -mx-1 min-h-0 flex-1 overflow-y-auto px-1">
            {showAuto && (
              <ServerOption
                selected={!st.server}
                disabled={running}
                onPick={() => st.setServer(null)}
                title="Auto"
                sub="Nearest Cloudflare server"
                icon={<Zap size={13} />}
              />
            )}
            {st.serversError && <p className="px-2 py-2 text-[12px] text-[var(--warn)]">Couldn&apos;t load the server list: {st.serversError}</p>}
            {!st.servers && !st.serversError && <p className="px-2 py-2 text-[12px] text-[var(--faint)]">Loading servers…</p>}
            {groups.map(([country, list]) => (
              <div key={country} role="group" aria-label={country} className="mt-2">
                <div className="px-2 pb-1 text-[11px] font-medium text-[var(--faint)]">{country}</div>
                {list.map((s) => {
                  const n = splitServerName(s.name);
                  return (
                    <ServerOption
                      key={s.server + s.name}
                      selected={st.server?.name === s.name}
                      disabled={running}
                      onPick={() => st.setServer(s)}
                      title={n.place}
                      sub={n.sponsor}
                      label={s.name}
                      icon={<Globe2 size={13} />}
                    />
                  );
                })}
              </div>
            ))}
            {st.servers && groups.length === 0 && !showAuto && <p className="px-2 py-2 text-[12px] text-[var(--faint)]">No server matches “{query}”.</p>}
          </div>
        </div>
      </div>

      {/* Past tests */}
      <div className="ui-card">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold text-[var(--ink)]">History</h3>
            <p className="text-[12.5px] text-[var(--mut)]">{st.history.length ? `${st.history.length} test${st.history.length === 1 ? "" : "s"}` : "Your results will show up here"}</p>
          </div>
          {st.history.length > 0 && (
            <button className="btn" onClick={() => setConfirmClear(true)}>
              <Trash2 size={14} /> Clear history
            </button>
          )}
        </div>
        {st.history.length > 0 && (
          <table aria-label="Past tests" className="w-full text-left text-[12.5px]">
            <thead className="text-[11.5px] text-[var(--faint)]">
              <tr>
                <th className="pb-2 font-medium">When</th>
                <th className="pb-2 font-medium">Server</th>
                <th className="pb-2 text-right font-medium">Download</th>
                <th className="pb-2 text-right font-medium">Upload</th>
                <th className="pb-2 text-right font-medium">Ping</th>
              </tr>
            </thead>
            <tbody className="tnum">
              {st.history.map((h) => (
                <tr key={h.at} className="shadow-[inset_0_1px_0_var(--line)]">
                  <td className="py-2 text-[var(--mut)]">{when(h.at)}</td>
                  <td className="max-w-[260px] truncate py-2 text-[var(--ink-soft)]" title={h.server}>{h.server}</td>
                  <td className="py-2 text-right font-medium text-[var(--ink)]">{h.down.toFixed(1)} <span className="text-[var(--faint)]">Mbps</span></td>
                  <td className="py-2 text-right text-[var(--ink)]">{h.up.toFixed(1)} <span className="text-[var(--faint)]">Mbps</span></td>
                  <td className="py-2 text-right text-[var(--ink)]">{h.ping != null ? `${h.ping.toFixed(0)} ms` : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {confirmClear && (
        <Dialog
          onClose={() => setConfirmClear(false)}
          tone="danger"
          icon={<Trash2 size={17} />}
          title="Clear connection history?"
          subtitle={`${st.history.length} past test${st.history.length === 1 ? "" : "s"}`}
          footer={
            <>
              <button className="btn" onClick={() => setConfirmClear(false)}>Cancel</button>
              <button
                className="btn danger-solid"
                onClick={() => {
                  st.clearHistory();
                  setConfirmClear(false);
                }}
              >
                Clear
              </button>
            </>
          }
        >
          This removes the saved results. It can&apos;t be undone.
        </Dialog>
      )}
    </div>
  );
}

function ServerOption({
  selected, disabled, onPick, title, sub, label, icon,
}: {
  selected: boolean;
  disabled?: boolean;
  onPick: () => void;
  title: string;
  sub?: string;
  label?: string;
  icon: React.ReactNode;
}) {
  return (
    <button
      role="option"
      aria-selected={selected}
      aria-label={label ?? `${title}${sub ? ` · ${sub}` : ""}`}
      disabled={disabled}
      onClick={onPick}
      className={`flex w-full items-center gap-2.5 rounded-[var(--r-ctl)] px-2 py-[7px] text-left transition-colors disabled:opacity-60 ${
        selected ? "bg-[var(--accw)]" : "hover:bg-[var(--hover)]"
      }`}
    >
      <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${selected ? "bg-[var(--acc)] text-[var(--onacc)]" : "bg-[var(--well)] text-[var(--mut)]"}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] text-[var(--ink)]">{title}</span>
        {sub && <span className="block truncate text-[11.5px] text-[var(--faint)]">{sub}</span>}
      </span>
      {selected && <Check size={14} className="shrink-0 text-[var(--acc)]" />}
    </button>
  );
}
