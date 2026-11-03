# FDM — Footage Download Manager

**FDM is a desktop download manager built for people who move large video footage.**
Connect your clouds once, browse everything in one place, and pull huge RAW assets
(SLOG/CLOG, ProRes, R3D, 300–500 GB+) straight to an external drive — fast, resumable,
and without juggling browser tabs.

It handles the whole mess editors and producers deal with: files shared into your
**Google Drive** or **Dropbox**, bare **share links** (WeTransfer, Filemail, Frame.io,
MEGA), **torrents**, and **video URLs** (YouTube and friends) — all in one queue, with
live progress, previews, and timestamped review notes.

Built with **Tauri 2** (Rust core) + **React / TypeScript / Tailwind**. Runs on
**Windows** and **macOS**, with built-in auto-update.

---

## What FDM does

### Connect your clouds
- **Google Drive** and **Dropbox**, as many accounts as you like — each becomes its own
  profile. Browse **My Drive**, **Shared with me**, and **Shared Drives / Team Drives**.
- **Multi-account** switching: keep "Client A", "Client B", and your own drive side by side.
- Uses **your own OAuth credentials** (your dedicated API quota = consistent speed, no
  shared-client throttling). Entered once in Settings; tokens live in the OS keychain.

### Browse like a file manager
- Folder view with **list or grid**, columns, sorting, and per-file sizes.
- **Multi-select** files and folders; the bar shows the total selected size.
- **Index & search** across an account — fast fuzzy search, real folder sizes and file
  counts, **Recent folders**, and **Starred**.
- **Copy a shareable link** to any file or folder in a click.

### Download from anything
- **Google Drive / Dropbox** accounts and folders.
- **Shared links** — paste a link and download it natively, with **nothing copied into
  your own cloud**:
  - **WeTransfer**, **Filemail**, **Frame.io** public shares.
  - **MEGA** public folder links — decrypted and downloaded natively (end-to-end
    encrypted; no MEGA account needed).
  - **Google Drive / Dropbox** folder share-links.
- **Torrents** — magnet links and `.torrent` files via a bundled BitTorrent engine, with
  live peer counts; FDM can register as the system handler for magnet links.
- **Video URLs** — YouTube and other sites via the bundled downloader, picked up straight
  from a pasted URL.
- **Any direct HTTP/HTTPS link.**

### A proper download queue
- **Parallel, multi-connection, resumable** transfers: each big file is split into blocks
  pulled by several connections at once; **pause, crash, or reboot and it resumes from the
  exact byte** — only missing blocks re-fetch, completed files are skipped.
- One global **Transfers** screen for every job — progress, speed, ETA, peak speed — with
  **multi-select**, pause/resume, retry, and **graceful failure** (a blocked transfer is
  held and auto-retried, not silently failed).
- Downloads keep running while you browse other accounts.
- **Uploads** too — push local files back up to a connected account.

### Preview before you pull
- **Preview in-app** without downloading: images, video, audio, and PDFs open in a clean
  document-style viewer; **ZIP / RAR** archives can be inspected and extracted.
- **Review player** for cut reviews: stream a clip (no full download), leave notes with the
  **timestamp captured automatically**, see them on a timeline, **mark as reviewed**, and
  **Export a PDF** where each note is rendered with the exact frame, timecode, and comment —
  so editors see precisely what to fix and where.
- Open a completed file straight from the app.

### Stay in the loop
- **Desktop notification + chime** when a transfer completes, plus an in-app activity feed.
- Clear, single-dialog **error messages** (no walls of raw API JSON).

### Browser extension
- A companion extension captures downloads from the browser and hands them to FDM with the
  correct filename.

### Keeps itself current
- **Auto-update (OTA):** checks on launch, offers **Install & restart**, and verifies every
  update against a bundled signing key.

---

## How it works

- FDM runs the bundled **rclone** as a local remote-control daemon for cloud listing and
  indexing, and a native Rust engine for the actual byte transfers (multi-connection,
  resumable). Torrents use a bundled **rqbit** engine; video URLs use a bundled downloader;
  previews stream through a local loopback proxy.
- Each connected account is a **profile**; downloads run in the background independent of
  which profile you're viewing, and the global **Transfers** screen shows them all.
- **Google Drive** access is **ID-native** via the Drive API (folders addressed by id, not
  fragile name-paths), so owned folders, Shared-with-me, and shortcuts all resolve cleanly.
- Your OAuth **credentials** live in the OS keychain (Windows Credential Manager / macOS
  Keychain); account **tokens** live in rclone's config in the app data dir.

---

## Install (users)

