import { beforeEach, describe, expect, it } from "vitest";
import { rememberUploadSources, uploadSource } from "./upload-sources";

beforeEach(() => localStorage.clear());

describe("upload sources", () => {
  it("remembers which file on this computer each upload came from", () => {
    rememberUploadSources("dropbox_marlin", "/Clients/Delphi", [{ name: "Delphi and Ezra.zip" }, { name: "Cover.png" }], [
      "/Users/zz/Desktop/Delphi and Ezra.zip",
      "C:\\Renders\\Cover.png",
    ]);
    expect(uploadSource("dropbox_marlin", "/Clients/Delphi", "Delphi and Ezra.zip")).toBe("/Users/zz/Desktop/Delphi and Ezra.zip");
    expect(uploadSource("dropbox_marlin", "/Clients/Delphi", "Cover.png")).toBe("C:\\Renders\\Cover.png");
    expect(uploadSource("dropbox_marlin", "/Other", "Cover.png")).toBeUndefined();
  });
});
