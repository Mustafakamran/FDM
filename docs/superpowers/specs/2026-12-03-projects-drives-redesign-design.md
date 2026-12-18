# Projects & Drives — redesign, Notion mirror, cached sync

**Date:** 2026-12-03 · **Branch:** `feature/projects-drives` (builds on the Projects & Drives feature, spec `2026-12-02-projects-and-drives-design.md`)
**Approved mockup:** `.superpowers/brainstorm/projects-drives-v1.html` (direction approved by the user; colours there are dark-only placeholders. The build uses FDM theme tokens.)

## Why

The first live run showed four problems:
- The Projects page lists about 210 "active" cards as identical tiles. It isn't clear what needs doing.
- Cards that Notion already marks **Downloaded** still offer **Download**, because FDM never downloaded them itself.
- Every refresh rescans the whole database, which is slow and hits Notion's rate limit.
- Links that account managers post in comments show as "Download link is missing". FDM only read comments for two statuses.

The user wants a page that is easy to follow. FDM should **mirror Notion's status**, show **whether each project's footage is actually on the drive** named on the card, and only offer actions where an action makes sense.

Real data, 2026-12-03, Edit database:
- **Not Downloaded:** 5, of which 3 are blank "Couple Name" templates.
- **Downloaded:** 10.
- **In Progress:** 9. In Revision 15, done 13, first done 6, Reviewed 1, approved 96, Unsatifactory 35, on Hold 13, "copying " 1.
- **Success:** 837. delivered 1401, Archived 188, Lost 35, Transfered 5.
- Account manager links in comments are page-level comments by the card's `Account Manager` person. The comment reader already handles these (example: Wynne & Bram, a `mab.to` link).

## Goals
1. **Notion status is the truth.** FDM shows each card's real Notion status. It offers Download only for **Not Downloaded**. Copy is offered only after FDM's own download, or for a late link.
2. **Drive presence.** For every listed project, check each drive in its Notion "Hard Drive" field:
   - **On <drive>** when the drive is connected and the project folder is found on it;
   - **Not found on <drive>** when the drive is connected but the folder isn't there;
   - **<drive> not connected** when the drive isn't plugged in;
   - **No drive on the Notion card** when the field is empty.
3. **Success projects are found on connected drives and surfaced as "free up space".** The Projects page shows a strip with the total and a button that opens the Drives page. Deleting happens only on the Drives page, through the existing safe-to-delete rules and confirm.
4. **Cached, incremental Notion sync.**
   - Keep the last project list on disk, and show it instantly on open.
   - A sync asks Notion only for cards edited since the last successful sync, and merges them in.
   - Statuses that leave the shown set are removed.
   - A full resync is available, and also runs automatically once a day.
5. **Comment links are read for every shown project.** They are cached per card and refetched when the card changed or after a TTL.
6. **New layout and the Drives page:**
   - Projects page: the flow strip, grouped one-row-per-project lists, and a detail side panel.
   - Drives page: it becomes its own sidebar destination with the capacity bar, multi-select delete, and Keep groups.

## Non-goals
- MyAirBridge (`mab.to`) or other new downloaders. Unknown hosts show **Open link**, which opens the link in the browser.
- Moving or copying footage for projects FDM didn't download (no "copy from somewhere else"). "Locate folder…" is out of scope for now, see "Left to the builder".
- Changing any Notion write rules. Writes are still only `progress` Not Downloaded→Downloaded and Downloaded→Copied, re-read guarded, behind the setting.

## Anti-goals (failure even if it "works")
- Any Download button on a card whose Notion status isn't Not Downloaded. The exception is a late link on a project FDM itself is handling.
- A page that is just a long grid of identical cards.
- Hard-coded colours that break light theme. The user runs light theme.
- Deleting from the Projects page, or any delete without the existing permanent-delete confirm and fresh Notion success re-read.
- A sync that re-downloads the whole database on every open.

## Approaches considered (sync)
- **A. Delta sync on `last_edited_time` (chosen).**
  - Persist the projects and the last sync time.
  - Query `filter: timestamp last_edited_time on_or_after <lastSync − 2 min>` across all statuses, using the same `filter_properties`.
  - Upsert the changed pages and drop ones now outside the shown set.
  - Comment links are refetched for changed pages, plus any page whose comment cache is older than 30 min.
  - This is cheap: usually 1 request plus a handful of comment reads.
