import { useEffect } from "react";
import { X } from "lucide-react";
import { useUI } from "../store/ui";
import { SettingsView } from "./SettingsView";

export function SettingsDialog() {
  const { settingsOpen, closeSettings } = useUI();

  // Esc closes the dialog (standard dialog affordance).
  useEffect(() => {
    if (!settingsOpen) return;
    // What's new opens on top of Settings: Esc there closes only that.
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector(".wn-scrim") && closeSettings();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [settingsOpen, closeSettings]);

  if (!settingsOpen) return null;
  return (
    <div
      className="settings-backdrop animate-fade fixed inset-0 z-[80] flex items-center justify-center overflow-auto p-6"
      onClick={closeSettings}
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div
        className="settings-dlg animate-pop relative my-auto w-full max-w-[1120px] overflow-hidden rounded-[var(--r-win)] bg-[var(--outer-flat)] dlg-shadow"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={closeSettings}
          aria-label="Close settings"
          data-tip="Close"
          className="icon-btn absolute right-3 top-3 z-10"
        >
          <X size={16} />
        </button>
        <SettingsView />
      </div>
    </div>
  );
}
