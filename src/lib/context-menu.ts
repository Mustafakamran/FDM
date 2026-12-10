/**
 * Hide the web view's own right-click menu (Reload / Inspect Element) so FDM feels like a native app.
 * Text fields and selected text keep it (Copy, Paste, Look Up). FDM's own menus are unaffected: they
 * handle the event first and call preventDefault themselves. In development, Option + right-click
 * still opens it for Inspect Element.
 */
export function installContextMenuGuard({ dev }: { dev: boolean }): () => void {
  const onMenu = (e: MouseEvent) => {
    if (e.defaultPrevented) return;
    if (dev && e.altKey) return;
    const t = e.target as HTMLElement | null;
    const editable = !!t?.closest?.('input, textarea, [contenteditable]:not([contenteditable="false"])');
    const selected = (window.getSelection?.()?.toString() ?? "").length > 0;
    if (editable || selected) return;
    e.preventDefault();
  };
  document.addEventListener("contextmenu", onMenu);
  return () => document.removeEventListener("contextmenu", onMenu);
}
