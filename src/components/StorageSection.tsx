import { useCallback, useEffect, useState } from "react";
import { cacheSizes, clearAllCaches, clearCache, type CacheId, type CacheSizes } from "../lib/storage";
import { formatBytes } from "../lib/format";
import { FeedbackButton } from "./ui/FeedbackButton";
import { CatalogSection } from "./CatalogProgress";

const ROWS: Array<{ id: CacheId; title: string; hint: string }> = [
  { id: "video", title: "Video previews", hint: "Converted pieces of the videos you played. Emptied each time FDM closes, and never above 2 GB." },
  { id: "indexes", title: "Account file lists", hint: "Used for search and folder sizes. Cleared lists are read again from Google Drive and Dropbox, which can take a few minutes." },
  { id: "folders", title: "Recent folders", hint: "The last 30 folders you opened, so they show at once." },
  { id: "notion", title: "Notion projects", hint: "Cards and the links from their comments. Clearing reads everything from Notion again." },
];

/** Settings > Storage: each cache, what it takes, and a way to clear it. */
export function StorageSection() {
  const [sizes, setSizes] = useState<CacheSizes | null>(null);
  const measure = useCallback(() => cacheSizes().then(setSizes), []);
  useEffect(() => void measure(), [measure]);

  const run = (clear: () => Promise<void>) => async () => {
    try {
      await clear();
    } finally {
      await measure();
    }
  };
  const total = sizes ? Object.values(sizes).reduce((a, b) => a + b, 0) : null;

  return (
    <>
    <CatalogSection />
    <section className="ui-card px-5 pb-1 pt-4">
      <div data-setting="Clear all" className="flex items-center justify-between gap-5">
        <div className="min-w-0">
          <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--ink)]">Cache</h2>
          <p className="tnum mt-0.5 text-[12.5px] text-[var(--mut)]">{total == null ? "Measuring…" : `${formatBytes(total)} in total`}</p>
        </div>
        <FeedbackButton onAction={run(clearAllCaches)}>Clear all</FeedbackButton>
      </div>
      <div className="mt-3">
        {ROWS.map((r) => (
          <div key={r.id} data-setting={r.title} className="flex items-center justify-between gap-5 border-t border-[var(--line)] py-3.5">
            <div className="flex min-w-0 flex-col gap-0.5">
              <div className="text-[13.5px] font-medium text-[var(--ink)]">{r.title}</div>
              <div className="text-[12.5px] leading-snug text-[var(--mut)]">{r.hint}</div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="tnum text-[12.5px] text-[var(--mut)]" data-testid={`size-${r.id}`}>{sizes ? formatBytes(sizes[r.id]) : ""}</span>
              <FeedbackButton variant="secondary" aria-label={`Clear ${r.title}`} disabled={!sizes || sizes[r.id] === 0} onAction={run(() => clearCache(r.id))}>
                Clear
              </FeedbackButton>
            </div>
          </div>
        ))}
        <p className="border-t border-[var(--line)] py-3.5 text-[12.5px] leading-snug text-[var(--mut)]">
          Clearing never touches your reviews, settings, accounts, download history or any of your files.
        </p>
      </div>
    </section>
    </>
  );
}
