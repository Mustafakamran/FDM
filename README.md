<p align="center">
  <img src="docs/images/logo.png" width="96" alt="FDM logo" />
</p>

<h1 align="center">FDM: Footage Download Manager</h1>

<p align="center">
  Get client footage off the cloud, onto your drives, and reviewed.<br />
  For editors and studios who move hundreds of gigabytes at a time. macOS and Windows.
</p>

<p align="center">
  <a href="https://github.com/Mustafakamran/FDM/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Mustafakamran/FDM?label=download&color=1c1c1c" /></a>
  <img alt="Platforms" src="https://img.shields.io/badge/macOS_(Apple_silicon)_%7C_Windows-1c1c1c" />
  <img alt="Built with" src="https://img.shields.io/badge/Tauri_2_%7C_Rust_%7C_React-1c1c1c" />
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.webp" />
    <img src="docs/images/home.webp" width="900" alt="FDM's Home screen: active transfers, storage across accounts and the last seven days of downloads" />
  </picture>
</p>

## Download

| System | File |
| --- | --- |
| **macOS** (Apple silicon) | [`FDM_x.y.z_aarch64.dmg`](https://github.com/Mustafakamran/FDM/releases/latest) |
| **Windows** 10 and 11 | [`FDM_x.y.z_x64-setup.exe`](https://github.com/Mustafakamran/FDM/releases/latest) |

FDM keeps itself up to date after that. The Mac app isn't notarised by Apple, so the first time you open it you may have to allow it in **System Settings → Privacy & Security**.

To use Google Drive or Dropbox you also need [your own API keys](#connect-google-drive-and-dropbox), a one-time setup.

## What it does

### Every cloud in one window

Connect as many Google Drive and Dropbox accounts as you like, and browse My Drive, Shared with me and Shared Drives side by side. Search across all of them, see real folder sizes, star what you come back to, and upload, move or share without opening a browser.

<img src="docs/images/files.webp" width="900" alt="Browsing a Google Drive account in FDM" />

### Downloads that survive a bad connection

Large files are pulled over several connections at once. Pause one, lose the Wi-Fi or restart the computer, and it carries on from where it stopped.

Paste a link and FDM works out the rest:

- Google Drive and Dropbox folders
- WeTransfer, Filemail, Frame.io and MEGA shares
- Torrents and magnet links
- YouTube and other video sites
- Any direct link

<img src="docs/images/transfers.webp" width="900" alt="The Transfers screen with live progress, speed and details" />

### Review a cut without downloading it

Play a video straight from the cloud, or open a render from your computer. Type a note and it's stamped with the timecode. Draw on the frame, pin a comment to a spot, then export a PDF with every note beside its frame.

<img src="docs/images/review.webp" width="900" alt="Reviewing a video: a circle and an arrow drawn on the frame, with timecoded notes beside it" />

### Connected to Notion

If you track projects in Notion, FDM reads the cards: what still has to be downloaded, which drive it belongs on, and whether it's there. It can copy finished projects to the right drive and update the card.

<img src="docs/images/projects.webp" width="900" alt="The Projects screen, built from Notion cards" />

Reviews go back the same way. FDM finds the project a video belongs to, posts the PDF as a comment, tags the editor and moves the status. You see exactly what will be posted first.

<img src="docs/images/send.webp" width="900" alt="Sending a review to Notion, with the comment shown as it will look" />

### And the small things

- Preview images, audio, PDFs, documents and archives, and look inside Premiere Pro and DaVinci Resolve projects.
- A browser extension that hands downloads to FDM.
- Change any keyboard shortcut, the accent colour, and what's on Home.

<sub>The screenshots show sample projects, not real clients.</sub>

## Connect Google Drive and Dropbox

FDM uses API keys you create yourself, so your speed isn't shared with anyone else. They're stored in the system keychain. Enter them once in **Settings → Cloud API keys**.

<details>
<summary><b>Google Drive</b></summary>

1. In the [Google Cloud Console](https://console.cloud.google.com/), create a project.
2. Under **APIs & Services → Library**, enable the **Google Drive API**.
3. Set up the **OAuth consent screen** as **External** and publish it. Left in testing, it only works for the accounts you add as test users, and Google signs them out every seven days.
4. Under **Credentials**, create an **OAuth client ID** of type **Desktop app**.
5. Paste the client ID and secret into FDM.

Google shows an "unverified app" page the first time you sign in, because the app is your own.

</details>

<details>
<summary><b>Dropbox</b></summary>

1. In the [Dropbox App Console](https://www.dropbox.com/developers/apps), create an app with **Scoped access** and **Full Dropbox**.
2. Under **Permissions**, turn on `account_info.read`, `files.metadata.read`, `files.content.read`, `files.content.write`, `sharing.read` and `sharing.write`, then submit.
3. Paste the app key and secret into FDM.

</details>

<details>
<summary><b>Notion</b> (optional)</summary>

1. Create an internal connection in [Notion's settings](https://www.notion.so/profile/integrations) with **Read**, **Update** and **Insert content**, **Read** and **Insert comments**, and user information without email.
2. Give it access to your projects database.
3. Paste its token and the database link into **Settings → Notion**.

</details>

## Build it yourself

You need Node.js 20 and stable [Rust](https://rustup.rs). On macOS, also the Xcode Command Line Tools. On Windows, the Visual Studio C++ Build Tools and WebView2.

```bash
npm install
npm run fetch:rclone && npm run fetch:ffmpeg && npm run fetch:ytdlp && npm run fetch:rqbit
npm run tauri dev
```

The `fetch` scripts download the helper programs for your system. They aren't in the repository.

```bash
npm test                                          # interface tests
cargo test --manifest-path src-tauri/Cargo.toml   # app tests
npm run tauri build                               # installers for the system you're on
```

<details>
<summary><b>How it's put together</b></summary>

| Where | What |
| --- | --- |
| `src/` | The interface: React, TypeScript, Zustand, Tailwind |
| `src-tauri/src/download.rs`, `transfer.rs` | The download engine: parallel connections and resume |
| `src-tauri/src/drive.rs`, `dropbox.rs` | Google Drive and Dropbox |
| `src-tauri/src/wetransfer.rs`, `filemail.rs`, `frameio.rs`, `mega.rs` | Share links |
| `src-tauri/src/stream.rs`, `hls.rs` | Playing video without downloading it |
| `src-tauri/src/notion.rs` | Notion projects and reviews |
| `extension/` | The browser extension |

FDM also runs rclone, ffmpeg, yt-dlp and rqbit in the background.

</details>

<details>
<summary><b>Releasing</b></summary>

Push a `vX.Y.Z` tag that matches the version in `src-tauri/tauri.conf.json`. GitHub Actions builds both systems and makes the release public only when both have succeeded. The tag's message becomes the release notes.

Updates are signed. The private key is kept out of the repository, and the app refuses anything that doesn't match its public key.

</details>

## Made by

**Mustafa Kurd**: [Website](https://mustafakurd.com), [GitHub](https://github.com/Mustafakamran), [LinkedIn](https://www.linkedin.com/in/mustafakurd/), [Instagram](https://www.instagram.com/mustafak.kurd/)

Found a bug or missing something? [Open an issue](https://github.com/Mustafakamran/FDM/issues).

## Licence

Copyright © 2026 Mustafa Kurd. All rights reserved. The code is here to read; it may not be copied,
changed or reused without written permission. See [LICENSE](LICENSE). The app itself is free to download and use.
