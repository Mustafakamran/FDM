import type { Presence } from "../../lib/projects/flow";

const TEXT: Record<Presence["state"], (d: string) => string> = {
  on: (d) => `On ${d}`,
  maybe: (d) => `Maybe on ${d}`,
  missing: (d) => `Not found on ${d}`,
  offline: (d) => `${d} not connected`,
  scanning: (d) => `Checking ${d}…`,
};

const TONE: Record<Presence["state"], { dot: string; text: string; hollow?: boolean }> = {
  on: { dot: "var(--ok)", text: "var(--ok)" },
  maybe: { dot: "var(--warn)", text: "var(--mut)" },
  missing: { dot: "var(--warn)", text: "var(--warn)" },
  offline: { dot: "var(--faint)", text: "var(--faint)", hollow: true },
  scanning: { dot: "var(--faint)", text: "var(--faint)", hollow: true },
};

/**
 * Where a project's footage is: one line per drive named on its Notion card. `target` (before the footage
 * exists): a connected drive without the folder is where it will go ("→ Texas 2TB"), not a missing copy.
 */
export function PresenceList({ presence, compact = false, target = false }: { presence: Presence[]; compact?: boolean; target?: boolean }) {
  if (presence.length === 0) {
    return <span className="text-[12.5px] text-[var(--faint)]">No drive on the Notion card</span>;
  }
  return (
    <ul className={`flex min-w-0 flex-col ${compact ? "gap-0.5" : "gap-1"}`}>
      {presence.map((pr) => {
        const asTarget = target && (pr.state === "missing" || pr.state === "maybe");
        const t = asTarget ? { dot: "var(--ok)", text: "var(--ink-soft)" } : TONE[pr.state];
        const text = asTarget ? `→ ${pr.drive}` : TEXT[pr.state](pr.drive);
        return (
          <li
            key={pr.drive}
            className="flex min-w-0 items-center gap-2 text-[12.5px]"
            style={{ color: t.text }}
            title={asTarget ? `${pr.drive} is connected` : pr.path}
          >
            <span
              aria-hidden
              className="h-[7px] w-[7px] shrink-0 rounded-full"
              style={"hollow" in t && t.hollow ? { boxShadow: `inset 0 0 0 1.5px ${t.dot}` } : { background: t.dot }}
            />
            <span className="truncate">{text}</span>
          </li>
        );
      })}
    </ul>
  );
}
