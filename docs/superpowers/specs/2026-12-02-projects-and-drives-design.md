# Projects & Drives — Notion-driven download → external-drive pipeline

Status: draft for approval · 2026-12-02

## Intent and why

A downloader works through wedding-film projects tracked in a Notion database.
Today, for every project, he:

1. checks Notion for projects not yet downloaded,
2. works out where the footage lives (client's Google Drive share, a Dropbox
   link, WeTransfer / MEGA / other links),
3. for Dropbox: opens the link in Chrome and "Add to my Dropbox" first (so the
   studio keeps a **cloud copy** even if the client deletes theirs), then
   downloads it with FDM,
4. downloads to the computer's **local disk** first,
5. copies the project to the **external drive** named in Notion's *Hard Drive*
   tag, deletes the local copy, and hands the drive to an editor,
6. when the project reaches **Success** in Notion, deletes it from the external
   drive to free space.

Steps 1, 3 and 5–6 are manual, error-prone and slow (finding projects, picking
the right drive, checking space, spotting what's safe to delete). This feature
moves the whole loop into FDM: a **Projects** screen fed by Notion, one-click
download per link type, one-click (or automatic) copy to the right drive with
verification, and a clear, Success-only "safe to delete" signal per drive.

## Goals

- List Notion projects in FDM with their link type, size, target drive and live
  Notion status; filter to *Not downloaded*.
- Start a project's download from its card, landing in `<staging>/<Client>/<Couple>`.
  - **Dropbox (B1):** "Add to Dropbox" opens the link in the system browser;
    the user clicks Dropbox's own *Add to my Dropbox*; FDM detects the copy in
    any connected Dropbox account and downloads from it.
  - **Google Drive:** locate the client's shared folder in the connected Drive
    accounts by couple/client name and download it.
  - **WeTransfer / MEGA / other:** use FDM's existing native downloaders.
- Copy a downloaded project to the external drive whose **volume name equals
  Notion's Hard Drive value**, at `<Drive>/<Client>/<Couple>`, then verify.
  One click by default; an **Auto-copy** toggle runs it automatically.
- Before any copy: duplicate check and free-space check (see rules below).
- After a **verified** copy, remove the local staging copy.
- Per drive: show free space, the projects on it, each one's Notion status, and
  group **Success** projects as *Safe to delete*. Deleting is user-confirmed.

## Non-goals

- Writing anything to Notion other than the two `progress` transitions in
  *Notion status updates* below (no comments, no other properties, no new
  pages).
- Any dependency on the BDM portal. This feature reads Notion directly.
- Calling a Dropbox API to "join" a shared link — none exists (see Approaches).
- Editor hand-off tracking (who has which drive).

## Anti-goals (failure even if it "works")

- **FDM deleting footage on its own.** No path — auto-copy included — may delete
  from an external drive without an explicit user confirmation.
- Removing the local copy before the drive copy is **verified**.
- Overwriting footage on a drive silently (duplicate with different contents).
- Treating any status other than exactly **Success** as safe to delete.
- The Notion token being baked into the app, the repo, releases or update files.

## Constraints

- **Notion token:** entered per machine in Settings, stored in the OS keychain
  via the existing secrets store (like the Google/Dropbox/BDM keys). The user
  creates a Notion integration (capabilities in Settings below) and shares it
  with the **Edit** database *and* the **Clients** database (client name is a
  relation).
- **Notion schema** — verified 2026-12-02 against the live database
  **"🧑🏻‍💻 Edit"** (Production - Wedits; data source
  `collection://fe9df8c7-9660-4245-a808-72b4e8a159d3`):
  - `Name` (title) — the project; messy in practice ("Wedding of Manny & Gwen
    RAW", "Sharin and Ahmed (Pakistani wedding)w").
  - `Raw Data` (text) — **often several links** (e.g. two Dropbox links, one a
    sub-folder deep link), separated by line breaks; rich text with hrefs.
  - `Brief ` (text, note trailing space) — instructions; may also contain links.
  - `Clients` (relation → `collection://690f04b8-5d8d-49a1-9d81-2ae1bbcd7d59`)
    — the client name is that page's title.
  - `Account Manager` (person) and `assignee` (person = the editor).
  - `progress` (status) — the team's live workflow field. Options: to-do
    *Copied, Unsatifactory, Not Downloaded, Downloading, copying, Downloaded,
    on Hold*; in-progress *In Progress, In Revision*; complete *Lost,
    Transfered, first done, done, Reviewed, approved, delivered, success,
    Archived*. A separate `Status` select also has a "Success" value — **it is
    ignored**.
  - `Hard Drive` (**multi-select**) — drive names ("Texas 2TB", "Texas 2 2",
    "New York 4Tb", …) mixed with non-drive values ("Downloading PC 1",
    "extreme pro", "New York", even a pasted URL).
  - `Size in Gbs` (text), `Date ` (date).
- **Meaning of the end states (from the user):** *delivered* = the account
  manager delivered the edit to the client; *success* = the client is happy,
  paid, and there are no more revisions.
- **Drive identity:** the external drive's volume name equals a Notion *Hard
  Drive* value (case-insensitive, trimmed). No registration step. Hard Drive
  values that don't match any connected volume are ignored as drive targets.
- **Twin drives.** Drives come in pairs with near-identical names ("Texas 2TB"
  and "Texas 2 2" are two different 2 TB drives). A project may list both.
- **Safe to delete:** Notion `progress` is exactly `success`
  (case-insensitive). *delivered*, *Archived* and everything else = keep.
- **One downloader machine, FDM only.** BDM is not linked to this workflow and
  no other machine downloads projects, so the local ledger is the single source
  of "already downloaded" — no cross-machine lock needed. (The existing BDM
  Sync agent stays off.)
- **Follow-up links.** Clients mostly send one link, but songs or missing
  footage arrive later. Account managers post them as **page comments** and
  sometimes in **Brief**; editors post final-render links that must be
  **ignored**. Roles come from the card itself: the `Account Manager` person
  field (follow-ups) and `assignee` (editor). No name lists to maintain.
- **Platforms:** macOS (external volumes under `/Volumes`) and Windows (drive
  letters; match by volume label). Windows Rust can only be validated in CI —
  `cfg`-gate platform code and type-check snippets for
  `x86_64-pc-windows-msvc` as done for `localfs.rs`.
- **Deleting from external drives must actually free space.** Moving to the OS
  Trash on an external volume (macOS `.Trashes`, Windows `$RECYCLE.BIN`) does
  not free the drive; a confirmed delete is a permanent delete. The confirm
  dialog must say so.

## Approaches considered

**Where project data comes from**
- *Through BDM* — `GET /api/download-projects` (API key FDM already has) returns
  every synced Notion project incl. `target_drive`. Rejected: BDM collapses
  `Downloaded / In Progress / Delivered / Success` into one `completed` value, so
  "safe to delete" can't be derived; data is only as fresh as BDM's sync; ties
  FDM to the portal's release cycle.
- **Notion directly (chosen)** — token per machine (read + the two status writes); live status; no
  BDM dependency.

**Getting the Dropbox cloud copy** (verified against `dropbox/dropbox-api-spec`)
- *A — download straight from the link* (FDM already supports Dropbox links):
  no cloud copy → rejected; the cloud copy is the point.
- **B1 — user clicks Dropbox's own "Add to my Dropbox" in the browser, FDM does
  the rest (chosen).** `sharing/mount_folder` only works "after they have been
  added as a member", so a human click is unavoidable; FDM opens the link in the
  system browser (whichever Chrome profile is active decides the target
  account) and watches every connected Dropbox account until the folder appears.
- *B2 — per-file `files/save_url` server-side copy:* fully automatic but each
  file must transfer "within 15 minutes" → fails on large RAW/BRAW files.
  Not used.
- *C — A by default + optional Save to Dropbox:* rejected in favour of always
  keeping the cloud copy.

## Design (decided parts)

### Settings → Connections → Notion
- Fields: integration token (secret, keychain), Projects database URL or ID,
  Integration capabilities: **Read content, Update content, Read comments, Read
  user information without email** (to match comment authors to the card's
  Account Manager). No insert capability. Notion can't scope "Update content"
  to one property, so the narrowing is enforced in FDM (below).
- **Update Notion status** switch (default on): lets FDM write the two
  `progress` transitions; off = FDM is read-only.
  (Clients DB is discovered from the relation property.) "Test connection"
  shows the number of projects read or a clear error (e.g. not shared with the
  integration).
- Settings → Downloads gains **Project staging folder** (local root for
  `<Client>/<Couple>`; defaults to the default download folder) and the
  **Auto-copy to drives** toggle (default off).

### Projects screen (new sidebar entry)
Lists Notion projects (filters: *Not downloaded* · *In FDM* · *All*; search).
Each card: couple · client, link type, size, target drive (with a "connected"
dot), Notion status, FDM stage, and the next action.

```
Projects                       [Not downloaded ▾] [Refresh]   Auto-copy ○
Khora & Mauricio · Sharp Films   Dropbox    212 GB → Drive 7  [Add to Dropbox]
Lauren & Joseph  · Rafay Films   Drive       98 GB → Drive 3  [Download]
Gillian & Scott  · Sharp Films   WeTransfer  40 GB → Drive 7  [Download]
Marcus & Aleska                  ⬇ 62% · 1.2 GB/s  → Drive 5
Robert & Victoria                Downloaded         → Drive 5  [Copy to Drive 5]
```

Incomplete Notion rows (no link / no client) show the reason and no action.

### FDM project ledger (local)
FDM keeps its own record per Notion page id (app data, JSON): stage
(`idle → cloud-copy-pending → downloading → downloaded → copying → on-drive ✓`,
plus `failed` with reason), local path, drive name + drive path, verified-at,
the Dropbox account/shared-folder used. Shown beside the Notion status so a
project is never downloaded twice, including the stages Notion doesn't track (copying, partial, verified).

### Per link type
- **Dropbox (B1):** `get_shared_link_metadata` on the link (borrowing any
  connected Dropbox token) gives name + `shared_folder_id` (if any). "Add to
  Dropbox" opens the URL in the system browser and starts watching **all
  connected Dropbox accounts**: a mounted shared folder is matched by
  `shared_folder_id`; a "Save to Dropbox" copy of a plain link is matched by
  name at the account root (incl. Dropbox's " (1)" suffixes). On detection the
  download starts from that account into staging. If nothing appears after a
  while: "Not found in your connected Dropbox accounts" + Check again + hint to
  connect that account.
- **Google Drive:** `Raw Data` holds the client's Drive folder link. Take the
  folder **ID** from the URL and download that folder ID-native through
  whichever connected Drive account can read it (the share appears there
  automatically — no studio cloud-copy step for Drive, by design). Only if the
  link has no usable ID: fall back to name search (`locate.rs`), always as a
  pick-list; a match on the client name alone is never accepted (it is
  usually the client's whole folder of weddings). None readable → "Not shared
  with your Drive accounts yet" + Check again.
- **WeTransfer / MEGA / other supported links:** existing native engines.
  Unsupported link → open in browser + manual.

### Notion status updates (the only writes)
FDM writes **only** the `progress` property, and only these transitions:
- **Not Downloaded → Downloaded** — when every source of the project has
  finished downloading to staging.
- **Downloaded → Copied** — when the project has a verified copy on every drive
  the user chose.

Guard: before writing, FDM re-reads the page and writes only if `progress` is
still exactly the expected "from" value; otherwise it leaves Notion alone and
shows "Status changed in Notion (On Hold) — not updated" on the card. Writes
are retried on network errors; a failed write never blocks the download/copy.

### Sources (several per project)
- A project's **sources** are: every link in `Raw Data`, links in `Brief`, and
  links in page comments **authored by that card's `Account Manager`**.
  Comment links by the `assignee` (editor) or anyone else, the `Reference`
  property and `Final Delivery` are ignored. Each source is downloaded with the
  engine for its link type (a Dropbox sub-folder deep link downloads just that
  sub-folder).
- FDM re-reads a project's sources on refresh. A new source on an already
  downloaded / on-drive project shows **New files from <manager>** with a
  Download action; it downloads into the same `<Client>/<Couple>` (sub-folder
  per extra source) and is then copied to the same drive the same way.
- A project counts as *downloaded* when every known source is done.

### Name matching (Notion ↔ folders)
Notion names are clean ("Khora & Mauricio"); client-uploaded folders often add
dates, numbers and separators ("10.03 Khora and Mauricio wedding raw"). Matching
uses a normalised comparison: lowercase; `&`/`+` → "and"; strip punctuation,
dates, digits and filler words (wedding, raw, footage, final, …); then compare
the names' significant tokens (both partners' names present = strong match).
- **Strong** match → used automatically.
- **Partial / ambiguous** (one partner's name, or several candidates) → shown
  as "Is this Khora & Mauricio?" for one-click confirm; the confirmation is
  remembered in the ledger.
- **Safe to delete requires a strong or confirmed match** — an uncertain match
  is never offered for deletion.
- When FDM itself copies a project, the drive folder is named exactly
  `<Client>/<Couple>` from Notion, and a downloaded share lands **inside** it
  under its original folder name (`<Couple>/<original share name>/…`), so the
  client's own structure is preserved.

### Copy to drive
- Destination `<Drive>/<Client>/<Couple>`; drive found by volume name.
- **Which drive:** among the card's Hard Drive values, the ones that are
  connected volumes. One → copy there. **Several connected → FDM asks which**
  (check-boxes; picking several copies to each). With Auto-copy on, a project
  whose target is ambiguous waits for that choice rather than guessing. A
  listed drive that isn't connected → "Waiting for Texas 2 2".
- **Duplicate check** (before copy): destination missing → copy. Exists and
  identical (same relative file list and sizes) → mark *on-drive ✓*, skip.
  Exists and a strict subset (partial) → offer **Finish copy** (copy only the
  missing/short files). Exists and different → stop and ask; never overwrite.
- **Space check** (before copy): needed = bytes still to copy; if it exceeds
  free space, list this drive's **Success** projects with sizes ("Drive 7 needs
  180 GB more — these 3 Success projects free 240 GB") and offer delete
  (confirmed). Auto-copy waits for the confirmation; it never deletes.
- **Verify:** after copying, every file exists on the drive with the same size.
  Only then: stage *on-drive ✓*, and — once **every** chosen drive has a
  verified copy — the local staging copy is **permanently deleted** (not moved to Trash — Trash wouldn't free the disk) — automatically
  when Auto-copy is on, via a **Remove local copy** button when it's off. A
  failed or partial verify keeps the local copy and shows what's wrong; the
  local delete is never reachable without a passed verify.
- Drive not connected → card shows "Waiting for Drive 7"; with Auto-copy on,
  the copy starts when the drive appears.

### Drives view
Per connected external drive: name, free/total, projects found on it (folders
`<Client>/<Couple>` matched to Notion projects), each with Notion status;
**Success** projects grouped as *Safe to delete* with a total. Projects on the
drive that don't match any Notion project are listed as *Unknown* and never
suggested for deletion.

### Deleting
Always explicit: a confirm dialog names the project, drive, size, and states
it's permanent and frees space immediately. Only *Success* projects get the
delete action from FDM's suggestions.

## Left to the builder

- Polling cadences (Notion refresh, Dropbox detection, drive presence).
- Notion pagination/rate-limit handling and caching.
- Copy engine internals (buffer sizes, parallelism, resume granularity) — reuse
  existing transfer/progress infrastructure where it fits; show copy progress
  in Transfers.
- How the drive list is obtained (extend `local_places` volumes vs a new
  command) and drive-presence events.
- Exact visual design within the app's v3 design system.
