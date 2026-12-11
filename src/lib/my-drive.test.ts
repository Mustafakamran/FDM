import { describe, it, expect } from "vitest";
import { isSharedLink, myDriveOf, baseOfMyDrive } from "./lane";
import { canWriteHere } from "./drive-root";
import { buildFs } from "./rc/browse";

const drive = { id: "drive_work", provider: "drive" as const, label: "work" };
const my = { id: "mydrive_work", provider: "drive" as const, label: "work" };

describe("My Drive", () => {
  it("is the account's own files, listed plainly (not Shared with me)", () => {
    expect(myDriveOf("drive_work")).toBe("mydrive_work");
    expect(baseOfMyDrive("mydrive_work")).toBe("drive_work");
    expect(buildFs(my)).toBe("mydrive_work,skip_shortcuts=true:");
    expect(buildFs(drive)).toBe("drive_work,shared_with_me=true:");
  });
  it("takes uploads and new folders at its top level; Shared with me's top level doesn't", () => {
    expect(canWriteHere(my, "")).toBe(true);
    expect(canWriteHere(drive, "")).toBe(false);
  });
  it("is kept out of the account list and storage totals (no double count)", () => {
    expect(isSharedLink("mydrive_work")).toBe(true);
    expect(isSharedLink("drive_work")).toBe(false);
  });
});
