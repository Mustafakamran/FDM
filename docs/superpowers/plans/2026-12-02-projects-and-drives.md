# Projects & Drives Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Notion-driven Projects screen in FDM that downloads each project's sources to local staging, copies it (verified) to the external drive(s) named in Notion, updates Notion `progress` (Downloaded, Copied), and shows per-drive which projects are safe to delete (`progress = success`).

**Architecture:** Rust owns I/O: a Notion client (`notion.rs`), external drives + copy/verify/delete (`extdrives.rs`), and cloud-copy detection for Dropbox/Drive (`cloudcopy.rs`). The frontend owns the workflow: pure, unit-tested logic in `src/lib/projects/` (name matching, link classification, pipeline/stage rules), a persisted ledger + actions in `src/store/projects.ts`, and the UI (`ProjectsView`, `DrivesPanel`, Settings → Notion). Downloads reuse the existing transfer queue (`useTransfers.enqueue / enqueueUrl`, `downloadShortcutFolder`).

**Tech Stack:** Tauri 2, Rust (reqwest blocking, serde_json, `sysinfo` for disks), React 19 + TypeScript, Zustand, Vitest, existing secrets store (`secrets.rs`) and v3 design tokens.

**Spec:** `docs/superpowers/specs/2026-12-02-projects-and-drives-design.md`

## Global Constraints

- Notion DB: "🧑🏻‍💻 Edit", data source `collection://fe9df8c7-9660-4245-a808-72b4e8a159d3`; Clients relation → `collection://690f04b8-5d8d-49a1-9d81-2ae1bbcd7d59`. Property names exactly: `Name`, `Raw Data`, `Brief ` (trailing space), `Clients`, `Account Manager`, `assignee`, `progress`, `Hard Drive`, `Size in Gbs`, `Date `.
- Notion API: `https://api.notion.com/v1`, header `Notion-Version: 2022-06-28`, bearer token from secret key `notion_token`. Token never logged, never in repo/releases.
- Safe to delete ⇔ `progress` equals `success` (case-insensitive). `delivered`, `Archived`, the `Status` select: never.
- Notion writes: ONLY property `progress`, ONLY `Not Downloaded → Downloaded` and `Downloaded → Copied`, ONLY if the re-read current value equals the "from" value. Behind the **Update Notion status** setting (default on).
- Drive match: volume name equals a `Hard Drive` value after trim + lowercase. Exact equality — never prefix/fuzzy ("Texas 2TB" ≠ "Texas 2 2").
- Paths: staging `<staging>/<Client>/<Couple>/<source folder>`; drive `<Drive>/<Client>/<Couple>/…`. Folder names sanitized for both OSes.
- No FDM path deletes from a drive without an explicit confirm dialog stating permanent delete. Local staging copy is permanently deleted only after a passed verify on every chosen drive.
- Windows Rust can't be built locally: `cfg`-gate platform code and type-check Windows branches with a standalone snippet `rustc --edition 2021 --target x86_64-pc-windows-msvc --emit=metadata -o <scratch>/x.rmeta <snippet>.rs` (pattern used for `localfs.rs`).
- UI follows the v3 design system (tokens in `src/index.css`: `--raised`, `--well`, `--acc`, `--r-ctl`, `.btn`, `.seg`, `.menu-item`, `FeedbackButton`, `MorphPopover`, `ContextMenu`).

## Review Focus

1. **Raw Data / Brief / comment text with several links, hrefs, angle brackets or trailing punctuation** — every distinct URL is extracted once, punctuation stripped (test in Task 1).
2. **Twin drive names** — "Texas 2TB" and "Texas 2 2" never match each other, and "New York" (a non-drive tag) never matches "New York 4Tb" (test in Task 3).
3. **Drive unplugged / copy interrupted mid-way** — verify fails, stage stays `copying`/`failed`, local copy kept, re-run copies only missing/short files (test in Task 3).
4. **Project or client names with `/ : * ? " < > |` or trailing dots/spaces** — sanitized folder names identical on macOS and Windows (test in Task 5).
5. **Notion `progress` changed by someone between FDM's read and write** — write skipped, card shows the current value (test in Task 1).

---

## File Structure

