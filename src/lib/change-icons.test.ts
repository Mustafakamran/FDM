import { describe, it, expect } from "vitest";
import { AppWindow, AtSign, AudioLines, Bookmark, Check, Columns3, KanbanSquare, Scale } from "lucide-react";
import { iconsFor } from "./change-icons";
import { noteItems } from "./changelog";

const NOTES = `Projects: every project shows one clear stage, worked out from Notion, your drives and FDM together
Projects: new Table and Board views next to the List; FDM remembers the one you use
Board: drag a card to another column to change its status in Notion, with Undo
Projects keep in step with Notion every two minutes, and finished projects stay for 30 days
A project's details show its timeline, last review and uploaded renders
A full Notion sync shows as a pill at the top with its steps, and as a ring on Projects in the sidebar
The Projects page is much faster with a long list
Settings, Storage: see what each cache takes and clear it; reviews, settings and files are never touched
Web links open in your browser again, and Notion links open in the Notion app when you have it
The selection box follows the rounded corners of a card
Update messages in plain words: what went wrong and what to do
One loading indicator while a video opens`;

describe("icons for what changed", () => {
  it("says what each change is about", () => {
    expect(iconsFor(["Reviews: the audio meter can float over the video"])).toEqual([AudioLines]);
    expect(iconsFor(["Confirm size in Notion: right-click a folder"])).toEqual([Scale]);
    expect(iconsFor(["Write comments on a Notion card from FDM and tag people with @"])).toEqual([AtSign]);
    expect(iconsFor(["FDM remembers the one you use"])).toEqual([Bookmark]);
    expect(iconsFor(["Something else entirely"])).toEqual([AppWindow]);
  });

  it("a whole release gets a different, fitting icon on every line, never a tick", () => {
    const icons = iconsFor(noteItems(NOTES));
    expect(icons).toHaveLength(12);
    expect(new Set(icons).size).toBe(12);
    expect(icons).not.toContain(Check);
    expect(icons).not.toContain(AppWindow);
    expect(iconsFor(["Board: drag a card to another column", "Projects table: new columns next to the Board"])).toEqual([KanbanSquare, Columns3]);
  });
});

it("a line that has a semicolon stays one line; a single line of them is a list", () => {
  expect(noteItems("- One; still one\n- Two")).toEqual(["One; still one", "Two"]);
  expect(noteItems("One;Two")).toEqual(["One", "Two"]);
});
