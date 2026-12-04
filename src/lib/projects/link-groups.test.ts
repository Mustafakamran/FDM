import { describe, it, expect } from "vitest";
import { groupLinks } from "./link-groups";

describe("groupLinks", () => {
  it("splits a project's links into Raw Data, Brief and Comments, in that order, skipping empty groups", () => {
    const p = { rawLinks: ["https://db/raw"], briefLinks: ["https://yt/1", "https://yt/2"] };
    const groups = groupLinks(p, ["https://yt/1", "https://db/raw", "https://yt/2", "https://yt/c"], { "https://yt/c": "Rameez Siddiqui" });
    expect(groups).toEqual([
      { title: "Raw Data", links: [{ url: "https://db/raw" }] },
      { title: "Brief", links: [{ url: "https://yt/1" }, { url: "https://yt/2" }] },
      { title: "Comments", links: [{ url: "https://yt/c", by: "Rameez Siddiqui" }] },
    ]);
    expect(groupLinks({ rawLinks: [], briefLinks: [] }, [], {})).toEqual([]);
  });
});
