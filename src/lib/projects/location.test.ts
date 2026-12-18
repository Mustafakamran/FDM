import { describe, it, expect } from "vitest";
import { friendlyPath, locationLabel, locationNote, projectDirIn } from "./location";

describe("save locations", () => {
  it("shows a folder from the user's home, as > steps", () => {
    expect(friendlyPath("/Users/zz/Desktop")).toBe("Desktop");
    expect(friendlyPath("/Users/zz/Desktop/Luke Bernardi/Elsie & Milo 13 Film/")).toBe("Desktop > Luke Bernardi > Elsie & Milo 13 Film");
    expect(friendlyPath("C:\\Users\\Ali\\Desktop\\Footage")).toBe("Desktop > Footage");
    expect(friendlyPath("/Volumes/Work SSD/Projects")).toBe("Volumes > Work SSD > Projects");
    expect(friendlyPath("D:\\Footage")).toBe("D: > Footage");
  });

  it("labels a location by PC and folder", () => {
    expect(locationLabel({ id: "1", pc: "PC1", path: "/Users/zz/Desktop" })).toBe("PC1 > Desktop");
  });

  it("puts a project under client and couple inside the chosen folder", () => {
    expect(projectDirIn("/Users/zz/Desktop/", "Luke Bernardi", "Elsie & Milo 13 Film")).toBe("/Users/zz/Desktop/Luke Bernardi/Elsie & Milo 13 Film");
  });

  it("writes the Notion note as PC > path", () => {
    expect(locationNote("PC1", "/Users/zz/Desktop/Luke Bernardi/Elsie & Milo 13 Film")).toBe(
      "Downloading to PC1 > Desktop > Luke Bernardi > Elsie & Milo 13 Film",
    );
  });
});
