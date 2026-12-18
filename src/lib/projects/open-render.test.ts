import { describe, it, expect } from "vitest";
import { kindOfFiles, maybeRenders } from "./open-render";
import { linkKey } from "./links";

const f = (...names: string[]) => names.map((name) => ({ name }));

describe("what a link holds", () => {
  it("is told by its files: a video wins, then project files, then songs", () => {
    expect(kindOfFiles(f("Film.mp4", "song.mp3"))).toBe("video");
    expect(kindOfFiles(f("song.mp3", "film.drp"))).toBe("project");
    expect(kindOfFiles(f("a.mp3", "b.wav"))).toBe("music");
    expect(kindOfFiles(f("notes.pdf", "a.mp3"))).toBe("other");
    expect(kindOfFiles([])).toBe("empty");
  });

  it("links known to hold no video aren't renders; ones not looked into yet may be", () => {
    const l = (url: string) => ({ url, by: "", at: 0, note: "" });
    const [a, b, c] = [l("https://www.dropbox.com/scl/fo/a/x?rlkey=1&st=2"), l("https://www.dropbox.com/scl/fo/b/x?rlkey=1"), l("https://www.dropbox.com/scl/fo/c/x?rlkey=1")];
    expect(maybeRenders([a, b, c], { [linkKey(a.url)]: "project", [linkKey(b.url)]: "video" })).toEqual([b, c]);
  });
});
