import { ACCENTS, type Accent, type Theme } from "../store/theme";

/** Each accent's name, and its colour with what's written on it, as index.css has them for dark and light. */
const LOOK: Record<Accent, { name: string; dark: string; light: string }> = {
  mono: { name: "Mono", dark: "#f3f3f3", light: "#1c1c1c" },
  blue: { name: "Blue", dark: "#5b9cf6", light: "#2563eb" },
  purple: { name: "Purple", dark: "#a78bfa", light: "#7c3aed" },
  rose: { name: "Rose", dark: "#fb7185", light: "#e11d48" },
  orange: { name: "Orange", dark: "#fb923c", light: "#ea580c" },
  teal: { name: "Teal", dark: "#2dd4bf", light: "#0d9488" },
};

/** Accent colours as small pieces of FDM: a switch, a button and a progress bar in the colour itself. */
export function AccentPicker({ theme, value, onPick }: { theme: Theme; value: Accent; onPick: (a: Accent) => void }) {
  return (
    <div className="accent-grid" role="radiogroup" aria-label="Accent colour">
      {ACCENTS.map((a) => (
        <button
          key={a}
          type="button"
          role="radio"
          aria-checked={a === value}
          className="accent-tile"
          style={{ "--t": LOOK[a][theme], "--on-tile": theme === "dark" ? "#141414" : "#ffffff" } as React.CSSProperties}
          onClick={() => onPick(a)}
        >
          <span className="accent-scene" aria-hidden>
            <span className="flex items-center justify-between">
              <span className="knob"><span /></span>
              <span className="go" />
            </span>
            <span className="bar"><span /></span>
          </span>
          {LOOK[a].name}
        </button>
      ))}
    </div>
  );
}
