# Project sync (one stage model) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every project on the Projects page shows one stage and at most one button, worked out from Notion, the drives, FDM's transfers and reviews together.

**Architecture:** One pure function, `projectState`, replaces `stepOf`/`nextAction` as the decider: Notion status sets the lifecycle stage; drive presence and the ledger only refine it (on the drive suppresses Download; a failed ledger entry becomes a note, not the button). Reviews and uploads are matched to projects by pure helpers and shown on rows and in a detail timeline. The store adds a 2-minute quick sync and keeps finished cards 30 days.

**Tech Stack:** React 19 + TypeScript + Zustand, Vitest (jsdom). No Rust changes.

**Spec:** docs/superpowers/specs/2026-12-18-project-sync-design.md

## Global Constraints

- No new automatic Notion status changes. Existing writes only: Not Downloaded → Downloaded → Copied (guarded), and what the user picks when sending a review.
- Notion status is matched case-insensitively and trimmed (`"Approved "` = `approved`).
- Stage names shown to the user: To download, In FDM, On drive, With the editor, Needs review, In revision, Approved, Finished.
- Status → stage: `not downloaded` → download; `downloaded`/`copied`/`copying` → on drive; `done`/`first done` → review; `in revision` → revision; `approved` → approved; `delivered`/`success` → finished; anything else (In Progress, Editing, on Hold, unknown) → editor.
- Finished cards (delivered, success) stay visible 30 days after their last edit.
- Quick sync every 120 s while the window is visible, and on window focus; skip a tick while a sync runs.
- Interface-only: ships as instant updates (api stays 3).
- Copy rules: plain English, no em dashes in UI strings, no arrow glyphs added.

## Review Focus

1. A card whose status FDM doesn't know (custom status) → With the editor, never To download.
2. Footage found on the card's drive while Notion still says Not Downloaded (someone copied by hand) → On drive, no Download, and no automatic Notion write.
3. An approved or delivered card with a failed/interrupted ledger entry → stage from Notion, the failure only as a note with Retry; no Download as the row's main button.
4. The card's drive is unplugged (presence offline) on an approved card → Approved, no Download.
5. A Notion status with odd spacing or capitals (`" APPROVED"`) → the same stage as `approved`.

Each line has its test in Task 1 or Task 2.

---

### Task 1: The stage model

**Files:**
- Create: `src/lib/projects/state.ts`, `src/lib/projects/state.test.ts`
- Modify: `src/lib/projects/flow.ts` (keep `presenceOf`, `nextAction` stays as the in-FDM sub-decider and is called by `projectState`; `stepOf` becomes a thin wrapper returning `projectState(...).stage` mapped for old callers until Task 4 removes them)

**Interfaces:**
- Produces:
  - `type Stage = "download" | "fdm" | "on-drive" | "editor" | "review" | "revision" | "approved" | "finished"`
  - `stageOfStatus(progress: string): Stage` (status mapping only, per Global Constraints)
  - `interface ProjectState { stage: Stage; action: Action; note?: { kind: "failed" | "late-link"; text: string; retry?: string[] } }`
  - `projectState(p: NotionProject, entry: LedgerEntry | undefined, sources: string[], drives: ExtDrive[], presence: Presence[], opts?: { commentsKnown?: boolean }): ProjectState`
- Rules `projectState` must follow, in order:
  1. Ledger busy (`projectStage` is `cloud-pending`, `downloading` or `copying`) → stage `fdm`, action from `nextAction` (busy).
  2. `s = stageOfStatus(p.progress)`. If `s` is `editor | review | revision | approved | finished` → that stage, action `none`; if the ledger has failed/todo sources, `note = { kind: "failed", text: "Last download didn't finish", retry: urls }`.
  3. Any presence `on` → stage `on-drive`, action `{ kind: "on-drive", label: "On <drive>" }` (even when Notion says Not Downloaded).
  4. `s === "on-drive"` (Downloaded/Copied) → stage `on-drive`, action from `nextAction` (copy / choose / connect / on-drive).
  5. Active ledger entry → stage `fdm`, action from `nextAction`.
  6. Otherwise → stage `download`, action from `nextAction`.

