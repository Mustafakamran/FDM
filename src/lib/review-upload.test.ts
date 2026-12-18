import { describe, expect, it } from "vitest";
import { uploadReviewTarget } from "./review-upload";

describe("uploadReviewTarget", () => {
  it("is the uploaded render in its Dropbox folder, ready to review", () => {
    expect(uploadReviewTarget("dropbox_marlin", "Backup & Deliveries/Lumen/render", "VADA & CORIN HLF FINAL.mp4", 1.5e9)).toEqual({
      path: "Backup & Deliveries/Lumen/render/VADA & CORIN HLF FINAL.mp4",
      name: "VADA & CORIN HLF FINAL.mp4",
      fileId: "",
      size: 1.5e9,
      ext: "mp4",
    });
    expect(uploadReviewTarget("dropbox_marlin", "/", "a.mov", 1)?.path).toBe("a.mov");
  });
  it("is nothing for files that aren't video, or clouds that need a file id to play", () => {
    expect(uploadReviewTarget("dropbox_marlin", "x", "brief.pdf", 1)).toBeNull();
    expect(uploadReviewTarget("drive_mustafa", "x", "a.mp4", 1)).toBeNull();
  });
});
