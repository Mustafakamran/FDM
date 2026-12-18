import { expect, it } from "vitest";
import { buildRows } from "./model";
import { presenceOf } from "../../lib/projects/flow";
import type { DriveProjectFolder, NotionProject } from "../../lib/tauri/projects";
import type { HistoryEntry } from "../../store/history";

const NAMES = ["Vada", "Corin", "Remy", "Jude", "Lyra", "Casper", "Orin", "Talia", "Wynne", "Bram", "Elsie", "Milo", "Ione", "Fenn", "Selka", "Ansel", "Juno", "Isla", "Saffi", "Torin"];
const couple = (i: number) => `${NAMES[i % 20]}${String.fromCharCode(97 + (i % 26))} & ${NAMES[(i * 7 + 3) % 20]}${String.fromCharCode(97 + ((i * 3) % 26))}`;
const card = (i: number, progress: string): NotionProject => ({
  id: `p${i}`, name: couple(i), client: `Client ${i % 60}`, rawLinks: ["https://www.dropbox.com/a"], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
  assigneeIds: [], progress, hardDrives: ["Atlas 2TB"], sizeGb: null, date: null, url: "",
});

// The real studio's size: 210 active and 170 finished cards, 100 uploads, a drive with 300 folders.
it("builds every row of a full board fast enough to redraw without a stutter", () => {
  const active = Array.from({ length: 210 }, (_, i) => card(i, "In Progress"));
  const finished = Array.from({ length: 170 }, (_, i) => card(1000 + i, "success"));
  const uploads: HistoryEntry[] = Array.from({ length: 100 }, (_, i) => ({ jobId: i, name: `${couple(i)} HLF.mp4`, accountId: "dropbox_x", dest: "Renders", size: 1, status: "success", at: i }));
  const folders: DriveProjectFolder[] = Array.from({ length: 300 }, (_, i) => ({ client: `Client ${i % 60}`, couple: couple(i), path: `/V/${i}` }) as DriveProjectFolder);
  const drives = [{ name: "Atlas 2TB", path: "/V", total: 1, free: 1 }];
  const clients = Array.from({ length: 128 }, (_, i) => `Client ${i}`);
  const ctx = { sources: (p: NotionProject) => p.rawLinks, presence: (p: NotionProject) => presenceOf(p, drives, { "/V": folders }, clients), drives, commentsKnown: () => true, byFile: {}, uploads };
  const t0 = performance.now();
  for (const p of [...active, ...finished]) ctx.presence(p);
  const presence = performance.now() - t0;
  // The best of three: one run can be slow because the computer is busy, three in a row mean the code is.
  let rows: ReturnType<typeof buildRows> = [];
  let all = Infinity;
  for (let i = 0; i < 3; i++) {
    const t1 = performance.now();
    rows = buildRows(active, {}, [], ctx, finished);
    all = Math.min(all, performance.now() - t1);
  }
  console.log(`presence ${presence.toFixed(0)} ms, rows ${all.toFixed(0)} ms`);
  expect(rows).toHaveLength(380);
  expect(all).toBeLessThan(400);
});
