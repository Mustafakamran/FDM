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

/** Where a project's footage is: one line per drive named on its Notion card. */
export function PresenceList({ presence, compact = false }: { presence: Presence[]; compact?: boolean }) {
  if (presence.length === 0) {
    return <span className="text-[12.5px] text-[var(--faint)]">No drive on the Notion card</span>;
  }
  return (
    <ul className={`flex min-w-0 flex-col ${compact ? "gap-0.5" : "gap-1"}`}>
      {presence.map((pr) => {
        const t = TONE[pr.state];
        return (
          <li key={pr.drive} className="flex min-w-0 items-center gap-2 text-[12.5px]" style={{ color: t.text }} title={pr.path}>
            <span
              aria-hidden
              className="h-[7px] w-[7px] shrink-0 rounded-full"
              style={t.hollow ? { boxShadow: `inset 0 0 0 1.5px ${t.dot}` } : { background: t.dot }}
            />
            <span className="truncate">{TEXT[pr.state](pr.drive)}</span>
          </li>
        );
      })}
    </ul>
  );
}