Grab the latest installer from the **[Releases](https://github.com/Mustafakamran/FDM/releases)**
page:

- **macOS (Apple Silicon):** `FDM_x.y.z_aarch64.dmg`
- **Windows:** `FDM_x.y.z_x64-setup.exe` (or the `.msi`)

Once installed, FDM updates itself — no need to re-download for new versions.

---

## Build & run (developers)

### Prerequisites
- **Node.js 18+** and **Rust** (stable, via [rustup](https://rustup.rs)).
- **Windows:** WebView2 (preinstalled on Win 10/11) + **Visual Studio C++ Build Tools**.
- **macOS:** Xcode Command Line Tools.

### Dev
```bash
npm install
npm run fetch:rclone      # fetch the rclone sidecar for your OS into src-tauri/binaries
npm run tauri dev         # launch the app
```

### Build installers
Tauri builds for the OS you run it on (no Win↔Mac cross-compile), so build each on its own
machine — or use CI to build both.

```bash
npm install
npm run fetch:rclone
npm run tauri build       # macOS: add  -- --target aarch64-apple-darwin
```

- **macOS** → `.app` + `.dmg` in `src-tauri/target/release/bundle/`.
- **Windows** → NSIS `.exe` + `.msi` under the same path (needs MSVC C++ Build Tools + WebView2).
- **Both at once via CI:** push a `vX.Y.Z` tag (matching `version` in `tauri.conf.json`) to
  run `.github/workflows/build.yml` — it builds macOS + Windows installers on GitHub's
  runners and publishes them to a release with a signed `latest.json` for OTA updates.

> The rclone (and other) sidecars are fetched per-OS and not committed — run
> `npm run fetch:rclone` before building on each machine.

---

## One-time: create your own OAuth credentials

FDM uses **your own** OAuth app credentials (your dedicated API quota = consistent speed).
Enter them once in **Settings**.

### Google Drive
1. [Google Cloud Console](https://console.cloud.google.com/) → create a project.
2. **APIs & Services → Library →** enable **Google Drive API**.
3. **OAuth consent screen:** User type **External**; add yourself as a **Test user**
   (Testing mode), or **Publish**. Scope: `.../auth/drive.readonly`.
4. **Credentials → Create credentials → OAuth client ID → Desktop app.**
5. Copy the **Client ID** + **Client secret** → paste into **Settings → Google Drive API → Save.**

> `drive.readonly` is a "restricted" scope. For personal/own-account use, Testing mode (with
> yourself as a test user) or unverified Production works — one-time "unverified app" screen
> on first sign-in, then tokens persist.

### Dropbox
1. [Dropbox App Console](https://www.dropbox.com/developers/apps) → **Create app** → **Scoped
   access**, **Full Dropbox** (or App folder).
2. **Permissions →** enable `account_info.read`, `files.metadata.read`,
   `files.content.read`, `sharing.read`.
3. **Settings tab →** copy **App key** + **App secret** → paste into **Settings → Dropbox API → Save.**

---

## Auto-update (OTA) — maintainer setup

The app checks for updates on launch and via **Settings → Updates**. A banner offers
**Install & restart**; updates are verified against a bundled public key.

1. The signing keypair is generated locally. The **public** key is committed in
   `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`); the **private** key lives in
   `.tauri/signing.key` and is **git-ignored — never commit it**.
2. In GitHub: **Settings → Secrets and variables → Actions → New repository secret** → add
   **one** secret, `TAURI_SIGNING_PRIVATE_KEY` = the full contents of `.tauri/signing.key`.
   (Don't add a password secret — the key has none.)
3. Push a `vX.Y.Z` tag. CI builds, signs, and publishes installers + `latest.json`; installed
   apps pick it up from `releases/latest/download/latest.json`.

> Lose the key? Generate a new pair (`npx tauri signer generate -w .tauri/signing.key`),
> replace the pubkey in `tauri.conf.json`, and ship one update built with the new key before
> older installs can update again.

---

## Performance notes

- **Multi-connection, resumable:** each file is split into 8 MiB blocks pulled by several
  parallel connections into a preallocated `.fdmpart`, with a `.fdmmeta` bitmap of completed
  blocks. Pause or crash and it **resumes from the exact byte**.
- **Settings → General → Download speed:** *Connections per file* (1–16, default 4) is the
  main lever on a fast line; *Bandwidth limit* (MB/s, 0 = off) caps total throughput;
  *Simultaneous downloads* sets how many files run at once.
- The real ceiling is the smallest of your internet line, the provider's per-account
  throttle, and your **external-drive write speed**. The status bar shows live throughput.

---

## Project layout

- `src/` — React UI (components, Zustand stores, rc client, Tauri command wrappers).
- `src-tauri/src/` — Rust core: `rclone/` (supervisor + rc client), `drive.rs` (Drive API),
  `index.rs` (indexer/crawler), `transfer.rs` + `download.rs` (download engine),
  `mega.rs` / `wetransfer.rs` / `filemail.rs` / `frameio.rs` (share-link downloaders),
  `torrent.rs` (rqbit), `stream.rs` (preview proxy), `notify.rs`, `secrets.rs` (keychain).
- `extension/` — the companion browser extension.

## Tests
```bash
npm test                                              # frontend (Vitest)
cargo test --manifest-path src-tauri/Cargo.toml       # Rust
```