| File | Responsibility |
|---|---|
| `src-tauri/src/notion.rs` (new) | Notion HTTP client; parse pages → `NotionProject`; link extraction; comments; guarded `progress` write. |
| `src-tauri/src/extdrives.rs` (new) | List external drives; compare/copy/verify dirs; permanent delete; drive project folders. |
| `src-tauri/src/cloudcopy.rs` (new) | Dropbox shared-link metadata + "find the saved copy in connected accounts"; Drive "which account can read this folder id". |
| `src-tauri/src/lib.rs` | Register modules + commands. |
| `src-tauri/Cargo.toml` | Add `sysinfo` (disks), dev-dep `tempfile`. |
| `src/lib/projects/match.ts` (new) | Name normalization + Notion↔folder match strength; folder-name sanitizer. |
| `src/lib/projects/links.ts` (new) | Link classification + Drive folder id parsing. |
| `src/lib/projects/pipeline.ts` (new) | Pure stage/copy/delete rules. |
| `src/lib/tauri/projects.ts` (new) | Typed `invoke` wrappers for the new commands. |
| `src/store/projects.ts` (new) | Projects list, persisted ledger, settings, actions. |
| `src/components/projects/ProjectsView.tsx` (new) | Projects screen (list, filters, cards, actions). |
| `src/components/projects/ProjectCard.tsx` (new) | One project row + its next action. |
| `src/components/projects/DrivePickDialog.tsx` (new) | Twin-drive chooser + space/duplicate prompts. |
| `src/components/projects/DrivesPanel.tsx` (new) | Per-drive usage, projects, Safe to delete, confirmed delete. |
| `src/components/SettingsView.tsx` | Connections → Notion section; Downloads → staging folder + auto-copy. |
| `src/store/app.ts`, `src/components/Sidebar.tsx`, `src/components/AppShell.tsx` | `{ kind: "projects" }` view, nav row, route. |

---

### Task 1: Notion client (Rust)

**Files:**
- Create: `src-tauri/src/notion.rs`
- Modify: `src-tauri/src/lib.rs` (mod + commands)

**Interfaces:**
- Produces (Rust, serde camelCase to TS):
  - `struct NotionProject { id: String, name: String, client: String, raw_links: Vec<String>, brief_links: Vec<String>, account_manager_ids: Vec<String>, account_manager_names: Vec<String>, assignee_ids: Vec<String>, progress: String, hard_drives: Vec<String>, size_gb: Option<f64>, date: Option<String>, url: String }`
  - `pub fn extract_links(text: &str) -> Vec<String>` — distinct http(s) URLs in order; strips trailing `)].,;>` and markdown wrappers.
  - `pub fn parse_project(page: &serde_json::Value, clients: &HashMap<String,String>) -> NotionProject`
  - `enum WriteOutcome { Updated, Skipped { current: String } }` (serde tag `"outcome"`)
  - `pub fn guard_progress(current: &str, from: &str) -> bool` — case-insensitive trim equality.
  - Commands: `notion_list_projects(database_id: String) -> Result<Vec<NotionProject>, String>` (async + spawn_blocking; paginates `POST /databases/{id}/query` page_size 100; resolves `Clients` relation titles via `GET /pages/{id}` with an in-call cache); `notion_comment_links(page_id: String, author_ids: Vec<String>) -> Result<Vec<String>, String>` (`GET /comments?block_id=…`, keeps comments whose `created_by.id` ∈ author_ids); `notion_set_progress(page_id: String, from: String, to: String) -> Result<WriteOutcome, String>` (re-reads page, guard, `PATCH /pages/{id}` `{"properties":{"progress":{"status":{"name":to}}}}`); `notion_test(database_id: String) -> Result<usize, String>` (row count of first query page).

- [ ] **Step 1: Write failing tests** in `notion.rs` `#[cfg(test)]`:

