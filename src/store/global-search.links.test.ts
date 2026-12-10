import { describe, it, expect, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve([]) }));

import { withoutLinkEchoes } from "./global-search";

const hit = (AccountId: string) => ({ Name: "Jotting Down", Path: "Jotting Down", IsDir: true, AccountId }) as never;

describe("searching all drives", () => {
  it("skips Shared Link folders - they search your whole Drive login and just repeat its results", () => {
    const out = withoutLinkEchoes([hit("drive_me"), hit("drivelink_mustafa"), hit("drivelink_zain"), hit("dropboxlink_x"), hit("teamdrive_studio"), hit("dropbox_me")]);
    expect(out.map((h) => h.AccountId)).toEqual(["drive_me", "teamdrive_studio", "dropbox_me"]);
  });
});
