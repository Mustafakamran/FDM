import { useEffect, useState } from "react";
import { AlertCircle, Copy, Check, ChevronRight } from "lucide-react";
import { useErrorDialog } from "../store/error-dialog";
import { Dialog } from "./ui/Dialog";

/**
 * App-wide error dialog. Shows a friendly title + message, with the raw technical
 * detail tucked behind a disclosure (copyable for support). Mount ONCE near the
 * app root; renders nothing when no error is open. Esc or backdrop closes.
 */
export function ErrorDialog() {
  const current = useErrorDialog((s) => s.current);
  const close = useErrorDialog((s) => s.close);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setOpen(false);
    setCopied(false);
  }, [current]);

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [current, close]);

  if (!current) return null;

  const copy = () => {
    if (!current.detail) return;
    void navigator.clipboard?.writeText(current.detail).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});
  };

  return (
    <Dialog
      onClose={close}
      z={170}
      width={460}
      tone="danger"
      icon={<AlertCircle size={17} />}
      title={current.title}
      subtitle={current.message}
      footer={
        <>
          <button onClick={close} className="btn">Close</button>
          {current.onRetry && (
            <button
              onClick={() => {
                const r = current.onRetry;
                close();
                r?.();
              }}
              className="btn primary"
            >
              Retry
            </button>
          )}
        </>
      }
    >
      {current.detail && (
        <div>
          <button onClick={() => setOpen((v) => !v)} className="flex items-center gap-1 text-[12px] font-medium text-[var(--mut)] hover:text-[var(--ink)]">
            <ChevronRight size={13} className={`transition-transform ${open ? "rotate-90" : ""}`} /> Technical details
          </button>
          {open && (
            <div className="relative mt-2">
              <pre className="select-text max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-[var(--r-ctl)] bg-[var(--well)] p-3 pr-10 text-[11px] leading-relaxed text-[var(--mut)]">{current.detail}</pre>
              <button onClick={copy} data-tip="Copy" aria-label="Copy details" className="icon-btn absolute right-1.5 top-1.5 h-7 w-7">
                {copied ? <Check size={13} className="text-[var(--ok)]" /> : <Copy size={13} />}
              </button>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
