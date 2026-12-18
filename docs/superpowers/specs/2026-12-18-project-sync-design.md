# Projects: one live picture of Notion, drives, transfers and reviews

Status: approved 2026-12-18. Decisions: approach B (one stage model); no new automatic Notion
status changes; finished (delivered/success) projects stay visible for 30 days.

## Why

Today FDM is "partially connected". Each project row is decided mostly by FDM's own download record
(the ledger) and the Notion status, while the drives, reviews and uploads FDM knows about are shown
but not used. Result: approved/delivered projects that are already on a drive still offer Download,
finished projects vanish from review pickers, uploads and reviews don't show on the project, and
Notion changes only appear after a manual sync.

Goal: every project shows one honest state that agrees with Notion, the drives, Transfers and
Reviews, and FDM offers exactly the next thing someone at the studio needs to do, or nothing.

## What's wrong now (from the code)

1. The ledger outranks Notion: an old or failed download keeps an approved card showing Download.
2. Being on the drive never changes the button; it's only displayed.
3. A skipped link means a project can never count as "on the drive", so it keeps asking to copy.
4. Links posted after approval show a "Download" in the detail panel no matter the status.
5. Reviews (revisions sent, approved) aren't shown on the Projects page; uploads aren't linked.
6. Delivered/success cards are left out of the normal sync, so they can't be found for reviews.
7. No automatic refresh of the project list: Notion edits show only on Sync or page open.
8. FDM's own Notion writes only live in memory until the next sync.

## The model: one lifecycle, four sources

Every project gets one **stage**, worked out from four facts in this order of authority:

| Source | What it's trusted for |
|---|---|
| Notion status | Where the project is in the studio's lifecycle (the people's decision) |
| Drives (scans) | Whether the footage is physically on the right drive |
| Transfers (ledger) | What FDM is doing right now, or failed to do |
| Reviews | What was last sent: revisions, approval, and when |

Stages, in order (the user-facing names):

1. **To download**: Notion says Not Downloaded, and it isn't on its drive.
2. **In FDM**: FDM is downloading or copying it now (live progress), or a transfer failed (Retry).
3. **On drive**: footage confirmed on the drive. Notion is moved to Downloaded/Copied if it isn't.
4. **With the editor**: In Progress, Editing, on Hold.
5. **Needs review**: done / First done, or a render was uploaded. Offers **Review** (opens the
   render if FDM knows it).
6. **In revision**: In Revision; shows when revisions were sent and by whom.
7. **Approved**: approved; shows "On drive" and the approval note. No Download.
8. **Delivered / Success**: done for good; shown in a "Finished" section (last 30 days), searchable.
   On drive → may be suggested for clean-up (only `success`, as today). Kept 30 days.

The rules that fix the reported bugs:
- **Notion first, then facts.** A Notion stage of With the editor or later is never turned back
  into "To download" by FDM. A stale or failed ledger entry only shows as a small "Last download
  failed" note with Retry, not as the main button.
- **On the drive wins over Download.** If the scan finds the couple on the card's drive, the row
  says "On Atlas 2TB" and there's no Download, whatever the status.
- **Skipped links don't block "on drive"** (fix the covered/skipped mismatch).
- **Late links** posted after approval show as "New link from <AM>" with Download as a secondary
  action, not the row's main button.
- **Sibling cards** (film, teaser, reels of the same couple) share drive presence.

## Keeping it live (and inside Notion's limits)

- **Quick sync every 2 minutes** while FDM is open and in front, plus on window focus; it asks
  Notion only for cards edited since the last sync (a few requests). Full sync stays daily/manual.
- **Delivered and success cards** come back in the quick sync (they already do when edited) and
  are kept in the cache for 30 days so reviews and the Finished section can find them.
- FDM's own writes (status changes, review sends) update the cache immediately, so the page never
  flips back after a sync.
- Rate limits: keep today's retry/backoff; the 2-minute timer skips a beat if Notion said slow down.

## What each part shows

**Projects list.** Sections by stage (above). Each row: name, client · AM, links (brand chips),
where the footage is (drive with a tick, or the transfer's progress), the last review event
("Revisions sent 2 h ago by Mustafa", "Approved"), and at most one button.

**Project detail.** A timeline built from all four sources: card created → links posted → downloaded
(transfer) → copied to Atlas 2TB (scan) → with Hamza → render uploaded to Dropbox → revisions
sent (PDF) → approved → delivered. Each entry says where the fact came from.

**Transfers.** A download/upload started for a project carries the project's name; uploads to a
project's folder link the render to the project (so it appears under Needs review).

**Reviews.** The review panel shows the card's live stage; Local reviews and Projects link to each
other; sending a review updates the project row at once.

## Writes FDM makes to Notion

Unchanged and guarded as today: Not Downloaded → Downloaded → Copied; review sends set what the
user picks in the dialog. **Decided: no new automatic status changes.** FDM shows what it knows
(on the drive, render uploaded) but only people move the card further.

## Approaches considered

- **A. Patch the button rules** (stop Download when approved/on drive). Fastest, fixes the
  reported bug, but leaves four sources unaligned; more bugs of the same kind later.
- **B. One stage model computed from all four sources (recommended).** A single pure function
  decides each project's stage and action, with tests per rule; the UI only renders it. Moderate
  work, removes the class of bug.
- **C. Make Notion the only truth and push every FDM fact into Notion fields.** Most "synced",
  but needs new Notion properties, many more writes (rate limits), and edits to your database.

## Plan of work (after approval)

1. Stage model (pure, tested) replacing stepOf/nextAction; fix skipped-link and late-link bugs.
2. Drives and sibling cards feed the stage; on-drive suppresses Download.
3. Reviews and uploads linked to projects; last review event on rows; Needs review stage.
4. Live quick sync every 2 min + focus; cache keeps finished cards 30 days; writes update cache.
5. Finished section and the detail timeline.

Each step ships as its own instant update where possible (1, 3, 5 are interface-only; 2 and 4 may
need the backend).