- B. Full scoped reload every time, with only a display cache. It is simpler, but it still rescans about 210 pages and the comments each time. Rejected because it keeps the rate-limit problem.
- C. Notion webhooks. They need a public endpoint, which a desktop app doesn't have. Rejected.

Caveat: adding a comment does **not** change a page's `last_edited_time`. That is why comment links also have a TTL, and why the detail panel refetches comments when it's opened.

## Which statuses are shown, and where

The step strip groups projects into four steps, in this order:

| Step | Notion statuses | FDM ledger | Action |
|---|---|---|---|
| **To download** | Not Downloaded, with a link | no active work | One button: Add to Dropbox, Download, or Open link (unsupported host) |
| **In FDM** | any | downloading, copying, waiting for Dropbox, ready to copy, failed | Progress, Copy to <drive>, Choose drive, Retry, Remove local copy |
| **Check the drive** | Downloaded, Copied, "copying " | none | Drive presence only. No action, except "Not found" shows a hint. |
| **With the editor** | In Progress, In Revision, first done, done, Reviewed, approved, Unsatifactory, on Hold | none | Read-only. Notion status plus drive presence. |

Further rules:
- **Missing link.** A Not Downloaded card with no link, after comments have loaded, shows in To download as "No download link in Notion yet". Blank template cards (Name = "Couple Name" and empty) are hidden.
- **Ledger wins.** A project with active FDM work shows under In FDM whatever its Notion status is, because FDM is doing something with it.
- **Success, delivered, Archived, Lost and Transfered** are not listed. Success projects feed only the "free up space" strip and the Drives page.
- **Collapsing.** Sections with more than 5 rows show the first 5 plus "Show N more". The two quiet sections, "Check the drive" and "With the editor", start collapsed when they have more than 5 rows.
- **Step strip.** Each step shows a count, a name, and a one-line description. Clicking a step scrolls to its section and highlights it. A step with 0 is shown but dimmed.

## Drive presence (how)
- Drive presence is based on `drive_project_folders(drive.path)` for each connected drive. It returns `{client, couple, path}`.
- A project is **on** a drive when a folder matches with `matchStrength(name, couple) === "strong"` and the client segment equals `safeFolderName(client)`. The comparison is trim, case-insensitive and NFC, the same rule as `sameClientFolder`.
- A partial match shows **"Maybe on <drive>"** in a muted style, and is never treated as on.
- The scan is cached per drive: path → folders, refreshed when the drive list changes (from the 10 s poll), on Sync, and on Rescan. It reads folder names only and never computes sizes.

## Free-up-space strip (Projects page)
- Visible only when at least one **Success** project has a strong, same-client folder on a **connected** drive. The text reads "418 GB · 4 Success projects are still on Texas 2TB and Ohio 8TB."
- The size is computed lazily with `local_folder_size`, like DrivesPanel. While sizes load, it shows "Counting…".
- The button opens the Drives page, selecting the drive with the most freeable space.

## Projects page layout
- **Header.** Title, "Synced with Notion 2 min ago · N cards changed", the Auto-copy switch (label "Copy to drive automatically"), and the **Sync now** button. It has a menu with **Full resync**.
- **Step strip.** One bordered band with four equal segments. The active segment has a 2px accent underline, and chevron joins sit between segments. This band is the page's one distinctive element. Everything else stays quiet.
- **Free-up-space strip** goes under the step strip. It uses the `--ok` tint over the surface.
- **Sections.**
  - Each section has an h2 and a one-line muted explanation.
  - Rows sit in one bordered list per section, not separate cards.
  - Row columns: who (couple bold, then client · AM muted), sources (chips; "from comment" dashed), drive presence (dot + text per drive), and action (right-aligned, at most one button).
  - Quiet sections use a lighter row weight.
- **Detail side panel**, about 300 px on the right, sticky. It opens when a row is clicked. With no row selected, it shows a short "Select a project to see its steps and links" hint, or the panel is hidden when the window is narrow. It contains:
  - a step timeline: Download → Copy to <drive> → Notion updated;
  - every link, with its source (Raw Data, Brief, or comment · AM name);
  - where the files go (staging path → drive path);
  - Open in Notion;
  - drive copies with their status, and actions like "Don't copy to <drive>" and "Remove local copy".