```rust
#[test] fn extracts_all_links_once() {
    let t = "[https://www.dropbox.com/scl/fo/a?rlkey=x&dl=0](https://www.dropbox.com/scl/fo/a?rlkey=x&dl=0)<br /><br />see https://we.tl/t-abc. and (https://drive.google.com/drive/folders/1W3H?usp=drive_link)";
    assert_eq!(extract_links(t), vec![
        "https://www.dropbox.com/scl/fo/a?rlkey=x&dl=0",
        "https://we.tl/t-abc",
        "https://drive.google.com/drive/folders/1W3H?usp=drive_link",
    ]);
}
#[test] fn parses_fixture_page() {
    let page: serde_json::Value = serde_json::from_str(include_str!("../tests/fixtures/notion_page.json")).unwrap();
    let mut clients = HashMap::new(); clients.insert("26ebed81-9e04-80d6-88bc-d3d9aa9c404b".into(), "Sharp Films".into());
    let p = parse_project(&page, &clients);
    assert_eq!(p.name, "Wedding of Manny & Gwen RAW");
    assert_eq!(p.client, "Sharp Films");
    assert_eq!(p.raw_links.len(), 2);
    assert_eq!(p.hard_drives, vec!["Illinois 2"]);
    assert_eq!(p.progress, "delivered");
    assert_eq!(p.account_manager_ids, vec!["189d872b-594c-8128-a153-00027f1d6c7e"]);
}
#[test] fn guard_requires_exact_from() {
    assert!(guard_progress(" Not Downloaded ", "not downloaded"));
    assert!(!guard_progress("On Hold", "Not Downloaded"));
    assert!(!guard_progress("Downloaded", "Not Downloaded"));
}
```

Create `src-tauri/tests/fixtures/notion_page.json`: a Notion API page object (properties in API shape — `title`, `rich_text` with `href`, `relation`, `people`, `status`, `multi_select`, `date`) mirroring the "Wedding of Manny & Gwen RAW" card in the spec (two Dropbox links in `Raw Data`, `Hard Drive` = ["Illinois 2"], `progress` = "delivered").

- [ ] **Step 2: Run** `cd src-tauri && cargo test --lib notion` — Expected: FAIL (functions undefined).
- [ ] **Step 3: Implement** the structs, pure fns and commands above. Links come from each rich_text run's `href` plus URLs in `plain_text`, deduped. `size_gb` parses the leading number of `Size in Gbs` text; `"0"` → `None`. Token via `crate::secrets::get_secret("notion_token")`; missing → `Err("Notion isn't connected")`. HTTP 401/403/404 map to readable errors ("Token invalid", "Database not shared with the integration").
- [ ] **Step 4: Run** `cargo test --lib notion` — Expected: PASS (3 tests). `cargo check` clean.
- [ ] **Step 5: Commit** `feat(projects): Notion client - projects, links, comments, guarded progress write`

---

### Task 2: Settings → Notion + Downloads options

**Files:**
- Create: `src/lib/tauri/projects.ts`
- Modify: `src/components/SettingsView.tsx`, `src/store/settings.ts`, `src/components/SettingsView.test.tsx`

**Interfaces:**
- Consumes: Task 1 commands.
- Produces:
  - `src/lib/tauri/projects.ts`: `notionListProjects(dbId: string): Promise<NotionProject[]>`, `notionCommentLinks(pageId: string, authorIds: string[]): Promise<string[]>`, `notionSetProgress(pageId: string, from: string, to: string): Promise<{ outcome: "Updated" } | { outcome: "Skipped"; current: string }>`, `notionTest(dbId: string): Promise<number>`, `type NotionProject` (camelCase mirror of Task 1).
  - `useSettings` new fields + setters: `notionDbId: string` (""), `projectStaging: string` (""), `autoCopy: boolean` (false), `notionWriteBack: boolean` (true).
  - `SECRET_KEYS.notion = "notion_token"` in `src/lib/tauri/commands.ts`.

- [ ] **Step 1: Failing test** in `SettingsView.test.tsx`: clicking nav "Notion", typing token + database URL `https://www.notion.so/x/fe9df8c79660…?v=…`, clicking "Save Notion connection" calls `set_secret` with `{ key: "notion_token", value }` and stores `notionDbId` = the 32-hex id parsed from the URL; "Test connection" calls `notion_test` and shows "Connected · 100 projects".
- [ ] **Step 2: Run** `npx vitest run src/components/SettingsView.test.tsx` — FAIL.
- [ ] **Step 3: Implement**: nav item "Notion" (Connections group) with token (password field), database URL/ID, Save (FeedbackButton), Test connection, capability hint ("Read content, Update content, Read comments, Read user information without email"), and the **Update Notion status** switch. Downloads → "Saving": **Project staging folder** (PathBox + Choose via `pickFolder`) and **Auto-copy to drives** switch. `parseNotionId(input: string): string | null` (32 hex, dashes optional) lives in `src/lib/tauri/projects.ts`.
- [ ] **Step 4: Run** vitest — PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5: Commit** `feat(projects): Notion connection + staging/auto-copy settings`

---

