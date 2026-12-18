import { ChevronRight } from "lucide-react";
import type { Stage } from "../../lib/projects/state";
import { STEPS } from "./model";

/** The stages across the top: how many projects sit in each; a click jumps to that section. */
export function StepStrip({ counts, active, onPick }: { counts: Record<Stage, number>; active: Stage | null; onPick: (s: Stage) => void }) {
  return (
    <nav className="step-strip" aria-label="Project steps">
      {STEPS.map((s, i) => (
        <button
          key={s.id}
          aria-label={`${s.title}: ${counts[s.id]}`}
          className={`${active === s.id ? "on" : ""} ${counts[s.id] === 0 ? "empty" : ""}`}
          onClick={() => onPick(s.id)}
        >
          <div className="n">{counts[s.id]}</div>
          <div className="mt-0.5 text-[13px] font-medium text-[var(--ink)]">{s.title}</div>
          <div className="truncate text-[12px] text-[var(--faint)]">{s.desc}</div>
          {i < STEPS.length - 1 && <ChevronRight size={14} className="chev" aria-hidden />}
        </button>
      ))}
    </nav>
  );
}
