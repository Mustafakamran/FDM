import { describe, it, expect, beforeEach } from "vitest";
import { useVisited } from "./visited";

beforeEach(() => {
  localStorage.clear();
  useVisited.setState({ byAccount: {}, fresh: {} });
});

describe("new folders you made", () => {
  it("are fresh until you open them", () => {
    const s = useVisited.getState();
    s.markFresh("drive_a", "Clients/New shoot");
    expect(useVisited.getState().fresh["drive_a"]).toEqual(["Clients/New shoot"]);
    s.markVisited("drive_a", "Clients/New shoot");
    expect(useVisited.getState().fresh["drive_a"]).toEqual([]);
  });
  it("a name reused for a new folder is fresh again, even if the old one was opened", () => {
    const s = useVisited.getState();
    s.markVisited("drive_a", "Jotting Down");
    s.markFresh("drive_a", "Jotting Down");
    expect(useVisited.getState().byAccount["drive_a"]).not.toContain("Jotting Down");
    expect(useVisited.getState().fresh["drive_a"]).toContain("Jotting Down");
  });
});
