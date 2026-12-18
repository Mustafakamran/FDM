# Projects & Drives Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (user chose inline execution in this session). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Projects page into a Notion mirror with drive presence and a clear four-step flow, add a Drives page grouped by client, and replace full rescans with a cached delta sync.

**Architecture:**
- Pure TS rules hold the logic:
  - matching, in `src/lib/projects/match.ts` and the new `couples.ts`;
  - steps, actions and presence, in the new `src/lib/projects/flow.ts`;
  - the classifier, in `pipeline.ts`.
- The Zustand store (`src/store/projects.ts`) gains a persisted cache, delta sync and per-drive folder scans.
- React views are split into small components under `src/components/projects/`.
- Rust adds `notion_list_changed`, comment authors, and `drive_tree`.

**Tech Stack:** Tauri 2, Rust, React 19 + TS, Zustand, Vitest, Tailwind v4, v3 design tokens.

**Spec:** `docs/superpowers/specs/2026-12-03-projects-drives-redesign-design.md`. The approved mockup is `.superpowers/brainstorm/projects-drives-v1.html`; it shows layout only, and the build uses theme tokens.

## Global Constraints
- **Theme tokens only.** Colours come from `src/index.css` tokens (`--surface --soft --line --line2 --ink --mut --faint --acc --onacc --ok --okw --warn --err --errw`, radii `--r-win --r-inner --r-ctl`). Both `html.light` and dark must render correctly. No hex colours in components.
- **Reuse existing components:** `.btn`, `.btn.primary`, `.btn.danger`, `.btn.danger-solid`, `.seg`, `FeedbackButton`, `src/components/ui/Dialog.tsx`, lucide icons, and the sidebar `NavRow`.
- **Safe to delete** requires every card in the folder's couple group to be `success` (trim, case-insensitive), the client matched by client tokens, a fresh `notion_get_progress` re-read of every card in the group right before the delete, and the existing permanent-delete confirm.
- **Notion writes are unchanged:** only `progress`, only Not Downloaded→Downloaded and Downloaded→Copied, re-read guarded, behind `notionWriteBack`.
- **Download/Add to Dropbox appears only when** the Notion status is Not Downloaded (trim, case-insensitive), or for new links on a project that already has a ledger entry.
- **Shown set:** every status except success, delivered, Archived, Lost, Transfered. Unknown or empty statuses go to "With the editor". Template cards (name "Couple Name", no links) are hidden.
- **Client filler words:** `media, production, productions, films, film, studio, studios, photography, photo, video, videos, llc, inc, co, the, and`.
- **Couple filler words:** `wedding, film, teaser, reel, reels, highlight, documentary, social, media, raw, super, premiere, pro, final, video, footage, trailer`.
- **Working-folder words:** `render, renders, reference, references, song, songs, music, srt, subtitles, export, exports, proxy, proxies, luts, assets, project files, backup`.
- **Misc:**
  - names ending `.app .dmg .pkg .zip .iso`;
  - names matching `Start_Here*`, `Adobe*`, `DaVinci*`, `Applications`, `System Volume Information`, `$RECYCLE.BIN`, `.Trashes`, `.Spotlight-V100`, `.fseventsd`;
  - dot-entries are hidden entirely.
- **Sync timing:** delta overlap 120 s; comment TTL 30 min; full resync when the cache is older than 24 h or the DB id changed; comment concurrency 2.
- **Commits:** commit explicit paths only (`git commit -- <paths>`). Never commit `src-tauri/binaries` or `.superpowers/`. Every message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Windows:** cfg-gate Windows Rust code and type-check it with the standalone `rustc --target x86_64-pc-windows-msvc --emit=metadata` snippet.

## Review Focus
1. **Twin cards for one couple**, e.g. "Casper & Lyra" (success) + "Lyra & Casper 2 Social Media Reels" (delivered). The folder must be Keep, with the delivered card named. Test in Task 2.
2. **Client folder spelled differently from Notion**, e.g. "Lumen media" vs "Lumen Media Production". These must group together and still count as the same client for deletion. Ambiguous prefixes such as "Texas" vs "Granite Labs" and "Texas Films" must not map. Test in Task 1.
3. **A card edited in Notion between syncs**, from Not Downloaded to Success. The delta sync must move it out of the shown set and into the success list without a full rescan. Test in Task 4.
4. **App bundles and installers at the drive root**, e.g. `Adobe Premiere Pro 2026.app`, `Start_Here_Mac.app`. They go to Misc, never into a client or "Not in Notion" project. Test in Task 1.
5. **A Notion "Downloaded" card FDM never touched.** It must have no Download button; it shows drive presence only. Test in Task 5.

