import { useEffect, useState } from "react";
import { formatUiBuild } from "../lib/ui-build";
import { ArrowDownUp, Globe, History, Megaphone, RefreshCw, X } from "lucide-react";
import { useUiUpdate } from "../store/ui-update";
import { CubeGlyph } from "./ui/Logo";
import { loadRaw, saveRaw } from "../lib/persisted";

/** The release these notes describe. Bump it (and the highlights) to show the dialog again. */
export const RELEASE = "3.2";
const SEEN_KEY = `whats_new_seen_v${RELEASE}`;
/** The sidebar card has its own "seen" - it stays until you open it or close it. */
const CARD_KEY = `whats_new_card_v${RELEASE}`;
/** Dev menu / Settings: open the release notes on demand. */
export const SHOW_WHATS_NEW_EVENT = "fdm:show-whats-new";

const HIGHLIGHTS = [
  {
    Icon: History,
    title: "Download history and Connection",
    body: "Everything you've downloaded over 7, 30 or 90 days, and a speed test against a server you pick.",
  },
  {
    Icon: ArrowDownUp,
    title: "Clearer transfers",
    body: "Progress runs along each row, and the details panel shows the server, connections and when it should finish.",
  },
  {
    Icon: RefreshCw,
    title: "Updates that wait for you",
    body: "New versions download after your transfers finish, then just restart to update.",
  },
  {
    Icon: Globe,
    title: "A download dialog in your browser",
    body: "The extension asks for the name and folder right on the page, and lets you choose what FDM takes over.",
  },
];

/**
 * Release notes, shown once after updating to (or installing) this release, and on demand from the
 * dev menu or Settings.
 */
export function WhatsNewDialog() {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    // First launch of this release: open after the app has settled.
    if (!loadRaw(SEEN_KEY, "")) {
      const t = window.setTimeout(() => setOpen(true), 700);
      return () => window.clearTimeout(t);
    }
  }, []);

  useEffect(() => {
    const show = () => {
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

  const close = (then?: () => void) => {
    saveRaw(SEEN_KEY, "1");
    setLeaving(true);
    window.setTimeout(() => {
      setOpen(false);
      setLeaving(false);
      then?.();
    }, 200);
  };

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 z-[230] flex items-center justify-center p-6 transition-opacity duration-200 ${leaving ? "opacity-0" : "animate-fade"}`}
      onMouseDown={() => close()}
    >
      <div
        role="dialog"
        aria-label={`What's new in FDM ${RELEASE}`}
        className={`w-[460px] max-w-full dlg-card overflow-hidden transition-transform duration-200 ${leaving ? "scale-95" : "animate-pop"}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="relative flex flex-col items-center bg-[var(--well)] px-6 pb-6 pt-8">
          <div className="animate-pop" style={{ animationDelay: "120ms" }}>
            <CubeGlyph size={64} color="var(--acc)" />
          </div>
          <div className="mt-4 text-[21px] font-semibold tracking-[-0.02em] text-[var(--ink)]">What&apos;s new in FDM {RELEASE}</div>
          <div className="mt-1 text-[13px] text-[var(--mut)]">Easier to follow, faster to find</div>
        </div>

        <div className="flex flex-col gap-1 px-4 py-4">
          {HIGHLIGHTS.map(({ Icon, title, body }, i) => (
            <div key={title} className="animate-item flex items-start gap-3 rounded-[var(--r-ctl)] px-2 py-2" style={{ animationDelay: `${180 + i * 60}ms` }}>
              <span className="grid h-[32px] w-[32px] shrink-0 place-items-center rounded-full bg-[var(--accw)] text-[var(--acc)]">
                <Icon size={15} />
              </span>
              <div className="min-w-0">
                <div className="text-[13.5px] font-medium text-[var(--ink)]">{title}</div>
                <div className="mt-[1px] text-[12.5px] leading-snug text-[var(--mut)]">{body}</div>
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 pb-5">
          <button onClick={() => close()} className="btn primary h-[36px] px-5" autoFocus>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The sidebar's "What's new in 3.2" card: there after updating, until you open the notes from it or
 * close it. Collapsed, it's a small round button.
 */
export function WhatsNewCard({ collapsed }: { collapsed: boolean }) {
  const [show, setShow] = useState(() => !loadRaw(CARD_KEY, ""));
  if (!show) return null;
  const done = () => {
    saveRaw(CARD_KEY, "1");
    setShow(false);
  };
  const open = () => {
    done();
    window.dispatchEvent(new Event(SHOW_WHATS_NEW_EVENT));
  };
  if (collapsed)
    return (
      <button className="s-new-rail animate-pop" onClick={open} aria-label={`What's new in ${RELEASE}`} data-tip={`What's new in ${RELEASE}`}>
        <Megaphone size={15} />
      </button>
    );
  return (
    <div className="s-new animate-pop">
      <button className="flex min-w-0 flex-1 items-center gap-[10px] text-left" onClick={open} aria-label={`What's new in ${RELEASE}`}>
        <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] bg-[var(--accw)] text-[var(--acc)]">
          <Megaphone size={14} />
        </span>
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[13px] font-semibold text-[var(--ink)]">What&apos;s new in {RELEASE}</span>
          <span className="block truncate text-[11.5px] text-[var(--mut)]">See what changed</span>
        </span>
      </button>
      <button onClick={done} aria-label="Hide what's new" data-tip="Hide" className="grid h-6 w-6 shrink-0 place-items-center rounded-[var(--r-sm)] text-[var(--faint)] hover:bg-[var(--hover)] hover:text-[var(--ink)]">
        <X size={12} />
      </button>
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
          <ul className="s-upd4-notes relative mt-[6px]" title={notes.join("\n")}>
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