### Task 3: External drives, compare/copy/verify/delete (Rust)

**Files:**
- Create: `src-tauri/src/extdrives.rs`
- Modify: `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml` (`sysinfo = "0.33"`; dev-dependency `tempfile = "3"`)

**Interfaces:**
- Produces:
  - `struct ExtDrive { name: String, path: String, total: u64, free: u64 }`; command `list_external_drives() -> Vec<ExtDrive>` — removable/external disks only (mac: mounts under `/Volumes` excluding the boot volume; Windows: non-system drive letters), name = volume label.
  - `pub fn drive_matches(volume: &str, tag: &str) -> bool` — trim + lowercase equality.
  - `enum DirCompare { Missing, Identical, Subset { missing_bytes: u64 }, Different { conflicts: Vec<String> } }` (serde tag `"kind"`, camelCase fields) and `pub fn compare_dirs(src: &Path, dst: &Path) -> Result<DirCompare, String>` — by relative path + size. Missing = dst absent. Identical = same file set, same sizes. Subset = every dst file exists in src with size ≤ src size and something is absent or shorter (shorter = interrupted copy, re-copied; `missing_bytes` counts those). Different = any dst file larger than its src twin, or present in dst but not src (`conflicts` = those relative paths).
  - `struct VerifyReport { ok: bool, missing: Vec<String>, size_mismatch: Vec<String> }`; `pub fn verify_copy(src: &Path, dst: &Path) -> VerifyReport`.
  - command `copy_project(job_id: String, src: String, dst: String) -> Result<VerifyReport, String>` (async, spawn_blocking): copies only files missing or shorter at dst (chunked, 8 MiB), emits event `project-copy-progress` `{ jobId, bytes, total, file }` ≤ 4/s, then returns `verify_copy`.
  - command `compare_project(src: String, dst: String) -> Result<DirCompare, String>`.
  - command `delete_dir_permanently(path: String) -> Result<(), String>` — refuses a path with < 2 components below a drive root or the drive root itself.
  - command `drive_project_folders(drive_path: String) -> Vec<{ client: String, couple: String, path: String }>` — two-level listing, hidden/system folders skipped.

- [ ] **Step 1: Failing tests** (tempfile dirs):

```rust
#[test] fn twin_names_never_cross_match() {
    assert!(drive_matches("Texas 2TB", " texas 2tb "));
    assert!(!drive_matches("Texas 2TB", "Texas 2 2"));
    assert!(!drive_matches("New York 4Tb", "New York"));
}
#[test] fn compare_classifies() { /* src a(10B), b(20B); dst empty → Missing; dst a(10),b(20) → Identical;
    dst a(10) only → Subset{missing_bytes:20}; dst a(11) → Different{conflicts:["a"]} */ }
#[test] fn interrupted_copy_resumes_and_verifies() { /* src a(1MiB), b(1MiB); dst a full, b truncated to 100B
    → verify_copy.ok == false, size_mismatch == ["b"]; copy_project_blocking(src,dst) copies only b; verify ok */ }
#[test] fn delete_refuses_drive_root() { /* delete_dir_guarded("/Volumes/Texas 2TB") → Err; "<tmp>/Client/Couple" → Ok */ }
```

