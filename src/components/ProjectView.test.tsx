import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { ProjectView, editPoints, layoutRows } from "./ProjectView";
import type { Project } from "../lib/timeline/project";

const project: Project = {
  app: "DaVinci Resolve",
  media: [],
  timelines: [
    {
      name: "Main",
      fps: 24,
      duration: 2400,
      tcStart: 86400,
      tracks: [{ kind: "video", name: "V1", clips: [{ name: "A001.mov", start: 0, duration: 2400 }] }],
    },
  ],
};

describe("layoutRows", () => {
  const tracks = [
    { kind: "video" as const, name: "V1", clips: [] },
    { kind: "video" as const, name: "V2", clips: [] },
    { kind: "audio" as const, name: "A1", clips: [] },
  ];
  it("puts the highest video track on top and audio below", () => {
    expect(layoutRows(tracks, 0).map((r) => r.track.name)).toEqual(["V2", "V1", "A1"]);
  });
  it("grows rows to fill the space, up to a limit", () => {
    const small = layoutRows(tracks, 0);
    const tall = layoutRows(tracks, 240);
    const huge = layoutRows(tracks, 5000);
    expect(tall[0].h).toBeGreaterThan(small[0].h);
    expect(huge[0].h).toBe(84);
    expect(huge[2].h).toBe(76);
  });
  it("centres the line between video and audio when there's room", () => {
    const r = layoutRows(tracks, 1000);
    // A1's top sits at the middle of the 1000px area (which starts 36px down, under the ruler).
    expect(Math.abs(r[2].y - (36 + 500))).toBeLessThan(4);
  });
  it("gives each track its own colour", () => {
    const r = layoutRows(tracks, 0);
    expect(r[0].color).not.toBe(r[1].color);
  });
});

describe("editPoints", () => {
  it("lists every cut once, in order", () => {
    expect(
      editPoints([
        { kind: "video", name: "V1", clips: [{ name: "a", start: 10, duration: 5 }, { name: "b", start: 15, duration: 5 }] },
        { kind: "audio", name: "A1", clips: [{ name: "c", start: 12, duration: 3 }] },
      ]),
    ).toEqual([0, 10, 12, 15, 20]);
  });
});

describe("ProjectView", () => {
  it("arrow keys over the timeline move the playhead, not to the next file", () => {
    const { container } = render(<ProjectView project={project} />);
    const seen: string[] = [];
    const onDoc = (e: KeyboardEvent) => seen.push(e.key);
    document.addEventListener("keydown", onDoc);
    fireEvent.pointerEnter(container.querySelector(".proj-timeline")!);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    fireEvent.pointerLeave(container.querySelector(".proj-timeline")!);
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    document.removeEventListener("keydown", onDoc);
    expect(seen).toEqual(["ArrowLeft"]);
  });

  it("scrolling the timeline (as zooming does) doesn't crash", () => {
    const { container } = render(<ProjectView project={project} />);
    const scroller = container.querySelector(".proj-scroll") as HTMLElement;
    scroller.scrollLeft = 120;
    expect(() => fireEvent.scroll(scroller)).not.toThrow();
    expect(container.querySelector(".proj-view")).not.toBeNull();
  });
});
