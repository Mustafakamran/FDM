import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * Title-bar behaviour for any bar (`onMouseDown={dragWindow}`): press anywhere that isn't a
 * control - the bar, its text, icons, gaps - to move the window; double-click to maximize.
 * (Tauri's `data-tauri-drag-region` only works on the exact element pressed, so text and
 * icons inside a bar didn't drag.)
 */
export function dragWindow(e: React.MouseEvent): void {
  if (e.button !== 0) return;
  const t = e.target instanceof Element ? e.target : null;
  if (t?.closest("button,a,input,textarea,select,[role=button],[role=tab],[role=menu],[contenteditable=true],[data-no-drag]")) return;
  e.preventDefault();
  const w = getCurrentWindow();
  if (e.detail === 2) void w.toggleMaximize().catch(() => {});
  else void w.startDragging().catch(() => {});
}
