import { useEffect } from "react";
import { useToasts } from "../store/toast";
import { isLocalReviewable, openLocalFile } from "./local-review";

/** While mounted, dropping a viewable file from Finder / Explorer onto the window opens it for review. */
export function useLocalDrop() {
  useEffect(() => {
    let off: (() => void) | undefined;
    let alive = true;
    void (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        const un = await getCurrentWebview().onDragDropEvent((ev) => {
          if (ev.payload.type !== "drop") return;
          const file = ev.payload.paths.find(isLocalReviewable);
          if (!file) {
            if (ev.payload.paths.length) useToasts.getState().push("FDM can't show that kind of file", "info");
            return;
          }
          void openLocalFile(file).catch((err) => useToasts.getState().push(`Couldn't open it: ${err instanceof Error ? err.message : String(err)}`, "error"));
        });
        if (alive) off = un;
        else un();
      } catch {
        /* not in the app (preview / tests) */
      }
    })();
    return () => {
      alive = false;
      off?.();
    };
  }, []);
}
