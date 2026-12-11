import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { ProjectView } from "./ProjectView";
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

describe("ProjectView", () => {
  it("scrolling the timeline (as zooming does) doesn't crash", () => {
    const { container } = render(<ProjectView project={project} />);
    const scroller = container.querySelector(".proj-scroll") as HTMLElement;
    scroller.scrollLeft = 120;
    expect(() => fireEvent.scroll(scroller)).not.toThrow();
    expect(container.querySelector(".proj-view")).not.toBeNull();
  });
});
