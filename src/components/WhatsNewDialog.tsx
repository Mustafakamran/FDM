import { useEffect, useState } from "react";
import { Sparkles, Box, ArrowDownUp, Puzzle } from "lucide-react";
import { CubeGlyph } from "./ui/Logo";
import { loadRaw, saveRaw } from "../lib/persisted";

/** Bump to show the dialog again for a future release. */
const SEEN_KEY = "whats_new_seen_v3";
/** Dev menu / anywhere: open the welcome dialog on demand. */
export const SHOW_WHATS_NEW_EVENT = "fdm:show-whats-new";

const HIGHLIGHTS = [
  { Icon: Sparkles, title: "A brand-new look", body: "Cleaner surfaces, smoother motion and one consistent style everywhere." },
  { Icon: Box, title: "A new logo", body: "The sliced cube: a box with your download cutting straight through." },
  { Icon: ArrowDownUp, title: "Transfers, reimagined", body: "Select, drag, bulk actions, copy links and live details at a glance." },
  { Icon: Puzzle, title: "A smarter extension", body: "See what's downloading right from Chrome's toolbar." },
];

/**
 * One-time "Welcome to the new FDM" dialog for the v3 design. Shown once per
 * install (after updating to / installing v3), and on demand from the dev menu.
 */
export function WhatsNewDialog() {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    // First run of the new design: open after the app has settled.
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

  const close = () => {
    saveRaw(SEEN_KEY, "1");
    setLeaving(true);
    window.setTimeout(() => {
      setOpen(false);
      setLeaving(false);
    }, 200);
  };

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 z-[230] flex items-center justify-center bg-black/35 p-6 transition-opacity duration-200 ${leaving ? "opacity-0" : "animate-fade"}`}
      onMouseDown={close}
    >
      <div
        role="dialog"
        aria-label="Welcome to the new FDM"
        className={`w-[460px] max-w-full overflow-hidden rounded-[var(--r-win)] bg-[var(--raised)] shadow-[var(--shadow-pop)] transition-transform duration-200 ${leaving ? "scale-95" : "animate-pop"}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Hero: the new mark */}
        <div className="relative flex flex-col items-center bg-[var(--well)] px-6 pb-6 pt-9">
          <div className="animate-pop" style={{ animationDelay: "120ms" }}>
            <CubeGlyph size={84} color="var(--acc)" />
          </div>
          <div className="mt-4 text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Welcome to the new FDM</div>
          <div className="mt-1 text-[13px] text-[var(--mut)]">Version 3 · a fresh design, same FDM you know</div>
        </div>

        {/* Highlights */}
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

        <div className="flex justify-end px-5 pb-5">
          <button onClick={close} className="btn primary h-[36px] px-5" autoFocus>
            Get started
          </button>
        </div>
      </div>
    </div>
  );
}
