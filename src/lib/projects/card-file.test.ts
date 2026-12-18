import { beforeEach, expect, it, vi } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { inNotion, saveCardFile } from "./card-file";
import { useFilePicker } from "../../store/file-picker";
import { useTransfers } from "../../store/transfers";

const OLD = "https://prod-files-secure.s3.us-west-2.amazonaws.com/a/b/EV_-_Standard.cube?X-Amz-Date=old";
const NEW = OLD.replace("old", "new");
const enqueue = vi.fn();
beforeEach(() => {
  enqueue.mockReset();
  useTransfers.setState({ enqueue });
  invokeMock.mockReset();
  invokeMock.mockResolvedValue({ title: "", props: [], blocks: [], comments: [{ files: [{ name: "EV_-_Standard.cube", url: NEW, image: false }] }] });
});

it("asks where to save, then downloads from a fresh address under the chosen name", async () => {
  const done = saveCardFile("p1", { name: "EV_-_Standard.cube", url: OLD });
  expect(useFilePicker.getState().current).toMatchObject({ mode: "save", defaultName: "EV_-_Standard.cube" });
  useFilePicker.getState().finish({ dir: "/LUTs", name: "EV.cube" });
  expect(await done).toBe(true);
  expect(enqueue).toHaveBeenCalledWith("http", [expect.objectContaining({ id: NEW, name: "EV.cube" })], "/LUTs");
});

it("does nothing when the window is closed, and uses the old address when Notion can't be asked", async () => {
  const a = saveCardFile("p1", { name: "x.cube", url: OLD });
  useFilePicker.getState().finish(null);
  expect(await a).toBe(false);
  expect(enqueue).not.toHaveBeenCalled();
  invokeMock.mockRejectedValue("offline");
  const b = saveCardFile("p1", { name: "x.cube", url: OLD });
  useFilePicker.getState().finish({ dir: "/d", name: "x.cube" });
  await b;
  expect(enqueue.mock.calls[0][1][0].id).toBe(OLD);
});

it("knows a file kept in Notion from a link elsewhere", () => {
  expect([OLD, "https://file.notion.so/f/a.zip"].map(inNotion)).toEqual([true, true]);
  expect(["https://www.dropbox.com/s/a.zip", "http://file.notion.so/a", "https://my-bucket.s3.amazonaws.com/a.zip", undefined].map(inNotion)).toEqual([false, false, false, false]);
});
