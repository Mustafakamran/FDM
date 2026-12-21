import type { ReactNode } from "react";

/**
 * A strip that unrolls and rolls up, what's under it gliding along. Always there, so closing animates
 * too; while closed nothing in it can be reached. `gap` is the space its flex parent puts between items,
 * which a closed strip mustn't take.
 */
export function Reveal({ open, gap, children }: { open: boolean; gap: number; children: ReactNode }) {
  return (
    <div className={`reveal ${open ? "is-open" : ""}`} style={{ marginTop: open ? 0 : -gap }} aria-hidden={!open} inert={!open}>
      <div>{children}</div>
    </div>
  );
}
