import { describe, expect, it, vi } from "vitest";

const share = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock("./tauri/commands", () => ({ shareInfo: share.info }));
import { fallbackFileLink, reviewFileLink } from "./review-link";

const target = (path: string, fileId = "") => ({ path, name: path.split("/").pop()!, fileId, size: 1, ext: "mp4" });

describe("reviewFileLink", () => {
  it("has no link for a file on this computer", async () => {
    expect(await reviewFileLink("local", target("/Volumes/X/a.mp4"))).toBeNull();
    expect(share.info).not.toHaveBeenCalled();
  });

  it("uses the link the file already has, and never makes a new one", async () => {
    share.info.mockResolvedValueOnce({ link: { url: "https://www.dropbox.com/scl/fi/abc/a.mp4?rlkey=k" } });
    expect(await reviewFileLink("dropbox_marlin", target("Clients/Vada/a.mp4"))).toBe("https://www.dropbox.com/scl/fi/abc/a.mp4?rlkey=k");
  });

  it("falls back to the file's own address in the cloud when it has no link, or the lookup fails", async () => {
    share.info.mockResolvedValueOnce({ link: { url: "" } });
    expect(await reviewFileLink("dropbox_marlin", target("Clients/Vada & Corin/a b.mp4"))).toBe(
      "https://www.dropbox.com/home/Clients/Vada%20%26%20Corin?preview=a%20b.mp4",
    );
    share.info.mockRejectedValueOnce(new Error("offline"));
    expect(await reviewFileLink("drive_mustafa", target("x/a.mp4", "1AbC"))).toBe("https://drive.google.com/file/d/1AbC/view");
  });
});

describe("fallbackFileLink", () => {
  it("knows nothing for an account it can't place", () => {
    expect(fallbackFileLink("drive_x", target("a.mp4"))).toBeNull();
    expect(fallbackFileLink("weird", target("a.mp4", "1"))).toBeNull();
  });
});