- [ ] **Step 1: Write the failing tests** in `state.test.ts`, one `it` per rule and Review Focus line. Assertions (names abbreviated):
  - `stageOfStatus("Not Downloaded")` → `"download"`; `(" APPROVED")` → `"approved"`; `("First done")` → `"review"`; `("In Revision")` → `"revision"`; `("delivered")`, `("success")` → `"finished"`; `("Downloaded")`, `("copied")` → `"on-drive"`; `("Editing")`, `("Waiting on client")` → `"editor"`.
  - approved card + ledger entry with a `failed` source → `{ stage: "approved", action.kind: "none", note.kind: "failed" }`.
  - Not Downloaded card + presence `[{ drive: "Atlas 2TB", state: "on" }]`, no entry → `{ stage: "on-drive", action.kind: "on-drive", action.label: "On Atlas 2TB" }`.
  - approved card + presence `offline` + sources → `action.kind === "none"`.
  - approved card + ledger `copying` drive → `stage: "fdm"`, `action.kind: "busy"`.
  - Not Downloaded, no entry, Dropbox source → `stage: "download"`, `action.kind: "dropbox"`.
- [ ] **Step 2: Run** `npx vitest run src/lib/projects/state.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `state.ts` per the rules; status sets as constants.
- [ ] **Step 4: Run** the test file and `npx vitest run src/lib/projects` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(projects): one stage model from Notion, drives and FDM`.

### Task 2: A skipped link no longer blocks "on drive"

**Files:**
- Modify: `src/lib/projects/pipeline.ts` (`driveCurrent`, ~line 93)
- Test: `src/lib/projects/pipeline.test.ts`

- [ ] **Step 1: Failing test** `"a drive is current when it holds every source except skipped ones"`: entry with sources `[a: done, b: skipped]`, chosen `["Atlas"]`, drive `{ status: "verified", covered: [a] }` → `projectStage(entry) === "on-drive"` and `canRemoveLocal(entry) === true`.
- [ ] **Step 2: Run** `npx vitest run src/lib/projects/pipeline.test.ts` — Expected: FAIL (`"downloaded"`).
- [ ] **Step 3: Implement**: in `driveCurrent`, check only sources whose status isn't `skipped`.
- [ ] **Step 4: Run** — Expected: PASS, and all of `src/lib/projects` passes.
- [ ] **Step 5: Commit** `fix(projects): a skipped link no longer stops a project counting as on the drive`.

### Task 3: Reviews and uploads matched to projects

**Files:**
- Create: `src/lib/projects/activity.ts`, `src/lib/projects/activity.test.ts`

**Interfaces:**
- Consumes: `matchProjects` from `review-match.ts`; `FileReview` from `store/review.ts`; `HistoryEntry` from `store/history.ts`.
- Produces:
  - `interface ReviewEvent { kind: "revisions" | "approved"; at: number; file: string; accountId: string; path: string }`
  - `lastReview(projectId: string, byFile: Record<string, FileReview>): ReviewEvent | null` (the latest `sent` among files linked to the project; key format `accountId|path`)
  - `interface RenderUpload { name: string; accountId: string; path: string; at: number; size: number }`
  - `uploadsFor(p: NotionProject, uploads: HistoryEntry[], all: NotionProject[]): RenderUpload[]` (successful video uploads whose `dest/name` has `p` as the top `matchProjects` result with score ≥ 100; newest first)

- [ ] **Step 1: Failing tests**: two files linked to `p1`, sent at 1000 (revisions) and 2000 (approved) → `lastReview("p1", …)` is the approved one; nothing linked → `null`. Upload `Backup/Lumen/render/VADA & CORIN HLF FINAL.mp4` with projects `[Vada & Corin, Vada & Remy]` → `uploadsFor(Vada & Corin)` has it, `uploadsFor(Vada & Remy)` doesn't; a `.pdf` upload or a failed one → not included.
- [ ] **Step 2: Run** `npx vitest run src/lib/projects/activity.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** in `activity.ts`. HistoryEntry `at` field: use whatever finish-time field `recordUpload` stores (read `store/history.ts`).
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(projects): match reviews and uploaded renders to their projects`.

### Task 4: Projects page on the new stages

**Files:**
- Modify: `src/components/projects/model.ts` (Row carries `state: ProjectState`; `STEPS` → eight sections in stage order; quiet: editor, approved, finished), `ProjectsView.tsx`, `ProjectRow.tsx`, `ActionButton.tsx` (unchanged API, fed `state.action`), `StepStrip.tsx`, `ProjectDetail.tsx` (late links: Download shown as a small secondary "Download new link" only when stage is download/fdm/on-drive; otherwise "New link from <author>" with an Open button), `ProjectsOverview.tsx` if it counts steps.
- Test: `src/components/projects/ProjectsView.test.tsx`

