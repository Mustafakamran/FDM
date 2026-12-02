import { useEffect, useState } from "react";
import { HardDrive, ShieldCheck, Sparkles } from "lucide-react";
import { CubeGlyph } from "./ui/Logo";
import { NotionIcon } from "./icons";
import { loadRaw, saveRaw } from "../lib/persisted";
import { notionReady, useSettings } from "../store/settings";
import { useUI } from "../store/ui";

/** The release these notes describe. Bump it (and the highlights) to show the dialog again. */
export const RELEASE = "3.1";
const SEEN_KEY = `whats_new_seen_v${RELEASE}`;
/** Dev menu / Settings: open the release notes on demand. */
export const SHOW_WHATS_NEW_EVENT = "fdm:show-whats-new";

const HIGHLIGHTS = [
  {
    Icon: NotionIcon,
    title: "Projects, straight from Notion",
    body: "Every active card in one place, step by step: what to download, what to copy to a drive, what to check.",
  },
  {
    Icon: HardDrive,
    title: "Drives in the sidebar",
    body: "Plugged-in drives show up like accounts, with what's on them sorted by client and couple.",
  },
  {
    Icon: ShieldCheck,
    title: "Free up space, safely",
    body: "A folder is only offered for deletion when every card of that couple is Success in Notion, and you confirm each delete.",
  },
  {
    Icon: Sparkles,
    title: "Smoother everywhere",
    body: "Docked side panels, a macOS-style storage chart, and scrollbars that only appear while you scroll.",
  },
];

/**
 * Release notes, shown once after updating to (or installing) this release, and on demand from the
 * dev menu or Settings.
 */
export function WhatsNewDialog() {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const notionOn = useSettings(notionReady);
  const openSettings = useUI((s) => s.openSettings);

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
          <div className="mt-1 text-[13px] text-[var(--mut)]">Projects and Drives, powered by your Notion database</div>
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
          {!notionOn && (
            <button onClick={() => close(openSettings)} className="btn h-[36px] px-4">
              Connect Notion
            </button>
          )}
          <button onClick={() => close()} className="btn primary h-[36px] px-5" autoFocus>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
