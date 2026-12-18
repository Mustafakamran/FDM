import { beforeEach, describe, expect, it } from "vitest";
import { starredList, useStarred } from "./starred";
import type { RcItem } from "../lib/rc/browse";

const zip: RcItem = { Name: "Wilda & Milo.zip", Path: "Clients/Wilda & Milo.zip", Size: 43_000_000, IsDir: false, ModTime: "2026-12-01T10:00:00Z", MimeType: "application/zip" };

beforeEach(() => {
  localStorage.clear();
  useStarred.setState({ byAccount: {}, items: {} });
});

describe("starred", () => {
  it("keeps the item's details with the star, so Starred works without an index", () => {
    useStarred.getState().toggle("dropbox_marlin", zip.Path, zip);
    expect(starredList("dropbox_marlin", ["Clients/Wilda & Milo.zip"], [])).toEqual([zip]);
    expect(JSON.parse(localStorage.getItem("starred_items_v1")!).dropbox_marlin[zip.Path].Size).toBe(43_000_000);
  });

  it("prefers fresher details from the index when it has them", () => {
    useStarred.getState().toggle("dropbox_marlin", zip.Path, zip);
    const fresh = { ...zip, Size: 50_000_000 };
    expect(starredList("dropbox_marlin", [zip.Path], [fresh])).toEqual([fresh]);
  });

  it("still lists a star saved before details were kept, guessed from its path", () => {
    useStarred.setState({ byAccount: { a: ["Footage/C0001.MP4", "Footage/Selects"] }, items: {} });
    const out = starredList("a", ["Footage/C0001.MP4", "Footage/Selects"], []);
    expect(out.map((i) => [i.Name, i.IsDir])).toEqual([
      ["C0001.MP4", false],
      ["Selects", true],
    ]);
  });

  it("unstarring forgets the details", () => {
    const s = useStarred.getState();
    s.toggle("a", zip.Path, zip);
    s.toggle("a", zip.Path, zip);
    expect(useStarred.getState().items.a?.[zip.Path]).toBeUndefined();
    expect(starredList("a", useStarred.getState().byAccount.a ?? [], [])).toEqual([]);
  });
});
