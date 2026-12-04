/** On/off switch (the Projects "Copy to drive automatically" style). */
export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      onClick={() => onChange(!on)}
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-200 ${on ? "bg-[var(--acc)]" : "bg-[var(--well)] shadow-[inset_0_0_0_1px_var(--edge-strong)]"}`}
    >
      <span
        className={`absolute left-[3px] top-[3px] h-4 w-4 rounded-full shadow-[0_1px_3px_rgba(0,0,0,.3)] transition-transform duration-200 ${on ? "translate-x-[16px] bg-[var(--onacc)]" : "bg-white"}`}
      />
    </button>
  );
}
