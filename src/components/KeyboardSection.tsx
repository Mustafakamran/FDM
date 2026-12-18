import { useEffect, useState } from "react";
import { Plus, RotateCcw, X } from "lucide-react";
import { ACTIONS, comboOf, SCOPES, showCombo, useShortcuts, whyNot, type Action } from "../lib/shortcuts";
import { Button } from "./ui";

/** Settings > Keyboard: every shortcut, click a key to press a new one. */
export function KeyboardSection() {
  const custom = useShortcuts((s) => s.custom);
  const { set, assign, reset } = useShortcuts.getState();
  // Waiting for keys: for this action, in place of `replace` (or as one more).
  const [rec, setRec] = useState<{ id: string; replace?: string } | null>(null);
  const [note, setNote] = useState<{ id: string; text: string; bad?: boolean } | null>(null);

  useEffect(() => {
    if (!rec) return;
    const onKey = (e: KeyboardEvent) => {
      // Nothing else may react: not the shortcut this spells, not Esc closing Settings.
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") return setRec(null);
      const combo = comboOf(e);
      if (!combo) return;
      const no = whyNot(rec.id, combo);
      if (no) return setNote({ id: rec.id, text: no, bad: true });
      const lost = assign(rec.id, combo, rec.replace);
      setNote(lost.length ? { id: rec.id, text: `${lost.join(" and ")} no longer use${lost.length === 1 ? "s" : ""} ${showCombo(combo)}` } : null);
      setRec(null);
    };
    const onDown = (e: MouseEvent) => {
      if (!(e.target as Element | null)?.closest("[data-recording]")) setRec(null);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onDown, true);
    };
  }, [rec, assign]);

  const start = (id: string, replace?: string) => {
    setNote(null);
    setRec({ id, replace });
  };
  const recording = (
    <span data-recording className="inline-flex h-[26px] items-center rounded-[var(--r-sm)] bg-[var(--accw)] px-2 text-[12px] font-medium text-[var(--acc)]">
      Press keys…
    </span>
  );

  const row = (a: Action) => {
    const keys = custom[a.id] ?? a.keys;
    const mine = rec?.id === a.id;
    return (
      <div key={a.id} data-setting={a.label} role="group" aria-label={a.label} className="group border-t border-[var(--line)] py-2 first:border-t-0">
        <div className="flex min-h-[28px] items-center gap-3">
          <span className="min-w-0 flex-1 text-[13px] text-[var(--ink)]">{a.label}</span>
          {custom[a.id] && (
            <button className="icon-btn" onClick={() => reset(a.id)} aria-label={`Reset ${a.label}`} data-tip="Back to default">
              <RotateCcw size={13} />
            </button>
          )}
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {keys.map((k) =>
              mine && rec.replace === k ? (
                <span key={k}>{recording}</span>
              ) : (
                <span key={k} className="inline-flex h-[26px] items-center rounded-[var(--r-sm)] bg-[var(--well)] text-[12px] font-medium text-[var(--ink-soft)] shadow-[inset_0_0_0_1px_var(--edge)]">
                  <button onClick={() => start(a.id, k)} aria-label={`Change ${showCombo(k)}`} data-tip="Click, then press new keys" className="h-full min-w-[26px] px-2 hover:text-[var(--ink)]">
                    {showCombo(k)}
                  </button>
                  <button onClick={() => set(a.id, keys.filter((x) => x !== k))} aria-label={`Remove ${showCombo(k)}`} className="grid h-full w-5 place-items-center rounded-r-[var(--r-sm)] text-[var(--faint)] hover:text-[var(--ink)]">
                    <X size={11} />
                  </button>
                </span>
              ),
            )}
            {mine && rec.replace === undefined ? (
              recording
            ) : (
              <button className="icon-btn" onClick={() => start(a.id)} aria-label={`Add a shortcut for ${a.label}`} data-tip="Add a shortcut">
                <Plus size={14} />
              </button>
            )}
          </div>
        </div>
        {note?.id === a.id && (
          <p role="status" className={`mt-1 text-right text-[12px] ${note.bad ? "text-[var(--err)]" : "text-[var(--mut)]"}`}>
            {note.text}
          </p>
        )}
      </div>
    );
  };

  return (
    <>
      {SCOPES.map((s) => (
        <section key={s.title} className="ui-card px-5 pb-1 pt-4">
          <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--ink)]">{s.title}</h2>
          {s.hint && <p className="mt-0.5 text-[12.5px] text-[var(--mut)]">{s.hint}</p>}
          <div className="mt-2">{ACTIONS.filter((a) => s.id.includes(a.scope)).map(row)}</div>
        </section>
      ))}
      <div className="flex justify-end">
        <Button variant="secondary" onClick={() => { reset(); setNote(null); }} disabled={Object.keys(custom).length === 0}>
          <RotateCcw size={14} /> Reset all shortcuts
        </Button>
      </div>
    </>
  );
}