- **Responsive.** Below about 1100 px the panel becomes an overlay sheet. Rows wrap the drive column under who.
- **Rules.**
  - Theme tokens only: `--surface`, `--soft`, `--line`, `--line2`, `--ink`, `--mut`, `--faint`, `--acc`, `--onacc`, `--ok`, `--warn`, `--err` and their weak variants, plus the `--r-win`, `--r-inner` and `--r-ctl` radii.
  - Existing components: `.btn`, `.btn.primary`, `.btn.danger`, `.btn.danger-solid`, `.seg`, `FeedbackButton`, the shared `Dialog`, and lucide icons.
  - Both light and dark must look right.
  - Keyboard: rows are focusable and Enter opens the panel. Visible focus rings. No new fonts.

## Drives page
- **New sidebar entry "Drives"** below Projects, with the `HardDrive` icon. It replaces the "Drives" tab inside Projects.
- **Left column (about 230 px).**
  - Connected drives as selectable tiles. Each tile shows the name, "free of total", a "can free X" line in `--ok`, and a mini stacked bar.
  - Under the label "Named in Notion, not connected", dashed dimmed tiles list each drive name with its project count.
- **Right side: capacity bar.**
  - A large stacked bar for the selected drive. Segments, in order: Active projects, Success safe to delete (`--ok`), Needs your check (`--warn`), Not in Notion (hatched neutral), Free.
  - A legend with sizes sits underneath.
  - Top right: "312 GB can be freed".
- **Right side: three groups.**
  - **Safe to delete:** checkbox rows, all selected by default, with Show in Finder. A footer selection bar reads "N selected · frees X" with a **Delete N folders…** button (`danger-solid`). That opens the existing permanent-delete confirm dialog listing each folder, project, client and size. Each folder goes through the existing fresh-Notion-recheck delete path.
  - **Needs your check:** "Yes, it's this project" uses the existing `confirmMatch`, so the confirmed folder moves to Safe.
  - **Keep:** active, other and unknown folders, with no delete control.
- The existing classification (`classifyDriveFolders`), load gating, size loading, and confirmations carry over. The only change is client matching, below.

### Drive contents, structured by client (user request, 2026-12-03)

Below the capacity bar, a second view, **"On this drive"**, lists the whole drive grouped by client. The view uses a `.seg` switch: **Free up space** (the three groups above) | **On this drive** (full structure). The **On this drive** view is structured like this:

```
Lumen Media Production    folder "Lumen media" · 6 projects · 1.2 TB
  Odalys & Kellan          delivered     /Volumes/Texas 2TB/Lumen media/14. Odalys and Kellan Documentary / Highlight
  Ottilie & Bartle       approved      /Volumes/Texas 2TB/Lumen media/alexendra & Bartle
  Other folders           Reference
Torin Larson              …
Misc                      Adobe Premiere Pro 2026, Start_Here_Mac.app, …
```

**Client recognition.**
- Known clients are the union of `client` across the cached active, Success and hidden lists, i.e. the Notion Clients relation names.
- A top-level folder maps to a client by **client tokens**, computed as follows:
  - lowercase and NFC, then strip punctuation;
  - drop the filler words `media, production, productions, films, film, studio, studios, photography, photo, video, videos, llc, inc, co, the, and`;
  - drop tokens shorter than 2 characters.
- The folder maps to a client when the folder's token set equals the client's token set, or when one set is a non-empty subset of the other and that match is unique among the known clients.
  - So "Lumen media", "Lumen Media" and "Lumen Media Production" all map to "Lumen Media Production".
  - Ambiguous or no match: the group is labelled with the folder name and an "Not a Notion client" note.
- **Safe-to-delete client check changes.** "Same client folder" now means this token match, replacing exact `safeFolderName` equality. Every other delete rule is unchanged.

**Couple folders inside a client.**
- Matched against that client's cards first, then all cards, with `matchStrength`.
- A strong match becomes a project row showing its Notion status.
- Partial: a project row with "Maybe <Couple>?" and the confirm-match action.
- **No match:**
  - Folders whose names are common working-folder words (`render, renders, reference, references, song, songs, music, srt, subtitles, export, exports, proxy, proxies, luts, assets, project files, backup`, or names that start with one of these) are listed under that client's **Other folders**.
  - Anything else is listed as **Not in Notion** under the client.
  - Neither kind is ever deletable.

