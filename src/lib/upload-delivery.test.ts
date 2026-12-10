import { describe, it, expect } from "vitest";
import { deliveryProgress } from "./upload-delivery";
import type { JobStatus } from "./tauri/commands";

function up(jobId: number, over: Partial<JobStatus> = {}): JobStatus {
  return {
    jobId, accountId: "drive_x", name: "a", dest: "F", totalBytes: 10, bytes: 0,
    speed: 0, eta: null, finished: false, success: false, cancelled: false, error: "", kind: "upload", ...over,
  };
}

describe("deliveryProgress", () => {
  it("is pending until the jobs are known", () => {
    expect(deliveryProgress(null, [])).toEqual({ total: 0, finished: 0, done: false, failed: false });
  });
  it("counts finished jobs and is done when all succeed", () => {
    const ups = [up(1, { finished: true, success: true }), up(2)];
    expect(deliveryProgress([1, 2], ups)).toEqual({ total: 2, finished: 1, done: false, failed: false });
    ups[1] = up(2, { finished: true, success: true });
    expect(deliveryProgress([1, 2], ups)).toEqual({ total: 2, finished: 2, done: true, failed: false });
  });
  it("is failed once everything finished and any job didn't succeed", () => {
    const ups = [up(1, { finished: true, success: true }), up(2, { finished: true, success: false })];
    expect(deliveryProgress([1, 2], ups)).toMatchObject({ done: true, failed: true });
  });
  it("treats a job that left the list (dismissed) as finished", () => {
    expect(deliveryProgress([1], [])).toMatchObject({ total: 1, finished: 1, done: true, failed: false });
  });
});