---

### Task 1: Client, couple and Misc matching (pure)

**Files:**
- Create: `src/lib/projects/couples.ts`, `src/lib/projects/couples.test.ts`

**Interfaces:**
- Produces:
  - `clientTokens(s: string): string[]`: NFC, lowercased, punctuation stripped, client filler words dropped, tokens of 2+ characters, sorted and unique.
  - `matchClient(folderName: string, clients: string[]): string | null`. A client matches when the token sets are equal, or when one set is a non-empty subset of the other and only one known client matches that way. Equality beats subset. Returns null when nothing matches or the match is ambiguous.
  - `coupleKey(name: string): string`, built as follows:
    - NFC, lowercase;
    - drop bracketed text and anything after `|`;
    - split on the first `&`, ` and ` or `+`;
    - take the first significant word on each side, ignoring digits, dates and couple filler words;
    - return the two words sorted and joined with `+`;
    - with no connector, use the sorted `normalizeName` tokens joined with `+`.
  - `isMiscEntry(name: string): boolean`, per the Misc list in Global Constraints.
  - `isWorkingFolder(name: string): boolean`: true when the name equals or starts with a working-folder word.
- [ ] **Step 1: Failing tests**

```ts
expect(matchClient("Lumen media", ["Lumen Media Production", "Torin Larson"])).toBe("Lumen Media Production");
expect(matchClient("lumen MEDIA production", ["Lumen Media Production"])).toBe("Lumen Media Production");
expect(matchClient("Texas", ["Granite Labs", "Texas Films Co"])).toBeNull();      // ambiguous: "texas" ⊂ both
expect(matchClient("Mao Granada", ["Mao Granada"])).toBe("Mao Granada");
expect(matchClient("Evander & Oswin", ["Mao Granada"])).toBeNull();
expect(coupleKey("Casper & Lyra")).toBe("lyra+casper");
expect(coupleKey("Lyra & Casper 2 Social Media Reels")).toBe("lyra+casper");
expect(coupleKey("Lyra & Casper - June 26th 2026")).toBe("lyra+casper");
expect(coupleKey("10.03 Selka and Ansel wedding raw")).toBe("selka+ansel");
expect(coupleKey("Posy & Leo | premiere pro")).toBe("gabby+leo");
expect(coupleKey("RIO + TAMSIN SUPER 8 REEL")).toBe("jess+ty");
expect(isMiscEntry("Adobe Premiere Pro 2026.app")).toBe(true);
expect(isMiscEntry("Start_Here_Mac.app")).toBe(true);
expect(isMiscEntry("Adobe Premiere Pro 2026")).toBe(true);
expect(isMiscEntry("Lumen media")).toBe(false);
expect(isWorkingFolder("renders shawyz")).toBe(true);
expect(isWorkingFolder("Reference")).toBe(true);
expect(isWorkingFolder("Briar + Lucan")).toBe(false);
```

- [ ] **Step 2: Run** `npx vitest run src/lib/projects/couples.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `couples.ts`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(projects): client, couple and misc matching`.

### Task 2: Couple-group classifier

**Files:**
- Modify: `src/lib/projects/pipeline.ts` (`classifyDriveFolders`, `ClassifiedFolder`, `FolderClasses`), `src/lib/projects/pipeline.test.ts`.
- Modify callers: `src/components/projects/DrivePickDialog.tsx`, `src/store/projects.ts` (`deleteFromDrive` recheck).