**One couple, many cards (user request, 2026-12-03).** A couple often has several cards that share one raw-footage folder. Example: "Casper & Lyra" (success) and "Lyra & Casper 2 Social Media Reels" (delivered), both under client Harlow Pierce.

- **Couple key.**
  - Take the card name, NFC and lowercased, and drop bracketed text and anything after `|`.
  - Split it on the first connector, which is `&`, ` and ` or `+`.
  - The key is the sorted pair of the first significant word on each side. Digits, dates and filler words don't count as significant: `wedding, film, teaser, reel(s), highlight, documentary, social, media, raw, super, premiere, pro, final, video, footage, trailer`.
  - With no connector, use the sorted `normalizeName` tokens.
  - The same key works for folder names: "Lyra & Casper - June 26th 2026" → `lyra+casper`.
- **Couple group** = every card, across the active, Success and hidden lists, with the same client (by client tokens) and the same couple key.
- **A folder maps to a couple group, not to a single card.** It maps when the couple key is equal, or when there is a strong `matchStrength` to any card in the group.
- **Safe to delete** only when the folder is under the same client and **every card in its couple group is Success** (case-insensitive). If any card has another status, the folder goes under **Keep**, and the row names the card(s) holding it: "Lyra & Casper 2 Social Media Reels · delivered — still needs this footage".
- The fresh Notion re-read before delete checks **every card in the group**, not just one.
- The row shows the couple once, then lists each of its cards with its status.
- `classifyDriveFolders` is rewritten around couple groups. Its existing tests are updated, and new tests cover the Lyra & Casper case and the Selka case.

**Misc.** A top-level item goes to **Misc** when any of these is true:
- it ends in `.app`, `.dmg`, `.pkg`, `.zip` or `.iso`;
- it is a known tooling or system folder (`Start_Here*`, `Adobe*`, `DaVinci*`, `Applications`, `System Volume Information`, `$RECYCLE.BIN`, `.Trashes`, `.Spotlight-V100`, `.fseventsd`);
- it matches no client and contains no couple-like subfolders.

Misc folders are never deletable from FDM. Hidden dot-folders are not listed at all.

**Paths.**
- Every row shows its **full absolute path**. Use a muted, middle-truncated single line, with the full path in a tooltip.
- Every row has **Show in Finder** (Explorer on Windows), using the existing `open_in_file_manager`.

**Backend.**
- `drive_project_folders(drive_path)` stays two-level.
- A new `drive_tree(drive_path) -> Vec<TopEntry{ name, path, is_dir, children: Vec<{name, path, is_dir}> }>` returns the top level plus one level of children.
  - Directories only at the second level.
  - Dot-entries skipped. No sizes.
  - Symlinks are not followed.
- Sizes load lazily per row, like today.

**Free up space view.** The Free up space groups use the same client grouping. Under Safe to delete, rows are grouped by client heading, each with its full path.
- **Deep link:** `showDrives(drivePath?, focusFolder?)` selects that drive and scrolls to and highlights that folder.

## Data and cache
- **Project cache.**
  - Stored under `projects_cache_v1`, keyed per Notion DB: `{ dbId, syncedAt, projects: NotionProject[], comments: Record<pageId, {links: CommentLink[], fetchedAt, pageEditedAt}> }`.
  - Because the active list now includes Copied and "copying ", the shown set is every status except Success, delivered, Archived, Lost and Transfered. The Success list stays lazy and separate, as today.
  - Pick the storage location deliberately. localStorage is fine up to a few MB, and about 210 projects is small. A JSON file in app data is the builder's call if it's cleaner.
- **Rust.**
  - Add `last_edited_time` (and `created_time`) to `NotionProject`.
  - Add `notion_list_changed(database_id, since_iso) -> Vec<NotionProject>`. It applies no status filter, so status changes are seen, uses `filter_properties`, and paginates.
  - `notion_comment_links` must return author info per link, `{url, authorName}`, so the panel can show "comment · Shayan". Names resolve via the `created_by` id against the AM people on the card: the card already carries `accountManagerIds` and `accountManagerNames`.
