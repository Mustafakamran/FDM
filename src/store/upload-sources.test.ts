import { beforeEach, describe, expect, it } from "vitest";
import { rememberUploadSources, uploadSource } from "./upload-sources";

beforeEach(() => localStorage.clear());

describe("upload sources", () => {
  it("remembers which file on this computer each upload came from", () => {
    rememberUploadSources("dropbox_tommy", "/Clients/Shannon", [{ name: "Shannon and Drew.zip" }, { name: "Cover.png" }], [
      "/Users/zz/Desktop/Shannon and Drew.zip",
      "C:\\Renders\\Cover.png",
    ]);
    expect(uploadSource("dropbox_tommy", "/Clients/Shannon", "Shannon and Drew.zip")).toBe("/Users/zz/Desktop/Shannon and Drew.zip");
    expect(uploadSource("dropbox_tommy", "/Clients/Shannon", "Cover.png")).toBe("C:\\Renders\\Cover.png");
    expect(uploadSource("dropbox_tommy", "/Other", "Cover.png")).toBeUndefined();
  });
});