**Interfaces:**
- Consumes: Task 1 functions.
- Produces:
  - `interface CoupleGroup { client: string; key: string; cards: NotionProject[] }`
  - `groupCouples(projects: NotionProject[]): CoupleGroup[]`. Groups by `matchClient` canonical client plus `coupleKey(card.name)`.
  - `ClassifiedFolder` becomes `{ folder; group: CoupleGroup; match: "strong"|"partial"; confirmed: boolean; blockers: NotionProject[] }`. `blockers` holds the group cards that are not success.
  - `classifyDriveFolders(folders, projects, confirmed, opts)` keeps its signature and buckets (`safe/confirm/unknown/other`). Its rules:
    - A folder's group is the one with the same `coupleKey(folder.couple)` whose client equals `matchClient(folder.client, knownClients)`.
    - **safe:** the group was found, every card is success, and there are no blockers.
    - **other:** the group was found and has blockers.
    - **confirm:**
      - no group with that key, but a partial `matchStrength` against exactly one success-only group under the same client;
      - or the key matches a group whose client doesn't match.
    - **unknown:** nothing matched.
    - A user confirmation (`confirmed[path]` = a pageId) selects that card's group, which is then judged by the same all-success rule.
    - `opts.excludeProjectId`: a folder whose group contains that card is never safe.
  - `deleteFromDrive(drive, folderPath, pageIds: string[], opts)` re-reads progress for **every** id, and refuses unless all are success.
- [ ] **Step 1: Failing tests** (add them to `pipeline.test.ts`):

```ts
const pe = proj({ id: "a", name: "Casper & Lyra", client: "Harlow Pierce", progress: "success" });
const reels = proj({ id: "b", name: "Lyra & Casper 2 Social Media Reels", client: "Harlow Pierce", progress: "delivered" });
const f = folder("Harlow Pierce", "Lyra & Casper - June 26th 2026");
const c = classifyDriveFolders([f], [pe, reels], {});
expect(c.safe).toHaveLength(0);
expect(c.other[0].blockers.map((p) => p.id)).toEqual(["b"]);
// all success → safe
const c2 = classifyDriveFolders([f], [pe, { ...reels, progress: "Success" }], {});
expect(c2.safe).toHaveLength(1);
// client spelled differently still same client
const al = proj({ id: "c", name: "Odalys & Kellan", client: "Lumen Media Production", progress: "success" });
expect(classifyDriveFolders([folder("Lumen media", "14. Odalys and Kellan Documentary / Highlight")], [al], {}).safe).toHaveLength(1);
// same couple under another client → confirm, never safe
expect(classifyDriveFolders([folder("Mao Granada", "Casper and Lyra")], [pe], {}).confirm).toHaveLength(1);
```

  Update the existing classifier tests to the new shape. Keep their intent: ambiguous goes to unknown, an excluded project is never safe, and confirmed folders are honoured.