**Interfaces:**
- Consumes: Task 1 `projectState`, Task 3 `lastReview`, `uploadsFor`.
- `buildRows(projects, ledger, success, ctx: { drives; scans; clients; sources; commentsKnown; byFile; uploads })` computes `state` per row; orphan rows keep `orphanStatus` but take stage from `stageOfStatus(card.progress)` when the card is known.
- Row shows under the client line, when present: the last review (`"Approved 2 h ago"`, `"Revisions sent yesterday"`) and, for review stage, the latest upload with a **Review** button (`usePreview.getState().open(accountId, target, [target], "review")`).
- Failed note: small text `"Last download didn't finish"` + `Retry` link calling the existing retry path, only rendered in the detail panel and as a muted line on the row.

- [ ] **Step 1: Failing tests** in `ProjectsView.test.tsx`: an `approved` card whose ledger source failed renders under "Approved" with no button named `Download`/`Add to Dropbox`; a Not Downloaded card with a scan placing the couple on its drive renders under "On drive" with text `On Atlas 2TB` and no Download; a `First done` card with a matching upload shows a `Review` button.
- [ ] **Step 2: Run** `npx vitest run src/components/projects` — Expected: FAIL.
- [ ] **Step 3: Implement** the model/UI changes; remove `stepOf` callers (delete `stepOf` and `Step` from `flow.ts` once unused).
- [ ] **Step 4: Run** `npx tsc --noEmit && npx vitest run` — Expected: all pass (update older tests that asserted the four-step layout to the new sections, keeping their intent).
- [ ] **Step 5: Commit** `feat(projects): rows show the project's real stage, last review and uploaded render`.

### Task 5: Live sync and finished cards

**Files:**
- Modify: `src/store/projects.ts` (timer + `noteProgress`), `src/lib/projects/cache.ts` (`finishedRecent`), `src/components/ReviewNotion.tsx` (`showProgress` → `useProjects.getState().noteProgress`), `src/components/AppShell.tsx` (start the timer)
- Test: `src/lib/projects/cache.test.ts`, `src/store/projects.test.ts` (or nearest existing store test)

**Interfaces:**
- Produces:
  - `finishedRecent(cache: ProjectsCache, now: number, days = 30): NotionProject[]` — success + hidden cards with status delivered/success and `lastEdited` within `days`, newest first.
  - `noteProgress(id: string, progress: string): void` on the store — updates `projects` and the persisted cache through `applyDelta`, so a sync doesn't flip it back.
  - `startProjectsPolling(): () => void` — every 120 s if `document.visibilityState === "visible"` and Notion is set up and no sync is running, `sync()` (quick); also on `window` focus; returns a stop function.
- [ ] **Step 1: Failing tests**: `finishedRecent` keeps a delivered card edited 10 days ago and drops one 40 days ago; `noteProgress("p1","approved")` changes the cached card's progress (read back with the cache loader); with fake timers, `startProjectsPolling` calls `sync` after 120 s when visible and not when hidden.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**; the Finished section in `buildRows` input comes from `finishedRecent`.
- [ ] **Step 4: Run** `npx tsc --noEmit && npx vitest run` — Expected: all pass.
- [ ] **Step 5: Commit** `feat(projects): projects stay in step with Notion every two minutes; finished work stays 30 days`.

### Task 6: The project timeline

**Files:**
- Create: `src/lib/projects/timeline.ts`, `src/lib/projects/timeline.test.ts`
- Modify: `src/components/projects/ProjectDetail.tsx` (replace the existing step list section with the timeline; keep its CSS classes `proj-timeline`)

**Interfaces:**
- Produces: `interface TimelineEvent { at: number | null; text: string; from: "Notion" | "FDM" | "Drive" | "Review" }` and `timelineFor(p, entry, presence, review: ReviewEvent | null, uploads: RenderUpload[]): TimelineEvent[]` in time order, undated facts (current Notion status, on drive) last.
- Events: card created (`p.createdTime` if present), downloaded (ledger sources done), copied to `<drive>` (ledger drive verified), on `<drive>` (presence on), render uploaded (`uploads`), revisions sent / approved (`review`), current Notion status.
- [ ] **Step 1: Failing test**: a project with a done ledger, a verified Atlas copy, an upload at t=3 and an approval at t=4 → texts in order `["Downloaded", "Copied to Atlas 2TB", "Render uploaded: VADA & CORIN HLF FINAL.mp4", "Approved", "Notion: approved"]` with matching `from`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** all tests — PASS.
- [ ] **Step 5: Commit** `feat(projects): a timeline of the project from Notion, FDM, the drive and reviews`.

### Task 7: Check it in the browser build

- [ ] Run the dev UI (`fdm-ui` preview), open Projects with mock data, screenshot each section, the detail timeline, and a row with a review event; confirm no Download on approved/on-drive rows.
- [ ] `npx tsc --noEmit && npx vitest run` — all pass. Commit any fixes.
