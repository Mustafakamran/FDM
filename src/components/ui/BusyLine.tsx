import { useEffect, useState } from "react";
import { nextPhraseIndex, phrasesFor, type BusyKind } from "../../lib/busy-phrases";

const GLYPHS = ["·", "✢", "✳", "✶", "✻", "✽", "✻", "✶", "✳", "✢"];
const PHRASE_MS = 2400;
const GLYPH_MS = 120;

/**
 * A playful loading line - a twinkling glyph and a shimmering "Building a nest…" - that rolls to a
 * new line every couple of seconds. `kind` picks lines that fit where it's shown.
 */
export function BusyLine({ kind = "working", className = "" }: { kind?: BusyKind; className?: string }) {
  const list = phrasesFor(kind);
  const [i, setI] = useState(() => Math.floor(Math.random() * list.length));
  const [g, setG] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setI((cur) => nextPhraseIndex(cur, list.length, Math.random)), PHRASE_MS);
    return () => clearInterval(t);
  }, [list.length]);

  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setG((n) => (n + 1) % GLYPHS.length), GLYPH_MS);
    return () => clearInterval(t);
  }, []);

  return (
    <span role="status" className={`busy-line inline-flex min-w-0 items-center gap-1.5 text-[12.5px] ${className}`}>
      <span aria-hidden className="busy-glyph w-[1em] shrink-0 text-center text-[var(--acc)]">
        {GLYPHS[g]}
      </span>
      <span key={i} className="busy-text inline-block min-w-0 truncate">
        {list[i % list.length]}
      </span>
    </span>
  );
}