- [ ] **Step 2: Run** `npx vitest run src/lib/projects`. Expected: FAIL.
- [ ] **Step 3: Implement.** Update DrivePickDialog and DrivesPanel to read `group.cards` and `blockers`. Their delete confirms must list the group's cards.
- [ ] **Step 4: Run** `npx vitest run src/lib/projects src/components/projects src/store/projects`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(projects): couple groups decide safe-to-delete`.

### Task 3: Rust: changed-pages query, comment authors, drive tree

**Files:**
- Modify: `src-tauri/src/notion.rs`, `src-tauri/src/extdrives.rs`, `src-tauri/src/lib.rs`, `src/lib/tauri/projects.ts`.

**Interfaces:**
- **Produces (Rust):**
  - `NotionProject` gains `last_edited: String` and `created: String`, serialized camelCase as `lastEdited` and `created`, read from the page's `last_edited_time` and `created_time`.
  - `notion_list_changed(app, database_id, since: String) -> Vec<NotionProject>`. It uses the filter `{"timestamp":"last_edited_time","last_edited_time":{"on_or_after": since}}` with no status filter, sorts `last_edited_time` ascending, and keeps the same `filter_properties` and client lookup.
  - `notion_comment_links(page_id, author_ids) -> Vec<CommentLink { url, author_id }>`, serialized as `{url, authorId}`.
  - `drive_tree(drive_path) -> Vec<TopEntry { name, path, is_dir, children: Vec<ChildEntry { name, path, is_dir }> }>`:
    - top level plus one level of child directories;
    - dot-entries skipped;
    - symlinks not followed;
    - no sizes;
    - sorted case-insensitively.
- **Produces (TS wrappers):** `notionListChanged(dbId, since)`, `notionCommentLinks(pageId, authorIds): Promise<CommentLink[]>`, `driveTree(drivePath): Promise<TopEntry[]>`, and the types `CommentLink`, `TopEntry`. Add `lastEdited` and `created` to `NotionProject`.
- [ ] **Step 1: Failing Rust tests:**
  - `query_body_changed_since("2026-12-03T00:00:00Z")` equals the filter JSON above with the sort, and has no status filter.
  - `parse_project` on the fixture reads `lastEdited` and `created`.
  - `drive_tree` on a temp dir with:
    - `Lumen media/14. A/`
    - `Lumen media/Reference/`
    - `Adobe.app/Contents/`
    - `.Trashes/`
    - `file.txt`

    returns `Adobe.app`, `Lumen media` (2 children) and `file.txt`, and does not return `.Trashes`.
- [ ] **Step 2: Run** `cd src-tauri && cargo test --lib notion extdrives`. Expected: FAIL.
- [ ] **Step 3: Implement.** Register the new commands, update the TS wrappers, and update the existing `notionCommentLinks` callers to map `.url`.
- [ ] **Step 4: Run** `cargo test --lib` and `cargo check`, which must show 0 warnings. Also run `npx tsc --noEmit -p .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(projects): notion delta query, comment authors, drive tree`.

### Task 4: Cached delta sync

**Files:**
- Create: `src/lib/projects/cache.ts`, `src/lib/projects/cache.test.ts`
- Modify: `src/store/projects.ts`, `src/store/projects.test.ts`

**Interfaces:**
- **Produces (pure, `cache.ts`):**
  - `type Bucket = "shown" | "success" | "drop"`
  - `bucketOf(progress: string): Bucket`:
    - success → `"success"`;
    - delivered, archived, lost, transfered → `"drop"`;
    - everything else → `"shown"`.
    - Matching is trim and case-insensitive.
  - `interface ProjectsCache { dbId: string; syncedAt: string; fullAt: string; projects: NotionProject[]; success: NotionProject[]; comments: Record<string, { links: CommentLink[]; fetchedAt: number; pageEdited: string }> }`
  - `applyDelta(cache: ProjectsCache, changed: NotionProject[]): { cache: ProjectsCache; changedCount: number }`. Upserts each changed card into the right list and removes it from the other. A "drop" bucket removes it from both. Marks the card's comments stale by setting `fetchedAt` to 0.
  - `needsFull(cache: ProjectsCache | null, dbId: string, now: number): boolean`. True when there is no cache, the DB id differs, or `fullAt` is more than 24 h old.
  - `staleComments(cache, now): string[]`. Returns the shown ids whose comments are missing or more than 30 min old.
  - `isTemplateCard(p: NotionProject): boolean`. True for the name "Couple Name" with no links.
- **Store changes:**
  - It persists `projects_cache_v1`.
  - `refresh()` becomes `sync({ full?: boolean })`:
    - It shows the cache immediately and runs a full listing when `needsFull` or `full`. A full listing means active, then success.
    - Otherwise it runs `notionListChanged(dbId, syncedAt − 120 s)`, then `applyDelta`, then fetches comments for `staleComments`, 2 at a time.
    - `syncedAt` advances only on success. On error it keeps the cache and sets `error`.
  - It exposes `lastSync: { at: string; changed: number } | null` and `commentsLoading`. It keeps `refresh` as an alias of `sync()` for the existing callers.
  - `sources[p.id]` is raw + brief + comment URLs. A new `commentAuthors[p.id]` holds `Record<url, name>`, resolved via `accountManagerIds` and `accountManagerNames`, with the fallback "account manager".
  - `loadSuccessProjects` returns `cache.success`, or a full load if it is missing.
  - Ledger snapshot: `LedgerEntry` gains `snapshot?: { name; client; hardDrives; notionUrl }`, set when the entry is created.
- [ ] **Step 1: Failing tests:**
  - `bucketOf(" Success ")` is `"success"`; `bucketOf("delivered")` is `"drop"`; `bucketOf("Unsatifactory")` and `bucketOf("")` are `"shown"`.
  - `applyDelta` moves a card from `projects` to `success` when its progress changes Not Downloaded → success, and `changedCount` is 1. This covers Review Focus 3.
  - `needsFull` is true when there is no cache, when the db id differs, and when `fullAt` is 25 h old; false when it is 1 h old.
  - Store tests:
    - With a cache in localStorage, `sync()` sets `projects` before any invoke resolves.
    - A delta sync calls `notion_list_changed` with `since` = `syncedAt` − 120 s, and does not call `notion_list_projects`.
    - Comments are fetched only for stale ids.
    - A failed delta keeps `syncedAt` unchanged.
- [ ] **Step 2: Run** `npx vitest run src/lib/projects/cache.test.ts src/store/projects.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(projects): cached delta sync with Notion`.

### Task 5: Steps, actions and drive presence (pure + store scan)

**Files:**
- Create: `src/lib/projects/flow.ts`, `src/lib/projects/flow.test.ts`
- Modify: `src/store/projects.ts` (drive scans)

**Interfaces:**
- **Produces (pure):**
  - `type Step = "download" | "fdm" | "check" | "editor"`
  - `stepOf(p: NotionProject, entry?: LedgerEntry): Step`:
    - an active ledger entry gives `"fdm"`; active means `projectStage(entry)` is not `on-drive`, or local is not removed while drives are verified;
    - Not Downloaded gives `"download"`;
    - Downloaded, Copied, or "copying " gives `"check"`;
    - anything else gives `"editor"`.
  - `type Action = { kind: "download" | "dropbox" | "open-link" | "copy" | "choose-drive" | "retry" | "remove-local" | "none"; label: string; url?: string; drive?: string }`
  - `nextAction(p, entry, sources: string[], drives: ExtDrive[]): Action`. It returns `"none"` for every step except `"download"` and `"fdm"`. It never returns download or dropbox for a card whose Notion status is not Not Downloaded, unless the card has a ledger entry with `newSourceUrls`.
  - `type Presence = { drive: string; state: "on" | "maybe" | "missing" | "offline"; path?: string }`
  - `presenceOf(p: NotionProject, drives: ExtDrive[], scans: Record<string /*drive path*/, DriveProjectFolder[]>, clients: string[]): Presence[]`:
    - It returns one entry per `hardDrives` name. An empty list means "No drive on the Notion card".
    - `on` means a folder on that connected drive has the same `matchClient` client and the same `coupleKey`, or a strong `matchStrength`.
    - `maybe` means a partial match.
    - `missing` means the drive is connected but no match was found.
    - `offline` means the drive isn't connected.
- **Store:**
  - `scans: Record<drivePath, DriveProjectFolder[]>`, refreshed when the drive list changes (poll), on `sync`, and by a `rescanDrives()` action.
  - `knownClients()` returns the unique clients across projects, success and hidden.
- [ ] **Step 1: Failing tests:**

```ts
expect(stepOf(proj({ progress: "Downloaded" }))).toBe("check");
expect(nextAction(proj({ progress: "Downloaded", rawLinks: ["https://dropbox.com/scl/fo/a"] }), undefined, ["https://dropbox.com/scl/fo/a"], []).kind).toBe("none"); // Review Focus 5
expect(stepOf(proj({ progress: "In Revision" }))).toBe("editor");
expect(stepOf(proj({ progress: "on Hold" }))).toBe("editor");
expect(nextAction(proj({ progress: "Not Downloaded" }), undefined, ["https://mab.to/t/x"], []).kind).toBe("open-link");
expect(nextAction(proj({ progress: "Not Downloaded" }), undefined, ["https://www.dropbox.com/scl/fo/a"], []).kind).toBe("dropbox");
expect(presenceOf(proj({ name: "Wynne & Bram", client: "Kestrel Films", hardDrives: ["Ohio 8TB"] }),
  [drive("Ohio 8TB", "/Volumes/Ohio 8TB")],
  { "/Volumes/Ohio 8TB": [{ client: "Sharp films", couple: "Wynne and Bram 30-9", path: "/Volumes/Ohio 8TB/Sharp films/Wynne and Bram 30-9" }] },
  ["Kestrel Films"])[0]).toMatchObject({ state: "on", path: "/Volumes/Ohio 8TB/Sharp films/Wynne and Bram 30-9" });
