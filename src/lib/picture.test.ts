import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

import { pickPicture } from "./picture";
import { useFilePicker } from "../store/file-picker";

beforeEach(() => {
  invokeMock.mockReset();
  vi.stubGlobal("Image", class {
    onload?: () => void;
    naturalWidth = 800;
    naturalHeight = 600;
    set src(_: string) { setTimeout(() => this.onload?.()); }
  });
  HTMLCanvasElement.prototype.getContext = (() => ({ drawImage() {} })) as never;
  HTMLCanvasElement.prototype.toDataURL = () => "data:image/png;base64,QUJD";
});
afterEach(() => vi.unstubAllGlobals());

it("chooses a picture in FDM's own file browser", async () => {
  invokeMock.mockResolvedValue("data:image/jpeg;base64,AAAA");
  const got = pickPicture();
  expect(useFilePicker.getState().current).toMatchObject({ mode: "open", title: "Attach a picture" });
  useFilePicker.getState().finish(["C:\\Shots\\frame 12.jpg"]);
  expect(await got).toEqual({ name: "frame 12.png", url: "data:image/png;base64,QUJD" });
  expect(invokeMock).toHaveBeenCalledWith("local_image_preview", { path: "C:\\Shots\\frame 12.jpg" });
});

it("gives nothing when it's closed, and says when a picture can't be read", async () => {
  const a = pickPicture();
  useFilePicker.getState().finish(null);
  expect(await a).toBeNull();
  invokeMock.mockResolvedValue(null);
  const b = pickPicture();
  useFilePicker.getState().finish(["/x/huge.png"]);
  await expect(b).rejects.toThrow(/can't read/);
});
