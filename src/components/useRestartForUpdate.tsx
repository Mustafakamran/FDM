import { useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { useUpdater } from "../store/updater";
import { useTransfers } from "../store/transfers";
import { Dialog } from "./ui/Dialog";

/**
 * Restart into a downloaded update. With transfers running it asks first: they stop for the
 * restart and pick up where they left off when FDM reopens (in-flight work is re-queued at launch).
 */
export function useRestartForUpdate(): { restart: () => void; dialog: ReactNode } {
  const version = useUpdater((s) => s.version);
  const install = useUpdater((s) => s.install);
  const running = useTransfers((s) => s.jobs.filter((j) => !j.finished && !j.cancelled).length + s.queue.filter((q) => !q.paused).length);
  const [confirm, setConfirm] = useState(false);
  const restart = () => (running > 0 ? setConfirm(true) : void install());
  const one = running === 1;
  const dialog = confirm ? (
    <Dialog
      onClose={() => setConfirm(false)}
      icon={<RefreshCw size={17} />}
      title="Restart to update?"
      subtitle={`FDM ${version}`}
      footer={
        <>
          <button className="btn" onClick={() => setConfirm(false)}>Later</button>
          <button
            className="btn primary"
            onClick={() => {
              setConfirm(false);
              void install();
            }}
          >
            Restart now
          </button>
        </>
      }
    >
      {running} transfer{one ? " is" : "s are"} running. {one ? "It stops" : "They stop"} for the restart and {one ? "picks" : "pick"} up again where{" "}
      {one ? "it" : "they"} left off when FDM reopens.
    </Dialog>
  ) : null;
  return { restart, dialog };
}