expect(presenceOf(proj({ hardDrives: ["New York 4TB"] }), [], {}, [])[0].state).toBe("offline");
```

- [ ] **Step 2: Run** `npx vitest run src/lib/projects/flow.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `flow.ts` and the store scans.
- [ ] **Step 4: Run** `npx vitest run src/lib/projects src/store/projects`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(projects): steps, next action and drive presence`.

### Task 6: Projects page

**Files:**
- Rewrite: `src/components/projects/ProjectsView.tsx`, `ProjectsView.test.tsx`
- Create: `StepStrip.tsx`, `ProjectRow.tsx`, `ProjectDetail.tsx`, `FreeUpStrip.tsx`, `PresenceList.tsx` in `src/components/projects/`
- Delete: `ProjectCard.tsx`, after moving its action handlers into `ProjectDetail`/`ProjectRow`. DrivePickDialog stays.
- Modify: `src/index.css` (projects classes, tokens only)

**Interfaces:**
- Consumes: Tasks 4–5 and the existing store actions (`startSource`, `addToDropbox`, `copyTo`, `removeLocal`, `dropDrive`).
- Produces: `ProjectsView` default export.
- **Layout** (per spec "Projects page layout"):
  - **Header:**
    - title;
    - "Synced with Notion <relative time> · N cards changed";
    - the switch "Copy to drive automatically";
    - a **Sync now** button, with a menu item **Full resync** (MorphPopover or ContextMenu);
    - search.
  - **StepStrip:** 4 segments with counts. A click scrolls to its section; a zero-count segment is dimmed.
  - **FreeUpStrip:** shown only when Success groups are found on connected drives. The button calls `showDrives(bestDrivePath)`.
  - **Sections:**
    - To download, In FDM, Check the drive, With the editor.
    - Sections with more than 5 rows collapse. The quiet sections start collapsed.
    - A row has 4 columns, is focusable, and Enter or click selects it.
    - Rows show at most one button.
  - **ProjectDetail:**
    - a sticky right panel of about 300 px;
    - a step timeline;
    - links with their source (Raw Data, Brief, or "comment · <name>");
    - the staging → drive paths;
    - Open in Notion;
    - drive copies with "Don't copy to" and "Remove local copy".
    - With nothing selected, it shows the hint "Select a project to see its steps and links".
    - Below 1100 px it becomes an overlay sheet.
  - **Opening the detail panel** refetches that card's comments when they are more than 5 minutes old. Notion does not change `last_edited` when a comment is added.
  - **Ledger entries with no card in the shown set** still render under In FDM, from `entry.snapshot`, with the note "Notion: <status>". The status comes from the success list when the card is there.
  - **Text states:**
    - "Checking comments…" when a Not Downloaded card has no link yet and its comments are loading;
    - "No download link in Notion yet" once they have loaded.
- [ ] **Step 1: Failing tests** (`ProjectsView.test.tsx`, invoke mocked):
  - The cache renders immediately. The step strip counts are 2/1/1/1 for a fixture of Not Downloaded ×2, an active ledger entry, Downloaded, and In Progress.
  - A Downloaded row has no button and shows "On Ohio 8TB" from a scan fixture.
  - A Not Downloaded mab.to row shows "Open link".
  - Clicking a row shows the detail panel with "comment · Shayan".
  - The free-up strip appears with a Success group on a connected drive. Its button sets view `{kind:"drives", ...}`.
  - "Full resync" calls `sync({full:true})`.
- [ ] **Step 2: Run** `npx vitest run src/components/projects`. Expected: FAIL.
- [ ] **Step 3: Implement.** Components stay under about 200 lines each.
- [ ] **Step 4: Run** the full `npx vitest run` and `npx tsc --noEmit -p .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(projects): Notion-mirror Projects page`.

### Task 7: Drives page

**Files:**
- Create: `src/components/projects/DrivesView.tsx`, `DriveList.tsx`, `CapacityBar.tsx`, `DriveContents.tsx` (the "On this drive" view), `FreeUpSpace.tsx` (the three groups with multi-select), and `DrivesView.test.tsx`
- Delete: `DrivesPanel.tsx` and its test, after migrating its tested behaviours into the new tests.
- Modify:
  - `src/store/app.ts`: add `| { kind: "drives"; drivePath?: string; focus?: string }` and `showDrives(drivePath?, focus?)`;
  - `src/components/Sidebar.tsx`: add a "Drives" NavRow with the `HardDrive` icon, after Projects;
  - `src/components/AppShell.tsx`: add the route.

**Interfaces:**
- Consumes: Tasks 1–5, `localFolderSize`, `deleteFromDrive(drive, path, pageIds)`, `confirmMatch`, `open_in_file_manager`.
- Produces: `DrivesView` and `groupDriveContents(tree: TopEntry[], projects: NotionProject[], clients: string[]): DriveGroup[]`. Put the latter in `flow.ts`, pure and tested:

```ts
type DriveGroup =
  | { kind: "client"; client: string; folderName: string; path: string; projects: Array<{ child: ChildEntry; group?: CoupleGroup; match: "strong"|"partial"|"none" }>; other: ChildEntry[]; notInNotion: ChildEntry[] }
  | { kind: "unmatched"; folderName: string; path: string; children: ChildEntry[] }   // not a Notion client
  | { kind: "misc"; entries: TopEntry[] };
