import type { Stage } from "../../lib/projects/state";
import { STEPS } from "./model";

/** The stages in one slim row: how many projects sit in each. A click jumps to that section (list) or filters by it (table). */
export function StepStrip({ counts, active, onPick }: { counts: Record<Stage, number>; active: Stage | null; onPick: (s: Stage) => void }) {
  return (
    <div className="step-wrap">
      <nav className="step-strip" aria-label="Project steps">
        {STEPS.map((s) => (
          <button
            key={s.id}
            aria-label={`${s.title}: ${counts[s.id]}`}
            aria-current={active === s.id || undefined}
            data-tip={s.desc}
            className={`${active === s.id ? "on" : ""} ${counts[s.id] === 0 ? "empty" : ""}`}
            onClick={() => onPick(s.id)}
          >
            <span className="n">{counts[s.id]}</span>
            <span>{s.title}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
