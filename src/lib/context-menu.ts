import { copyChoices, type CopyChoice } from "./copy-text";

/**
 * Replace the web view's own right-click menu (Reload / Inspect Element) so FDM feels like a native
 * app: on text, `onCopy` opens FDM's copy menu; elsewhere nothing opens. Text fields keep theirs
 * (Paste, spelling). FDM's other menus are unaffected: they handle the event first and call
 * preventDefault themselves. In development, Option + right-click still opens Inspect Element.
 */
export function installContextMenuGuard({ dev, onCopy }: { dev: boolean; onCopy?: (x: number, y: number, choices: CopyChoice[]) => void }): () => void {
  const onMenu = (e: MouseEvent) => {
    if (e.defaultPrevented) return;
    if (dev && e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t?.closest?.('input, textarea, [contenteditable]:not([contenteditable="false"])')) return;
    e.preventDefault();
    const choices = copyChoices(t, window.getSelection?.()?.toString() ?? "");
    if (choices.length) onCopy?.(e.clientX, e.clientY, choices);
  };
  document.addEventListener("contextmenu", onMenu);
  return () => document.removeEventListener("contextmenu", onMenu);
}
