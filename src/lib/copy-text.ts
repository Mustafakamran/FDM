export interface CopyChoice {
  label: string;
  text: string;
}

const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/**
 * What a right-click on `el` can copy: the selected text, the name of the thing it's on (the
 * closest `data-copy="…"` - put it on a row and it works anywhere on that row), and the line of
 * text under the pointer. Button labels aren't text anyone wants to copy.
 */
export function copyChoices(el: Element | null, selected: string): CopyChoice[] {
  const out: CopyChoice[] = [];
  const add = (label: string, text: string) => {
    if (/[\p{L}\p{N}]/u.test(text) && !out.some((c) => c.text === text)) out.push({ label, text });
  };
  add("Copy selected text", selected.trim());
  const name = tidy(el?.closest("[data-copy]")?.getAttribute("data-copy"));
  add("Copy name", name);
  if (el && !el.closest("button, a, [role=menuitem]")) {
    const own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("");
    add(`Copy “${tidy(own)}”`, tidy(own));
  }
  return out;
}
