import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, ExternalLink, Loader2, X } from "lucide-react";

/**
 * One picture over the whole window. It opens fitted; a click shows it at full size (scroll to move
 * around) and another fits it again. The arrow keys step through, Esc or a click beside it closes.
 */
export function ImageLightbox({ id, name, load, place = "", onStep, onBrowser, onClose }: {
  /** Changes with the picture. */
  id: string;
  name: string;
  load: () => Promise<string>;
  /** "2 of 5". */
  place?: string;
  onStep?: (by: 1 | -1) => void;
  onBrowser?: () => void;
  onClose: () => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);
  /** Whether the picture is larger than it's shown, so there's something to zoom to. */
  const [larger, setLarger] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const keys = useRef({ onStep, onClose });
  keys.current = { onStep, onClose };

  useEffect(() => {
    let live = true;
    setSrc(null);
    setFailed(false);
    setFull(false);
    setLarger(false);
    load().then((s) => live && setSrc(s), () => live && setFailed(true));
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current?.focus();
    // First in line, so the page behind doesn't react to the same key.
    const key = (e: KeyboardEvent) => {
      const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (e.key !== "Escape" && !by) return;
      e.preventDefault();
      e.stopPropagation();
      if (by) keys.current.onStep?.(by);
      else keys.current.onClose();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      back?.focus?.();
    };
  }, []);

  return createPortal(
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={name || "Picture"} className="lightbox animate-fade">
      <div className={`lightbox-stage ${full ? "is-full" : ""}`} onClick={(e) => e.target === e.currentTarget && onClose()}>
        {failed ? (
          <p className="text-[13.5px] text-white/70">This picture couldn&apos;t be loaded.</p>
        ) : !src ? (
          <Loader2 size={22} className="animate-spin text-white/60" aria-label="Loading picture" />
        ) : (
          <img
            key={id}
            src={src}
            alt={name}
            draggable={false}
            className={larger ? (full ? "cursor-zoom-out" : "cursor-zoom-in") : ""}
            onLoad={(e) => setLarger(e.currentTarget.naturalWidth > e.currentTarget.clientWidth + 1)}
            onClick={() => larger && setFull(!full)}
          />
        )}
      </div>
      <div className="lightbox-bar">
        <span className="min-w-0 truncate text-[13px] text-white/85">{name}</span>
        {place && <span className="tnum shrink-0 text-[12.5px] text-white/50">{place}</span>}
        <span className="flex-1" />
        {onBrowser && <button type="button" aria-label="Open in browser" data-tip="Open in browser" onClick={onBrowser}><ExternalLink size={16} /></button>}
        <button type="button" aria-label="Close picture" onClick={onClose}><X size={18} /></button>
      </div>
      {onStep && (
        <>
          <button type="button" className="lightbox-step left-4" aria-label="Previous picture" onClick={() => onStep(-1)}><ChevronLeft size={22} /></button>
          <button type="button" className="lightbox-step right-4" aria-label="Next picture" onClick={() => onStep(1)}><ChevronRight size={22} /></button>
        </>
      )}
    </div>,
    document.body,
  );
}