- **Sync algorithm.**
  - **On open:** show the cache immediately, then run a delta sync.
  - **Delta:**
    - Fetch pages changed since `syncedAt − 120 s`.
    - For each page, replace it in the cache if its status is in the shown set, otherwise remove it.
    - Mark its comments stale.
    - Fetch comments with concurrency 2 for **all** shown projects whose comment entry is stale or older than 30 min. The user wants links on In Progress cards read too; the TTL keeps this cheap after the first run.
    - Then set `syncedAt`.
  - **Full resync:** clear the cache and list the shown set. It runs on the user's "Full resync" and automatically when the cache is older than 24 h or the DB id changed.
  - **Failure:** if a delta fails, keep the cache and show the error inline. `syncedAt` is not advanced.
- **Shown counts.** "N cards changed" is the number of upserts plus removals in the last sync.

## Behaviour changes to existing code
- **ProjectCard is replaced** by a row component plus the detail panel. Action logic moves to a pure `nextAction(project, entry, drives, presence)`, unit-tested. Its outcomes:
  - Not Downloaded with no FDM work: download, add-to-Dropbox, or open-link.
  - Any FDM work: the existing actions.
  - Otherwise: none.
- **The Download button on Notion-Downloaded cards is gone.**
- **Comment links are fetched for all shown projects**, not just two statuses.
- **The "All active" and "In FDM" filters are removed.** The step strip and sections replace them. Search stays, in the header.

## Constraints (unchanged from the feature spec)
- **Safe to delete** means Notion success (case-insensitive), with the fresh re-read before each delete. Same client folder, unambiguous match, permanent-delete confirm.
- **Local staging delete** only after verify on every remaining chosen drive.
- **Drive names** use exact trim+lowercase matching.
- **Tokens** are never logged.

## Decisions from the builder check

These were settled by the designer and are marked as **my call**.

1. **Success list is cached and delta-synced too (my call).**
   - The cache holds every card in the shown set plus every Success card, in `projects` and `success` respectively.
   - The first full load lists both scopes. This happens once, then after 24 h or on Full resync.
   - `notion_list_changed` has no status filter. Each changed page is routed to `projects`, to `success`, or dropped, according to its status.
   - The free-up strip and the Drives page read the cached Success list. Delete safety still re-reads the page's progress before each delete.
   - The existing `loadSuccessProjects` returns the cache. `hiddenProjects` (delivered, Archived, Lost, Transfered) stays lazy and is only loaded for classification, as today.
2. **A "late link" means a new link on a project that already has an FDM ledger entry (my call).** This is the existing `newSourceUrls` behaviour. It is never a Notion-Downloaded card that FDM hasn't touched; those never get Download.
3. **Ledger entries keep a snapshot (my call).** Each ledger entry stores `name`, `client`, `hardDrives` and `notionUrl` when it is created. While FDM has active work on a project (anything not fully verified, or local not removed), the project stays in In FDM from that snapshot, even if its card leaves the shown set. If the card's status becomes Success, delivered, Archived, Lost or Transfered, it stays visible with a note giving that status. Nothing is cancelled automatically.
4. **Drives classification carries over unchanged (my call).** `classifyDriveFolders` inputs are the active list, the Success list and the hidden list, as before. Copied and "copying " are now in the active list and count as non-Success, so they are never deletable.
5. **Status matching is trim + case-insensitive (my call).** Unknown, empty or new statuses go to **With the editor**. Template cards are hidden: Name equals "Couple Name", with no links.
6. **Comment author names (my call).** Only comments by the card's Account Manager(s) are read, so their names come from `accountManagerNames`, matched by id. If no name is found, the fallback is "account manager". `notion_comment_links` returns `[{url, authorId}]`, and the name is resolved in TS.
7. **Loading states (my call).** A row with a Raw Data or Brief link is actionable immediately, and comment links are added as they arrive. A Not Downloaded row with no link yet shows the muted text "Checking comments…" until its comments load. After that it shows "No download link in Notion yet".

## Left to the builder
- Whether the cache lives in localStorage or an app-data JSON file.
- The exact responsive breakpoints.
- Whether the side panel is hidden or shows a hint when nothing is selected.
- Icon choices.
- How "Not found on <drive>" hints. Plan: muted text "Not found on Alabama 2TB". A **Locate folder…** action is deferred. If it is added later, it would only record a manual mapping and would never move files.