```

- **Layout** (per the spec's Drives page section):
  - **Left:** a drive list of connected tiles with name, free/total, "can free X" and a mini bar. Below it, dashed tiles for "Named in Notion, not connected" with project counts.
  - **Right:**
    - a capacity bar with a legend, made of 5 segments sized from the lazily loaded sizes, plus free;
    - a `.seg` switch: **Free up space** | **On this drive**.
  - **Free up space:**
    - Safe groups by client heading, with checkboxes (all checked by default), the full path, "Show in Finder", and a selection bar "N selected · frees X".
    - **Delete N folders…** opens the Dialog. The dialog lists each folder, its cards, client and size, with text saying the delete is permanent.
    - Then a sequential `deleteFromDrive` runs for each folder, stopping on the first error.
  - **Needs your check:** "Yes, it's this project".
  - **Keep:** names the blocking cards, e.g. "Lyra & Casper 2 Social Media Reels · delivered — still needs this footage".
  - **On this drive:**
    - the client groups from `groupDriveContents`;
    - each project row shows the couple, its cards and statuses, and the full path (middle-truncated, with the full path in a tooltip);
    - "Other folders" and "Not in Notion" sub-lists;
    - a Misc group at the end;
    - no delete controls in this view.
  - **Deep link:** `view.drivePath` selects the drive; `view.focus` scrolls to and highlights the folder.
- [ ] **Step 1: Failing tests:**
  - `groupDriveContents` with the user's real names:
    - `Lumen media`, containing `14. Odalys and Kellan Documentary / Highlight` and `Reference`;
    - `Torin Larson`, containing `RIO & TAMSIN SUPER 8 REEL` and `Briar + Lucan`;
    - `Adobe Premiere Pro 2026` with a `.app` child;
    - `Start_Here_Mac.app`.

    The result must give:
    - a client group "Lumen Media Production" with a Odalys project and other = [Reference];
    - a Torin Larson group with RIO project and notInNotion = [Briar + Lucan];
    - Misc holding both apps.
  - The view:
    - selecting the Safe tab shows checkboxes and the "Delete 2 folders…" button;
    - the confirm lists both folders and says "permanently";
    - confirming calls `delete_dir_permanently` twice, each after `notion_get_progress` for every card in the group.
  - The Keep row names its blocking card.
  - A `showDrives("/Volumes/alabama 2tb", path)` deep link selects that drive.
  - The sidebar has a "Drives" entry.
- [ ] **Step 2: Run** `npx vitest run src/components/projects src/lib/projects`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full `npx vitest run` and `npx tsc --noEmit -p .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(projects): Drives page grouped by client`.

### Task 8: Integration and visual check

**Files:**
- Modify: `src/dev/preview-mock.ts`, which needs realistic data for every new command (`notion_list_changed`, `drive_tree`, and comment links with authors). Plus whatever the checks surface.
- [ ] **Step 1:** Run `npx tsc --noEmit -p .`, `npx vitest run`, `cd src-tauri && cargo test --lib && cargo check`, and `npx vite build`. All must pass with 0 new warnings.
- [ ] **Step 2:** Visual check in the preview (Vite at the worktree). Check the Projects and Drives pages in **both** light and dark themes, at about 1400 px and about 1000 px wide. Screenshot each one and fix any layout or colour problems.
- [ ] **Step 3:** Ask the user for a live run in `npm run tauri dev` against the real Notion data and drives.
- [ ] **Step 4: Commit** `chore(projects): redesign integration fixes`, if anything changed.
