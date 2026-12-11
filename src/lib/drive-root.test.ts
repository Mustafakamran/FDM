import { describe, it, expect } from "vitest";
import { canWriteHere } from "./drive-root";

const acct = (id: string, provider: "drive" | "dropbox") => ({ id, provider }) as never;

describe("canWriteHere", () => {
  it("blocks a Drive account's top level - it's the Shared with me view", () => {
    expect(canWriteHere(acct("drive_x", "drive"), "")).toBe(false);
  });
  it("blocks inside Shared with me too - uploads go to My Drive, Dropbox or a Shared Drive", () => {
    expect(canWriteHere(acct("drive_x", "drive"), "Client A")).toBe(false);
  });
  it("allows My Drive, top level included", () => {
    expect(canWriteHere(acct("mydrive_x", "drive"), "")).toBe(true);
  });
  it("allows the top of a Shared Drive or a linked Drive folder (rooted for real)", () => {
    expect(canWriteHere(acct("teamdrive_1", "drive"), "")).toBe(true);
    expect(canWriteHere(acct("drivelink_1", "drive"), "")).toBe(true);
  });
  it("allows Dropbox's top level", () => {
    expect(canWriteHere(acct("dropbox_x", "dropbox"), "")).toBe(true);
  });
});
