import { useSavePrompt } from "../store/save-prompt";
import { FilePickerDialog } from "./FilePicker";

/**
 * "Save download" for browser captures (when "Ask where to save" is on) - FDM's
 * own file browser in save mode: name field + browse to any folder, opening in
 * the suggested folder. Replaces the native OS save panel.
 */
export function SavePrompt() {
  const current = useSavePrompt((s) => s.current);
  const finish = useSavePrompt((s) => s.finish);
  if (!current) return null;
  return (
    <FilePickerDialog
      key={`${current.name}|${current.folder}`}
      req={{
        mode: "save",
        title: "Save download",
        defaultName: current.name,
        nameLocked: current.nameLocked,
        startDir: current.folder,
        purpose: "download",
        confirmLabel: "Download",
      }}
      source={current.source}
      onDone={(r) => finish(r && typeof r === "object" && !Array.isArray(r) ? r : null)}
    />
  );
}
