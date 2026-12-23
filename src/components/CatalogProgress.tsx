import { useEffect, useState } from "react";
import { Minus, Search } from "lucide-react";
import { catalogLine, driveFraction, readingOf, useCatalog, wholeFraction, type CatalogState } from "../store/catalog";
import { useSettings } from "../store/settings";
import { useApp } from "../store/app";
import { accountLabel, useAccountMeta } from "../store/account-meta";
import { ProviderIcon } from "./icons";
import { StatusPill } from "./ui/StatusPill";
import { Button } from "./ui";
import type { Provider } from "../lib/tauri/commands";

/** Shorter than this isn't worth a notification. */
const WORTH_SHOWING_MS = 2500;

/** Whether the notification about drives being read is up. */
export function useCatalogPill(): boolean {
  const going = useCatalog((s) => !s.hidden && readingOf(s.byAccount).length > 0);
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!going) return setLasting(false);
    const t = setTimeout(() => setLasting(true), WORTH_SHOWING_MS);
    return () => clearTimeout(t);
  }, [going]);
  return going && lasting;
}

/** FDM reading what's on the drives, as a notification. Minimised, it goes on, and shows in Settings > Storage. */
export function CatalogPill() {
  const byAccount = useCatalog((s) => s.byAccount);
  const hide = useCatalog((s) => s.hide);
  const [open, setOpen] = useState(false);
  const line = catalogLine(byAccount);
  return (
    <StatusPill
      className="is-stacked"
      icon={<Search size={13} className="shrink-0 text-[var(--acc)]" aria-hidden />}
      title="Reading your drives"
      detail={line}
      fraction={wholeFraction(byAccount)}
      open={open}
      onToggle={() => setOpen((o) => !o)}
      label={`Reading your drives: ${line}`}
      action={
        <button
          onClick={hide}
          data-tip="Minimise. It goes on, see Settings, Storage"
          aria-label="Minimise"
          className="grid h-6 w-6 place-items-center rounded-[var(--r-sm)] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
        >
          <Minus size={14} />
        </button>
      }
    >
      <div className="max-h-[280px] overflow-y-auto border-t border-[var(--line)] px-3.5 py-2.5">
        <DriveList />
      </div>
    </StatusPill>
  );
}

/** Each drive and how far it is: those being read first. */
function DriveList() {
  const byAccount = useCatalog((s) => s.byAccount);
  const accounts = useApp((s) => s.accounts);
  const meta = useAccountMeta((s) => s.byId);
  const rank = (s: CatalogState) => (s.state === "reading" ? (s.items ? 0 : 1) : s.state === "waiting" ? 2 : 3);
  const all = Object.values(byAccount).sort((a, b) => rank(a) - rank(b) || a.accountId.localeCompare(b.accountId));
  return (
    <ul className="flex flex-col gap-2.5" aria-label="Drives">
      {all.map((s) => {
        const a = accounts.find((x) => x.id === s.accountId);
        const f = driveFraction(s);
        const items = `${s.items.toLocaleString()} ${s.items === 1 ? "item" : "items"}`;
        return (
          <li key={s.accountId} className="text-[12.5px]">
            <div className="flex items-center gap-2">
              <ProviderIcon provider={(a?.provider ?? (s.accountId.startsWith("dropbox") ? "dropbox" : "drive")) as Provider} size={13} />
              <span className="min-w-0 flex-1 truncate text-[var(--ink)]">{a ? accountLabel(meta[a.id]?.label, a) : s.accountId}</span>
              <span className="tnum shrink-0 text-[var(--mut)]">
                {s.state === "waiting" ? "Can't be reached, trying again" : s.state === "reading" && !s.items ? "Waiting for its turn" : items}
              </span>
            </div>
            {s.state === "reading" && s.items > 0 && f !== null && (
              <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-[var(--well)]">
                <div className="h-full rounded-full bg-[var(--acc)] transition-[width] duration-500" style={{ width: `${f * 100}%` }} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Settings > Storage: how current FDM's list of everything on the drives is, and its progress while it's read. */
export function CatalogSection() {
  const on = useSettings((s) => s.liveIndex);
  const byAccount = useCatalog((s) => s.byAccount);
  const look = useCatalog((s) => s.look);
  const all = Object.values(byAccount);
  const reading = readingOf(byAccount).length > 0;
  if (!on) return null;
  return (
    <section data-setting="Your drives" className="ui-card px-5 py-4">
      <div className="flex items-center justify-between gap-5">
        <div className="min-w-0">
          <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--ink)]">{reading ? "Reading your drives" : "Your drives"}</h2>
          <p className="tnum mt-0.5 text-[12.5px] text-[var(--mut)]">{catalogLine(byAccount)}</p>
        </div>
        {reading ? (
          <span className="tnum text-[13px] font-medium text-[var(--ink)]">{Math.round(wholeFraction(byAccount) * 100)}%</span>
        ) : (
          <Button variant="secondary" onClick={look} disabled={!all.length}>
            Read all again
          </Button>
        )}
      </div>
      {(reading || all.some((s) => s.state === "waiting")) && (
        <div className="mt-3.5 border-t border-[var(--line)] pt-3.5">
          <DriveList />
        </div>
      )}
    </section>
  );
}
