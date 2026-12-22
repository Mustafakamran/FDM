/**
 * Code the app loads only when it's first needed (charts, PDF export, Word and Excel previews, editing
 * projects). Installing an instant UI update deletes the running UI's files, so anything not loaded
 * by then could never load until a reload. Load it all just before installing instead.
 *
 * Every `import("…")` of app code or a library belongs in this list (lazy-chunks.test.ts checks).
 */
export const LAZY_CHUNKS: Record<string, () => Promise<unknown>> = {
  "lib/echarts": () => import("./echarts"),
  "lib/review-pdf": () => import("./review-pdf"),
  "lib/timeline/project": () => import("./timeline/project"),
  mammoth: () => import("mammoth"),
  xlsx: () => import("xlsx"),
};

/** Load everything; one that fails doesn't hold up the update. */
export async function loadLazyChunks(): Promise<void> {
  await Promise.allSettled(Object.values(LAZY_CHUNKS).map((load) => load()));
}
