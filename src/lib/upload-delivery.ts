import type { JobStatus } from "./tauri/commands";

/**
 * How far along a batch of uploads is (the empty folder's delivery animation waits on it).
 * `jobIds` null = the uploads haven't started yet. A job that's no longer listed was dismissed
 * after finishing, so it counts as finished.
 */
export function deliveryProgress(jobIds: number[] | null, uploads: JobStatus[]) {
  if (!jobIds) return { total: 0, finished: 0, done: false, failed: false };
  let finished = 0;
  let failed = false;
  for (const id of jobIds) {
    const u = uploads.find((x) => x.jobId === id);
    if (!u || u.finished) finished++;
    if (u && u.finished && !u.success) failed = true;
  }
  const done = jobIds.length > 0 && finished === jobIds.length;
  return { total: jobIds.length, finished, done, failed: done && failed };
}