(Expose `copy_project_blocking(src,&dst, on_progress: impl FnMut(u64,u64,&str)) -> Result<VerifyReport,String>` and `delete_dir_guarded(path,&[drive roots])` so tests don't need an AppHandle.)
- [ ] **Step 2: Run** `cargo test --lib extdrives` — FAIL.
- [ ] **Step 3: Implement** per Interfaces. Windows label/free via `sysinfo::Disks` (`name()`, `mount_point()`, `available_space()`, `total_space()`, `is_removable()`; on mac treat any `/Volumes/*` non-root mount as external).
- [ ] **Step 4: Run** `cargo test --lib extdrives` — PASS (4 tests); type-check any `#[cfg(windows)]` code with the Windows snippet command from Global Constraints → no errors.
- [ ] **Step 5: Commit** `feat(projects): external drives + verified resumable project copy`

---

### Task 4: Cloud-copy detection — Dropbox saved copy, Drive reader (Rust)

**Files:**
- Create: `src-tauri/src/cloudcopy.rs`
- Modify: `src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: `provider::fetch_token(conn, Kind::Dropbox|Kind::Drive, account_id)`, the app's connected account list (`accounts::list_accounts` internals).
- Produces:
  - `struct LinkMeta { name: String, shared_folder_id: Option<String>, is_folder: bool }`; command `dropbox_link_meta(url: String) -> Result<LinkMeta, String>` (`sharing/get_shared_link_metadata`, token borrowed from any connected `dropbox_*` account).
  - `struct SavedCopy { account_id: String, path: String }`; command `dropbox_find_saved(name: String, shared_folder_id: Option<String>) -> Result<Option<SavedCopy>, String>` — for each connected `dropbox_*` account: if `shared_folder_id` → `sharing/get_folder_metadata`, found when `path_lower` is set; else `files/get_metadata` on each of `dropbox_candidates(name)`.
  - `pub fn dropbox_candidates(name: &str) -> Vec<String>` → `["/<name>", "/<name> (1)", … "/<name> (5)"]`.
  - `struct DriveReader { account_id: String, name: String }`; command `drive_find_reader(folder_id: String) -> Result<Option<DriveReader>, String>` — first connected `drive_*` account whose `GET files/{id}?supportsAllDrives=true&fields=name,mimeType` returns a folder.
- [ ] **Step 1: Failing test:** `dropbox_candidates("Manny & Gwen")` == the six paths above, in order.
- [ ] **Step 2: Run** `cargo test --lib cloudcopy` — FAIL.
- [ ] **Step 3: Implement**; network errors per account are skipped (next account), not fatal.
- [ ] **Step 4: Run** `cargo test --lib cloudcopy` — PASS; `cargo check` clean.
- [ ] **Step 5: Commit** `feat(projects): detect Dropbox saved copies and Drive folder readers`

---

### Task 5: Name matching, sanitizing, link classification (TS)

**Files:**
- Create: `src/lib/projects/match.ts`, `src/lib/projects/links.ts`, `src/lib/projects/match.test.ts`, `src/lib/projects/links.test.ts`

**Interfaces:**
- Produces:
  - `normalizeName(s: string): string[]` — significant tokens: lowercase; `&`/`+` → "and"; strip bracketed text, dates/digits, punctuation, and filler words `wedding, of, the, raw, footage, final, data, day, video, films?, and`.
  - `matchStrength(notionName: string, folderName: string): "strong" | "partial" | "none"` — strong: every significant notion token present in folder tokens and ≥ 2 tokens (both partners); partial: ≥ 1 shared token; else none.
  - `safeFolderName(s: string): string` — replace `/ \ : * ? " < > |` with `-`, collapse spaces, trim trailing dots/spaces, max 120 chars, never empty (`"Untitled"`).
  - `type LinkKind = "dropbox" | "drive" | "wetransfer" | "mega" | "frameio" | "filemail" | "other"`; `classifyLink(url: string): LinkKind`; `driveFolderId(url: string): string | null` (`/folders/<id>`, `?id=<id>`, `/drive/u/N/folders/<id>`).
- [ ] **Step 1: Failing tests:**

```ts
expect(matchStrength("Wedding of Manny & Gwen RAW", "10.03 Manny and Gwen wedding raw")).toBe("strong");
expect(matchStrength("Khora & Mauricio", "Khora_Mauricio_2026")).toBe("strong");
expect(matchStrength("Sharin and Ahmed (Pakistani wedding)w", "Sharin & Ahmed")).toBe("strong");
expect(matchStrength("Khora & Mauricio", "Khora")).toBe("partial");
expect(matchStrength("Khora & Mauricio", "Lauren & Joseph")).toBe("none");
expect(safeFolderName('Jo/Ann: "Best" day?. ')).toBe("Jo-Ann- -Best- day-");
expect(classifyLink("https://www.dropbox.com/scl/fo/a?rlkey=x")).toBe("dropbox");
expect(classifyLink("https://we.tl/t-abc")).toBe("wetransfer");
expect(classifyLink("https://mega.nz/folder/x#k")).toBe("mega");
expect(driveFolderId("https://drive.google.com/drive/folders/1W3Hm9sqzJI_lQuhXkdtjfoFnHJyiZ-Nh?usp=drive_link")).toBe("1W3Hm9sqzJI_lQuhXkdtjfoFnHJyiZ-Nh");
```

(Adjust the `safeFolderName` expectation only if collapse-spaces makes it differ — the rule, not the literal, is binding.)
- [ ] **Step 2: Run** `npx vitest run src/lib/projects` — FAIL.
- [ ] **Step 3: Implement** the four functions.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(projects): name matching, folder sanitizing, link classification`

---

### Task 6: Pipeline rules + projects store

**Files:**
- Create: `src/lib/projects/pipeline.ts`, `src/lib/projects/pipeline.test.ts`, `src/store/projects.ts`

**Interfaces:**
- Consumes: Tasks 2 & 5; `useTransfers` (`queue`, `jobs`), `useHistory` (`items: HistoryEntry` with `dest`, `status`).
- Produces:
  - `type Stage = "idle" | "cloud-pending" | "downloading" | "downloaded" | "copying" | "on-drive" | "failed"`.
  - `interface SourceState { url: string; kind: LinkKind; dir: string; status: "todo" | "cloud-pending" | "queued" | "done" | "failed"; error?: string; dropbox?: { accountId: string; path: string } }`.
  - `interface LedgerEntry { pageId: string; client: string; couple: string; projectDir: string; sources: SourceState[]; drives: Record<string, { status: "copying" | "verified" | "failed"; path: string; error?: string }>; chosenDrives?: string[]; localRemoved?: boolean; notionNote?: string; confirmedMatches?: Record<string, string> }` — persisted under `projects_ledger_v1`.
  - `projectStage(e: LedgerEntry | undefined): Stage` — sources all `done` & no drives → downloaded; any drive copying → copying; every chosen drive verified → on-drive; any failed → failed; any cloud-pending → cloud-pending; any queued → downloading.
  - `allSourcesDone(e: LedgerEntry): boolean`.
  - `targetDrives(hardDrives: string[], connected: ExtDrive[]): { connected: ExtDrive[]; missing: string[] }` (uses `drive_matches` semantics in TS: trim+lowercase equality).
  - `copyDecision(cmp: DirCompare, freeBytes: number): { action: "skip" | "copy" | "finish" | "conflict" | "need-space"; needBytes: number }`.
  - `suggestDeletions(needBytes: number, onDrive: { pageId: string; progress: string; bytes: number; match: "strong" | "partial" | "none"; confirmed: boolean }[]): { pageIds: string[]; frees: number } | null` — only `progress` == success AND (strong OR confirmed), largest first until ≥ needBytes; null if it can't cover.
  - `canRemoveLocal(e: LedgerEntry): boolean` — every chosen drive `verified`.
  - Store `useProjects`: `{ projects: NotionProject[]; sources: Record<pageId, string[]>; loading; error; ledger: Record<string, LedgerEntry>; drives: ExtDrive[]; refresh(); refreshDrives(); startSource(p, url); addToDropbox(p, url); copyTo(p, driveNames: string[]); removeLocal(p); deleteFromDrive(drive, folderPath) }`. `refresh()` sets each project's sources = `rawLinks ∪ briefLinks ∪ notionCommentLinks(id, accountManagerIds)` (comment links fetched only for projects not in `success`/`Archived`), and `newSources(p): string[]` = sources not yet in the ledger for a project that already has ledger sources (drives the "New files" UI). plus a subscription that marks sources `done/failed` from history entries whose `dest` is under the source `dir`, then (if `notionWriteBack`) calls `notionSetProgress(pageId, "Not Downloaded", "Downloaded")` once `allSourcesDone`, and `("Downloaded","Copied")` once on-drive; a `Skipped` outcome stores `notionNote = "Status is <current> in Notion — not updated"`.
- [ ] **Step 1: Failing tests** in `pipeline.test.ts` covering each function, including:

```ts
expect(targetDrives(["Texas 2TB", "Texas 2 2", "Downloading PC 1"], [d("Texas 2TB"), d("Texas 2 2")]).connected.map(x=>x.name)).toEqual(["Texas 2TB","Texas 2 2"]);
expect(copyDecision({ kind: "Subset", missingBytes: 50 }, 10).action).toBe("need-space");
expect(copyDecision({ kind: "Identical" }, 0).action).toBe("skip");
expect(copyDecision({ kind: "Different", conflicts: ["a.mov"] }, 1e12).action).toBe("conflict");
expect(suggestDeletions(100, [{pageId:"a",progress:"delivered",bytes:500,match:"strong",confirmed:false},{pageId:"b",progress:"success",bytes:60,match:"partial",confirmed:false},{pageId:"c",progress:"Success",bytes:120,match:"strong",confirmed:false}])).toEqual({ pageIds: ["c"], frees: 120 });
expect(canRemoveLocal(entry({ chosenDrives: ["Texas 2TB","Texas 2 2"], drives: { "Texas 2TB": v(), "Texas 2 2": { status: "copying", path: "" } } }))).toBe(false);
```

- [ ] **Step 2: Run** `npx vitest run src/lib/projects/pipeline.test.ts` — FAIL.
- [ ] **Step 3: Implement** `pipeline.ts`, then `projects.ts` on top of it. `projectDir = <projectStaging || default download folder>/<safeFolderName(client)>/<safeFolderName(Notion Name)>`; each source `dir = projectDir/<safeFolderName(source name)>` where source name = Dropbox link meta name / Drive folder name / the downloader's own name for other links.
  - `startSource`: dropbox → use `source.dropbox` if detected else `addToDropbox`; drive → `drive_find_reader(driveFolderId(url))` → `downloadShortcutFolder(reader.accountId, reader.name, id, dir)`, none → `failed` "Not shared with your Drive accounts yet"; wetransfer/mega/frameio/filemail/other → `useTransfers.enqueueUrl(url, dir)`.
  - `addToDropbox`: `dropbox_link_meta` → `openInFileManager(url)` (existing command; `open`/`explorer` hand the URL to the default browser, so the active Chrome profile decides the account) → poll `dropbox_find_saved` every 4 s up to 10 min → on hit `enqueue(accountId, [{ path, name, isDir: true, size: 0, id: "" }], dir)`; timeout → `failed` "Not found in your connected Dropbox accounts".
  - `copyTo`: per drive `compare_project` → `copyDecision` → `copy_project` → record `verified/failed`; when `canRemoveLocal` and `autoCopy` → `delete_dir_permanently(projectDir)`, set `localRemoved`.
- [ ] **Step 4: Run** vitest (pipeline) — PASS; `tsc` clean.
- [ ] **Step 5: Commit** `feat(projects): pipeline rules + projects store with Notion write-back`

---

### Task 7: Projects screen

**Files:**
- Create: `src/components/projects/ProjectsView.tsx`, `src/components/projects/ProjectCard.tsx`, `src/components/projects/ProjectsView.test.tsx`
- Modify: `src/store/app.ts` (`| { kind: "projects" }`, `showProjects()`), `src/components/Sidebar.tsx` (NavRow "Projects", icon `Clapperboard`, after "Shared Links"), `src/components/AppShell.tsx` (route)

**Interfaces:**
- Consumes: `useProjects` (Task 6), `projectStage`, `classifyLink`.
- Produces: `ProjectsView` default export; `ProjectCard({ project, entry })`.

- [ ] **Step 1: Failing test** (`ProjectsView.test.tsx`, invoke mocked): with two projects (`progress` "Not Downloaded", dropbox link → Drive "Texas 2TB"; `progress` "success"), the default filter *Not downloaded* shows only the first; its card shows "Dropbox", "→ Texas 2TB" and an **Add to Dropbox** button; clicking it calls `dropbox_link_meta` then `open_in_file_manager` with the URL. A project whose ledger has one done source and whose `sources` gained a second link shows "New files from <Account Manager name>" with a Download action. A project with no `Raw Data` shows "Download link is missing in Notion" and no action button.
- [ ] **Step 2: Run** `npx vitest run src/components/projects` — FAIL.
- [ ] **Step 3: Implement**: header (title, filter `.seg` Not downloaded · In FDM · All, search, Refresh, Auto-copy switch mirroring the setting), list of `ProjectCard`s — couple · client, per-source link-type chips, size, target drives with connected dots, Notion status chip, FDM stage, `notionNote`, and the next action (Add to Dropbox / Download / Copy to <drive> / progress bar / ✓ On <drive>), and a "New files from <name>" row per entry of `newSources(p)` (name = `accountManagerNames[0]`, from the `people` objects Notion returns with the Read-user-information capability; fallback "the account manager"). Empty states: not connected → button to Settings → Notion; no projects → "Nothing to download". Uses `FeedbackButton` for actions.
- [ ] **Step 4: Run** vitest — PASS; open dev preview, confirm screen renders with the preview mock (add `notion_list_projects`, `list_external_drives`, `dropbox_link_meta`, `dropbox_find_saved` cases to `src/dev/preview-mock.ts` returning 4 realistic projects and 2 drives).
- [ ] **Step 5: Commit** `feat(projects): Projects screen`

---

### Task 8: Copy flow — drive picker, space & duplicate prompts, auto-copy

**Files:**
- Create: `src/components/projects/DrivePickDialog.tsx`, `src/components/projects/DrivePickDialog.test.tsx`
- Modify: `src/components/projects/ProjectCard.tsx`, `src/store/projects.ts`

**Interfaces:**
- Consumes: `targetDrives`, `copyDecision`, `suggestDeletions`, `useProjects.copyTo/deleteFromDrive`.
- Produces: `DrivePickDialog({ project, onClose })` — shows connected target drives as checkboxes (all unchecked when > 1; the single one pre-checked), per-drive free space, and after compare: Identical → "Already on Texas 2TB" (skip), Subset → "Finish copy", Different → conflict list + "Stop" (no overwrite option), need-space → suggestion list from `suggestDeletions` with sizes and a "Delete these and copy" confirm (permanent-delete copy text), or "Not enough space even after deleting Success projects".
- [ ] **Step 1: Failing tests:** two connected twins → both unchecked and Copy disabled until one is checked; checking both and Copy calls `copy_project` twice; a need-space compare with one success+strong project shows it with its size and the confirm text contains "permanently"; a Different compare shows the conflicting file names and offers no overwrite.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**; auto-copy (store subscription): when a project becomes `downloaded` and `targetDrives` yields exactly one connected drive and `copyDecision` is `copy`/`finish`, run `copyTo` without UI; any other outcome (several drives, conflict, need-space) sets the card's next action to open `DrivePickDialog` — never deletes automatically. Copy progress shows on the card from `project-copy-progress` events.
- [ ] **Step 4: Run** vitest — PASS; `tsc` clean.
- [ ] **Step 5: Commit** `feat(projects): copy flow with twin-drive picker, space and duplicate checks`

---

### Task 9: Drives panel — usage, Safe to delete, confirmed delete

**Files:**
- Create: `src/components/projects/DrivesPanel.tsx`, `src/components/projects/DrivesPanel.test.tsx`
- Modify: `src/components/projects/ProjectsView.tsx` (panel below the header or as a "Drives" tab in the filter seg)

**Interfaces:**
- Consumes: `list_external_drives`, `drive_project_folders`, `matchStrength`, `useProjects.projects/ledger/deleteFromDrive`, `local_folder_size` (existing) for folder sizes on demand.
- Produces: `DrivesPanel()`.
- [ ] **Step 1: Failing tests:** a drive with folders `Sharp Films/Manny and Gwen 10.03` (Notion "Wedding of Manny & Gwen RAW", progress success) and `Sharp Films/Khora` (Notion "Khora & Mauricio", success, partial) and `Misc/Old stuff` (no match): Safe to delete lists only Manny & Gwen; Khora appears under "Confirm match" with an "Is this Khora & Mauricio?" button and becomes deletable after confirming; Old stuff is under "Unknown" with no delete action; the delete confirm dialog names project, drive and size and says the delete is permanent.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** per Interfaces; confirmations persist in `LedgerEntry.confirmedMatches`.
- [ ] **Step 4: Run** vitest — PASS.
- [ ] **Step 5: Commit** `feat(projects): drives panel with Success-only safe-to-delete`

---

### Task 10: Integration pass

**Files:**
- Modify: whatever the checks below surface.

- [ ] **Step 1: Full checks:** `npx tsc --noEmit -p .`, `npx vitest run`, `cd src-tauri && cargo test --lib && cargo check`, `npx vite build` — all pass, no new cargo warnings.
- [ ] **Step 2: Windows type-check:** snippet-compile the `#[cfg(windows)]` parts of `extdrives.rs` for `x86_64-pc-windows-msvc` — no errors.
- [ ] **Step 3: Live smoke (`npm run tauri dev` on the Mac):** with a real read+update Notion token and a USB drive renamed to an existing Hard Drive value: project list loads; Add to Dropbox opens Chrome and detects the saved copy; download lands in staging; Notion progress flips Not Downloaded → Downloaded; Copy to drive verifies; Notion flips Downloaded → Copied; local copy is removed; Drives panel lists a `success` project as Safe to delete and the confirmed delete frees space (Finder shows the new free space).
- [ ] **Step 4: Commit** `chore(projects): integration fixes` (only if Step 1–3 changed anything).
