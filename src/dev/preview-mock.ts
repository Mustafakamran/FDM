// DEV-ONLY browser preview of the app UI. When the Vite dev server is opened in
// a plain browser (no Tauri backend), main.tsx installs these mocks so every
// screen renders with realistic sample data - used to iterate on the design
// with screenshots. Never imported in Tauri or in a production build (guarded by
// import.meta.env.DEV + the absence of __TAURI_INTERNALS__ at the call site).

import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { buildIndex } from "../lib/account-index";
import type { RcItem } from "../lib/rc/browse";
import type { Account, JobStatus } from "../lib/tauri/commands";

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const TB = 1024 ** 4;
const now = Date.now();
const ago = (h: number) => new Date(now - h * 3_600_000).toISOString();

const ACCOUNTS: Account[] = [
  { id: "drive_northlightstudio", provider: "drive", label: "Northlight" },
  { id: "drive_harborfilms", provider: "drive", label: "Harbor Films" },
  { id: "dropbox_northlightstudio", provider: "dropbox", label: "Northlight" },
  { id: "dropbox_harborfilms", provider: "dropbox", label: "Harbor Films" },
  { id: "drivelink_shared_dailies", provider: "drive", label: "Shared dailies" },
];

/** Compact tree spec: folder name -> children; a [size, hoursAgo] tuple is a file. */
type Spec = { [name: string]: Spec | [number, number] };

const WEDDING: Spec = {
  "A7SIII_A": { "C0001.MP4": [18.2 * GB, 30], "C0002.MP4": [12.6 * GB, 30], "C0003.MP4": [9.4 * GB, 29] },
  "A7SIII_S": { "C0101.MP4": [14.1 * GB, 30], "C0102.MP4": [6.8 * GB, 29] },
  "Audio": { "DJI Mic 3_1": { "TX01_MIC001.WAV": [612 * MB, 31] }, "H1XLR_1": { "ZOOM0001.WAV": [880 * MB, 31] } },
  "Drone": { "DJI_0021_D.MP4": [4.3 * GB, 32], "DJI_0022_D.MP4": [16 * GB, 32] },
  "Teaser.prproj": [1.6 * MB, 6],
  "Adagio 02.cube": [0.9 * MB, 6],
};

const TREES: Record<string, Spec> = {
  drive_northlightstudio: {
    "2026_06_24 - June and Theo": WEDDING,
    "Iris & Owen": { "Ceremony": { "A001_C009.mov": [16.1 * GB, 20], "A001_C010.mov": [11.4 * GB, 20] }, "Speeches.mov": [7.2 * GB, 19] },
    "Wren & Felix": { "RAW": { "C0001.MXF": [22 * GB, 48], "C0002.MXF": [19.5 * GB, 48] } },
    "10.03 Ada and Luca wedding raw": { "Card 1": { "C0001.MP4": [10 * GB, 70] }, "Card 2": { "C0050.MP4": [8 * GB, 70] } },
    "Nell & Arlo Video": { "Selects.mov": [5.5 * GB, 90] },
    "VSL 1.m4a": [52 * MB, 12],
    "Wedding Film Editing Tracker.pdf": [2.1 * MB, 3],
    "Shot list.csv": [180, 2],
    "Edit notes.txt": [120, 2],
    "Brief.docx": [1200, 2],
  },
  drive_harborfilms: {
    "Brand Films 2026": { "Trail Shoe Campaign RAW": { "A001.R3D": [48 * GB, 10], "A002.R3D": [51 * GB, 10] }, "Grade": { "Show LUT.cube": [1 * MB, 9] } },
    "Archive": { "2025 Reel.mov": [3.2 * GB, 400] },
  },
  dropbox_northlightstudio: {
    "Client Uploads": { "Esme and Jonah": { "Toast.BRAW": [26 * GB, 15] }, "Cleo & Hugo": { "Firstlook.mov": [9 * GB, 50] } },
    "Deliverables": { "Final Film 4K.mp4": [6.4 * GB, 5] },
  },
  drivelink_shared_dailies: {
    "VSL 01": { "A001_10091900_C009.mov": [16.06 * GB, 12], "DJI_0020_D.MP4": [16 * GB, 12], "VSL 1.m4a": [50 * MB, 12] },
  },
};

const MIME: Record<string, string> = { mp4: "video/mp4", mov: "video/quicktime", mxf: "application/mxf", wav: "audio/wav", m4a: "audio/x-m4a", pdf: "application/pdf" };

function flatten(spec: Spec, prefix = ""): RcItem[] {
  const out: RcItem[] = [];
  for (const [name, v] of Object.entries(spec)) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (Array.isArray(v)) {
      const ext = name.split(".").pop()!.toLowerCase();
      out.push({ Name: name, Path: path, Size: v[0], IsDir: false, ModTime: ago(v[1]), MimeType: MIME[ext] ?? "application/octet-stream", ID: `id_${path}` });
    } else {
      out.push({ Name: name, Path: path, Size: -1, IsDir: true, ModTime: ago(24), MimeType: "inode/directory", ID: `id_${path}` });
      out.push(...flatten(v, path));
    }
  }
  return out;
}

const FLAT: Record<string, RcItem[]> = Object.fromEntries(Object.entries(TREES).map(([id, s]) => [id, flatten(s)]));
// Any opened Shared Drive / folder link browses this sample tree.
const TEAM_FLAT = flatten({ "Selects": { "Ceremony.mov": [12 * GB, 40], "Reception.mov": [18 * GB, 40] }, "Audio": { "Mix.wav": [900 * MB, 41] }, "Brief.pdf": [3 * MB, 60] });
// Sharing (share_* commands): one sample item's access, changed in place by the dialog.
const MOCK_SHARE = {
  people: [
    { id: "p1", name: "Jude Moran", email: "jude@example.com", role: "owner", pending: false, isYou: true },
    { id: "p2", name: "Rose Bennett", email: "rose@example.com", role: "editor", pending: false, isYou: false },
    { id: "p3", name: "Cam Ortiz", email: "cam@example.com", role: "viewer", pending: false, isYou: false },
  ],
  link: { access: "restricted", role: "viewer", url: "https://drive.google.com/file/d/sample/view" },
  canManage: true,
  roles: ["viewer", "commenter", "editor"],
};

// My Drive (mydrive_*) browses its own sample tree.
const MY_FLAT = flatten({ "Personal": { "Passport scan.pdf": [2 * MB, 300] }, "Templates": { "Invoice.docx": [80 * 1024, 120], "Brand guide.pdf": [14 * MB, 90] }, "Showreel 2026.mp4": [2.4 * GB, 20] });
const flatFor = (id: string) =>
  FLAT[id] ?? (id.startsWith("mydrive_") ? MY_FLAT : id.startsWith("teamdrive_") || id.startsWith("drivelink_") ? TEAM_FLAT : []);

/** "drive_x,shared_with_me=true:" -> "drive_x" */
const accountOf = (fs: unknown) => String(fs ?? "").split(/[,:]/)[0];

function listDir(fs: unknown, remote: unknown): RcItem[] {
  const all = flatFor(accountOf(fs));
  const dir = String(remote ?? "").replace(/^\/+|\/+$/g, "");
  return all.filter((i) => {
    const slash = i.Path.lastIndexOf("/");
    return (slash === -1 ? "" : i.Path.slice(0, slash)) === dir;
  });
}

function folderBytes(fs: unknown): number {
  const s = String(fs ?? "");
  const id = accountOf(s);
  const dir = s.slice(s.indexOf(":") + 1).replace(/^\/+|\/+$/g, "");
  return (FLAT[id] ?? []).filter((i) => !i.IsDir && (!dir || i.Path.startsWith(dir + "/"))).reduce((n, i) => n + i.Size, 0);
}

const PROJECT_BASE = { briefLinks: [] as string[], accountManagerIds: ["u1"], assigneeIds: [], date: null };
const PROJECTS = [
  { ...PROJECT_BASE, id: "pr1", name: "Mia & Leo", client: "Coastline Media", rawLinks: ["https://www.dropbox.com/scl/fo/demo1/abc?rlkey=x&dl=0"], accountManagerNames: ["Remy Rivera"], progress: "Not Downloaded", hardDrives: ["Atlas 2TB"], sizeGb: 412, url: "https://www.notion.so/pr1" },
  { ...PROJECT_BASE, id: "pr2", name: "Nora & Eli", client: "Fieldhouse Edit", rawLinks: ["https://wetransfer.com/downloads/demo2/hash", "https://drive.google.com/drive/folders/1DemoFolderId"], accountManagerNames: ["Jules Park"], progress: "Not Downloaded", hardDrives: ["Atlas 2TB", "Atlas 2 2"], sizeGb: 1280, url: "https://www.notion.so/pr2" },
  { ...PROJECT_BASE, id: "pr3", name: "Ivy & Max", client: "Coastline Media", rawLinks: [], accountManagerNames: [], progress: "Not Downloaded", hardDrives: ["Atlas 2 2"], sizeGb: null, url: "https://www.notion.so/pr3" },
  { ...PROJECT_BASE, id: "pr4", name: "Zoe & Kai", client: "North Fjord", rawLinks: ["https://mega.nz/folder/demo4#key"], accountManagerNames: ["Remy Rivera"], progress: "success", hardDrives: ["Atlas 2TB"], sizeGb: 236, url: "https://www.notion.so/pr4" },
  { ...PROJECT_BASE, id: "pr7", name: "Rose & Cam Wedding Film", client: "Coastline Media", rawLinks: [], accountManagerNames: ["Remy Rivera"], progress: "Downloaded", hardDrives: ["Atlas 2TB"], sizeGb: 640, url: "https://www.notion.so/pr7" },
  { ...PROJECT_BASE, id: "pr8", name: "Lena & Omar Teaser", client: "Fieldhouse Edit", rawLinks: ["https://wetransfer.com/downloads/demo8/hash"], accountManagerNames: ["Jules Park"], progress: "Downloaded", hardDrives: ["Granite 8TB"], sizeGb: 120, url: "https://www.notion.so/pr8" },
  { ...PROJECT_BASE, id: "pr9", assigneeIds: ["e1"], assigneeNames: ["Rowan Hale"], startDate: "2026-12-14", name: "Priya & Dev Highlight", client: "Juniper Films", rawLinks: [], accountManagerNames: ["Remy Rivera"], progress: "In Progress", hardDrives: ["Atlas 2TB"], sizeGb: 300, url: "https://www.notion.so/pr9" },
  { ...PROJECT_BASE, id: "pr10", assigneeIds: ["e2"], assigneeNames: ["Noor Aziz"], startDate: "2026-12-02", name: "Ava & Noah Reels", client: "North Fjord", rawLinks: [], accountManagerNames: ["Jules Park"], progress: "In Revision", hardDrives: ["Atlas 2 2", "Granite 8TB"], sizeGb: 90, url: "https://www.notion.so/pr10" },
  { ...PROJECT_BASE, id: "pr13", assigneeIds: ["e2"], assigneeNames: ["Noor Aziz"], startDate: "2026-12-08", name: "Vada & Corin HLF", client: "Juniper Films", rawLinks: ["https://www.dropbox.com/scl/fo/raw13/a?rlkey=r&dl=0"], accountManagerIds: ["u1"], accountManagerNames: ["Remy Rivera"], progress: "done", hardDrives: ["Granite 8TB"], sizeGb: 310, url: "https://www.notion.so/pr13" },
  { ...PROJECT_BASE, id: "pr11", assigneeIds: ["e1"], assigneeNames: ["Rowan Hale"], startDate: "2026-11-20", approvedDate: "2026-12-11", name: "Hana & Leo", client: "Coastline Media", rawLinks: [], accountManagerNames: [], progress: "approved", hardDrives: [], sizeGb: null, url: "https://www.notion.so/pr11" },
];

let copying: Record<string, unknown> | null = null;
let tick = 0;
function jobs(): JobStatus[] {
  tick += 1;
  const grow = (base: number, total: number) => Math.min(total, base + tick * 180 * MB);
  return [
    { jobId: 1, accountId: "drive_northlightstudio", name: "C0001.MP4", dest: "/Volumes/Footage", totalBytes: 18.2 * GB, bytes: grow(6.1 * GB, 18.2 * GB), speed: 182 * MB, eta: 66, finished: false, success: false, cancelled: false, error: "", kind: "download" },
    { jobId: 2, accountId: "dropbox_northlightstudio", name: "Toast.BRAW", dest: "/Volumes/Footage", totalBytes: 26 * GB, bytes: grow(2.4 * GB, 26 * GB), speed: 96 * MB, eta: 245, finished: false, success: false, cancelled: false, error: "", kind: "download" },
    { jobId: 3, accountId: "drive_harborfilms", name: "A001.R3D", dest: "/Volumes/Footage", totalBytes: 48 * GB, bytes: 48 * GB, speed: 0, eta: null, finished: true, success: true, cancelled: false, error: "", kind: "download" },
    { jobId: 4, accountId: "mega", name: "MEGA folder", dest: "/Volumes/Footage", totalBytes: 450 * GB, bytes: 120 * GB, speed: 0, eta: null, finished: true, success: false, cancelled: false, error: "The provider had a temporary server error. It will retry.", kind: "download" },
    { jobId: 5, accountId: "drive_northlightstudio", name: "Final Film 4K.mp4", dest: "Deliverables", totalBytes: 6.4 * GB, bytes: 2.2 * GB, speed: 41 * MB, eta: 105, finished: false, success: false, cancelled: false, error: "", kind: "upload" },
  ];
}

function handle(cmd: string, args: Record<string, unknown> = {}): unknown {
  if (cmd.startsWith("plugin:")) {
    if (cmd === "plugin:event|listen") return Math.floor(Math.random() * 1e9);
    if (cmd === "plugin:app|version") return "3.0.0-preview";
    return null;
  }
  switch (cmd) {
    // FDM's own file picker - a small fake local disk.
    case "local_places":
      return {
        home: "/Users/you",
        sep: "/",
        places: [
          { id: "home", name: "Home", path: "/Users/you" },
          { id: "desktop", name: "Desktop", path: "/Users/you/Desktop" },
          { id: "downloads", name: "Downloads", path: "/Users/you/Downloads" },
          { id: "documents", name: "Documents", path: "/Users/you/Documents" },
          { id: "videos", name: "Movies", path: "/Users/you/Movies" },
        ],
        volumes: [{ id: "vol-ext", name: "EXT SSD", path: "/Volumes/EXT SSD" }],
      };
    case "local_list": {
      const p = String((args as { path?: string })?.path || "/Users/you/Downloads");
      if (/\/(Old Renders|Gone)(\/|$)/.test(p)) throw "No such file or directory (os error 2)";
      const day = 86400000;
      const now = Date.now();
      const onDrive: Record<string, [string, boolean, number][]> = {
        "": [["Adobe Premiere Pro 2026", true, 0], ["coastline media", true, 0], ["Evander & Oswin", true, 0], ["Juniper Films", true, 0], ["Misc", true, 0], ["North Fjord", true, 0], ["drive notes.txt", false, 4096], ["showreel_v4.mov", false, 6_200_000_000]],
        "/North Fjord": [["Zoe and Kai Wedding", true, 0], ["contract.pdf", false, 340_000]],
        "/Juniper Films": [["Isla and Caspian 10.03", true, 0], ["Ada", true, 0], ["Priya and Dev raw", true, 0], ["Warm wedding.cube", false, 920_000]],
        "/coastline media": [["Rose and Cam 10.10", true, 0]],
        "/Evander & Oswin": [["song", true, 0]],
        "/Misc": [["Old stuff", true, 0]],
      };
      const drive = /^\/Volumes\/Atlas (?:2TB|2 2)(.*)$/.exec(p);
      const kids: [string, boolean, number][] =
        drive && onDrive[drive[1]] ? onDrive[drive[1]] : p.endsWith("Downloads")
          ? [
              ["Client Deliveries", true, 0],
              ["Ada & Luca", true, 0],
              ["Wedding Proxies", true, 0],
              ["A001_C003_0412.mxf", false, 4_812_000_000],
              ["LUT Pack v3.zip", false, 182_000_000],
              ["contract.pdf", false, 340_000],
              ["teaser_final.mp4", false, 912_000_000],
              ["ubuntu-24.04.torrent", false, 210_000],
            ]
          : [
              ["Day 1", true, 0],
              ["Day 2", true, 0],
              ["selects.mov", false, 2_400_000_000],
            ];
      return {
        path: p,
        parent: p === "/" ? null : p.slice(0, p.lastIndexOf("/")) || "/",
        entries: kids.map(([name, dir, size], i) => ({
          name,
          path: `${p.replace(/\/$/, "")}/${name}`,
          is_dir: dir,
          size,
          modified: now - i * 3 * day,
          hidden: false,
        })),
      };
    }
    case "local_folder_size":
      return new Promise((r) => {
        // Different folders, different sizes: 20 to 180 GB, always the same for one folder.
        const seed = [...String((args as { path?: string })?.path)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7);
        setTimeout(() => r({ bytes: 20e9 + seed * 160e6, files: 284 + seed, folders: 7 + (seed % 30) }), 600);
      });
    case "local_image_preview":
      return null;
    case "file_apps":
      return ["QuickTime Player", "DaVinci Resolve", "VLC"].map((name) => ({ name, path: `/Applications/${name}.app` }));
    case "file_share_targets":
      return ["AirDrop", "Mail", "Messages", "Notes", "Photos"].map((name) => ({ name, icon: null }));
    case "file_trash":
      return { done: (args as { paths: string[] }).paths, error: null };
    case "file_rename":
    case "file_new_folder":
    case "file_duplicate":
    case "file_compress":
      return String((args as { path?: string; parent?: string }).path ?? (args as { parent?: string }).parent);
    case "local_mkdir":
      return `${(args as { parent: string }).parent}/${(args as { name: string }).name}`;
    case "list_accounts":
      return ACCOUNTS;
    case "account_email":
      return String(args.accountId).includes("films") ? "films@example.com" : "studio@example.com";
    case "rc_call": {
      const p = (args.params ?? {}) as Record<string, unknown>;
      switch (args.endpoint) {
        case "operations/list":
          return { list: listDir(p.fs, p.remote) };
        case "operations/about":
          return accountOf(p.fs) === "dropbox_harborfilms" ? { used: 1.2 * TB, total: 3 * TB } : accountOf(p.fs).startsWith("dropbox") ? { used: 1.9 * TB, total: 2 * TB } : { used: 474.98 * GB, total: 5 * TB };
        case "operations/size":
          return { bytes: folderBytes(p.fs), count: 12 };
        case "core/version":
          return { version: "v1.69.0" };
        default:
          return {};
      }
    }
    case "list_jobs":
      return jobs();
    case "index_get":
    case "index_load": {
      const flat = FLAT[String(args.accountId)];
      return flat ? buildIndex(flat) : null;
    }
    case "catalog_state":
      return Object.entries(FLAT).filter(([id]) => !id.startsWith("drivelink_")).map(([accountId, items], i) => {
        const n = items.length * 1371;
        // ?reading in the address: as on a first start.
        const going = i > 0 && new URLSearchParams(location.search).has("reading");
        return { accountId, state: going ? "reading" : "live", items: going ? (i === 1 ? Math.round(n * 0.4) : 0) : n, of: going ? n : 0, at: Math.floor(Date.now() / 1000), error: "" };
      });
    case "catalog_on":
    case "catalog_look":
      return null;
    case "catalog_search": {
      const words = String(args.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const only = args.accounts as string[];
      const hits = Object.entries(FLAT)
        .filter(([id]) => !id.startsWith("drivelink_") && (!only.length || only.includes(id)))
        .flatMap(([accountId, items]) =>
          items
            .filter((i) => words.some((w) => i.Name.toLowerCase().includes(w)) && words.every((w) => i.Path.toLowerCase().includes(w)))
            .map((i) => {
              const inside = i.IsDir ? items.filter((x) => !x.IsDir && x.Path.startsWith(`${i.Path}/`)) : [];
              return { ...i, AccountId: accountId, Provider: accountId.startsWith("dropbox") ? "dropbox" : "drive", Placed: true, ...(i.IsDir ? { Files: inside.length, Size: inside.reduce((n, x) => n + x.Size, 0) } : {}) };
            }),
        )
        .sort((a, b) => Number(b.IsDir) - Number(a.IsDir));
      return { hits: hits.slice(0, Number(args.limit)), total: hits.length, complete: true };
    }
    case "account_search":
    case "search_all_accounts": {
      const q = String(args.query ?? "").toLowerCase();
      return Object.entries(FLAT).flatMap(([accountId, items]) =>
        items.filter((i) => i.Name.toLowerCase().includes(q)).slice(0, 8).map((i) => ({ ...i, AccountId: accountId, Provider: accountId.startsWith("dropbox") ? "dropbox" : "drive" })),
      );
    }
    case "account_recent":
      return (FLAT[String(args.accountId)] ?? []).filter((i) => !i.IsDir).slice(0, 12);
    case "share_info":
    case "share_invite":
    case "share_update":
    case "share_set_link": {
      const s = MOCK_SHARE;
      if (cmd === "share_invite") for (const e of (args.emails as string[]) ?? []) s.people.push({ id: e, name: e, email: e, role: String(args.role), pending: true, isYou: false });
      if (cmd === "share_update") {
        if (args.role === "remove") s.people = s.people.filter((p) => p.id !== args.personId);
        else s.people = s.people.map((p) => (p.id === args.personId ? { ...p, role: String(args.role) } : p));
      }
      if (cmd === "share_set_link") s.link = { ...s.link, access: String(args.access), role: String(args.role) };
      return JSON.parse(JSON.stringify(s));
    }
    case "get_or_create_my_drive": {
      const base = String(args.baseAccountId);
      const a = { id: `my${base}`, provider: "drive", label: base.replace(/^drive_/, "") };
      if (!ACCOUNTS.some((x) => x.id === a.id)) ACCOUNTS.push(a as (typeof ACCOUNTS)[number]);
      return a;
    }
    case "get_or_create_team_drive_link":
      return { id: `teamdrive_${String(args.teamDriveId)}`, provider: "drive", label: String(args.label ?? "Shared Drive") };
    case "get_or_create_drive_link":
      return { id: `drivelink_${String(args.folderId).slice(0, 8)}`, provider: "drive", label: String(args.label ?? "Folder") };
    case "list_shared_drives":
      return [
        { id: "td1", name: "Coastline Media x Northlight" },
        { id: "td2", name: "Fieldhouse Edit" },
        { id: "td3", name: "North Fjord 2023" },
      ];
    case "start_hidden":
      return false;
    case "allow_local_media":
      if (/\/(Old Renders|Gone)\//.test(String((args as { path?: string })?.path))) throw "That file doesn't exist any more.";
      return { size: 182_000_000, modified: Math.floor(Date.now() / 1000) - 3600 };
    case "stream_base":
      return "http://127.0.0.1:0";
    case "notion_list_projects": {
      const scope = (args as { scope?: string } | undefined)?.scope;
      if (scope === "hidden") {
        // A second card for the same couple, still delivered: keeps "Zoe & Kai" out of Safe to delete.
        return [{ ...PROJECT_BASE, id: "pr12", name: "Kai & Zoe Social Reels", client: "North Fjord", rawLinks: [], accountManagerNames: [], progress: "delivered", hardDrives: ["Atlas 2TB"], sizeGb: 20, url: "https://www.notion.so/pr12" }];
      }
      if (scope === "success") {
        return [
          ...PROJECTS.filter((p) => p.progress === "success"),
          { ...PROJECT_BASE, id: "pr5", name: "Wedding of Isla & Caspian RAW", client: "Juniper Films", rawLinks: [], accountManagerNames: [], progress: "success", hardDrives: ["Atlas 2TB"], sizeGb: 180, url: "https://www.notion.so/pr5" },
          { ...PROJECT_BASE, id: "pr6", name: "Ada & Luca", client: "Juniper Films", rawLinks: [], accountManagerNames: [], progress: "success", hardDrives: ["Atlas 2TB"], sizeGb: 140, url: "https://www.notion.so/pr6" },
        ];
      }
      return PROJECTS.filter((p) => p.progress !== "success");
    }
    case "notion_list_changed":
      return [];
    case "notion_comment_links":
      if ((args as { pageId: string }).pageId === "pr13") {
        const at = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
        return [
          { url: "https://www.dropbox.com/scl/fo/cut1/a?rlkey=k&st=1&dl=0", authorId: "e2", author: "Noor Aziz", at: at(70), note: "First cut" },
          { url: "https://www.dropbox.com/scl/fo/cut2/a?rlkey=k&st=1&dl=0", authorId: "e2", author: "Noor Aziz", at: at(3), note: "Changed the song and trimmed the first half. Runtime is now 6 minutes 30." },
          { url: "https://www.dropbox.com/scl/fo/proj/a?rlkey=k&st=1&dl=0", authorId: "e2", author: "Noor Aziz", at: at(1), note: "" },
        ];
      }
      // Ivy & Max's link was posted by the account manager in a comment (an unsupported host).
      return (args as { pageId: string }).pageId === "pr3" ? [{ url: "https://mab.to/t/demoLink/eu2", authorId: "u1" }] : [];
    case "speedtest_servers":
      return [
        { name: "Amsterdam, Netherlands (Clouvider)", server: "https://ams.example/backend", dlURL: "garbage.php", ulURL: "empty.php", pingURL: "empty.php" },
        { name: "Frankfurt, Germany (Clouvider)", server: "https://fra.example/backend", dlURL: "garbage.php", ulURL: "empty.php", pingURL: "empty.php" },
        { name: "New York, United States (Clouvider)", server: "https://nyc.example/backend", dlURL: "garbage.php", ulURL: "empty.php", pingURL: "empty.php" },
        { name: "Karachi, Pakistan (Example ISP)", server: "https://khi.example/backend", dlURL: "garbage.php", ulURL: "empty.php", pingURL: "empty.php" },
        { name: "Singapore, Singapore (Example)", server: "https://sg.example/backend", dlURL: "garbage.php", ulURL: "empty.php", pingURL: "empty.php" },
      ];
    case "list_external_drives":
      return [
        { name: "Atlas 2TB", path: "/Volumes/Atlas 2TB", total: 2 * TB, free: 1.3 * TB },
        { name: "Atlas 2 2", path: "/Volumes/Atlas 2 2", total: 2 * TB, free: 0.4 * TB },
      ];
    case "drive_project_folders":
      // Need-space preview: a delivered ("success") project on the drive that the picker may suggest deleting.
      return [
        { client: "North Fjord", couple: "Zoe and Kai Wedding", path: `${(args as { drivePath: string }).drivePath}/North Fjord/Zoe and Kai Wedding` },
        { client: "Juniper Films", couple: "Isla and Caspian 10.03", path: `${(args as { drivePath: string }).drivePath}/Juniper Films/Isla and Caspian 10.03` },
        { client: "Juniper Films", couple: "Ada", path: `${(args as { drivePath: string }).drivePath}/Juniper Films/Ada` },
        { client: "Juniper Films", couple: "Priya and Dev raw", path: `${(args as { drivePath: string }).drivePath}/Juniper Films/Priya and Dev raw` },
        { client: "coastline media", couple: "Rose and Cam 10.10", path: `${(args as { drivePath: string }).drivePath}/coastline media/Rose and Cam 10.10` },
        { client: "Misc", couple: "Old stuff", path: `${(args as { drivePath: string }).drivePath}/Misc/Old stuff` },
      ];
    case "compare_project":
      // Twin-drive preview: Atlas 2 2 is nearly full, so copying there needs space.
      return (args as { dst: string }).dst.includes("Atlas 2 2") ? { kind: "Subset", missingBytes: 0.9 * TB } : { kind: "Missing", srcBytes: 180 * GB };
    case "review_link_files": {
      const u = (args as { url: string }).url;
      const f = (path: string, size: number, h: number) => ({ accountId: "dropboxlink_rv1", path, name: path, fileId: "", size, modified: new Date(Date.now() - h * 3600_000).toISOString() });
      const got = u.includes("cut2") ? { name: "Vada & Corin v2", files: [f("Vada & Corin HLF v2.mp4", 2.4e9, 3.2), f("Teaser v2.mp4", 3.1e8, 4)] }
        : u.includes("cut1") ? { name: "Vada & Corin", files: [f("Vada & Corin HLF.mp4", 2.6e9, 71)] }
        : u.includes("raw13") ? { name: "Vada & Corin RAW", files: [] }
        : { name: "project file", files: [f("vada & corin.drp", 2.1e7, 1), f("song.mp3", 9e6, 1)] };
      return new Promise((r) => setTimeout(() => r({ ...got, folder: u.includes("raw13") ? null : { accountId: "dropbox_northlight", path: got.name, folderId: "" } }), 500));
    }
    case "add_dropbox_link":
      if (!ACCOUNTS.some((a) => a.id === "dropboxlink_vada_corin_raw")) ACCOUNTS.push({ id: "dropboxlink_vada_corin_raw", provider: "dropbox", label: "vada_corin_raw" });
      return ACCOUNTS[ACCOUNTS.length - 1];
    case "dropbox_link_url":
      return "https://www.dropbox.com/scl/fo/raw13/a?rlkey=r&dl=0";
    case "dropbox_link_list": {
      const dir = (n: string) => ({ Name: n, Path: n, Size: -1, IsDir: true, ModTime: "", MimeType: "" });
      return new Promise((r) => setTimeout(() => r(args.path ? [{ Name: "C0012.MP4", Path: `${String(args.path)}/C0012.MP4`, Size: 4.2e9, IsDir: false, ModTime: "2026-12-12T10:00:00Z", MimeType: "video/mp4" }] : [dir("CEREMONY"), dir("PARTY")]), 500));
    }
    case "link_open": {
      const dir = (n: string) => ({ Name: n, Path: n, Size: -1, IsDir: true, ModTime: "", MimeType: "" });
      return new Promise((r) => setTimeout(() => r({ name: "Vada & Corin RAW", isFile: false, accountId: "dropboxlink_rv1", items: [dir("PARTY"), dir("CEREMONY"), { Name: "Shot list.pdf", Path: "Shot list.pdf", Size: 2.1e6, IsDir: false, ModTime: "2026-12-12T10:00:00Z", MimeType: "" }] }), 2500));
    }
    case "link_own":
      return new Promise((r) => setTimeout(() => r(String(args.url).includes("raw13") ? null : { accountId: "dropbox_northlightstudio", path: "Renders/Vada & Corin v2", folderId: "" }), 3200));
    case "dropbox_share_link":
      return new Promise((r) => setTimeout(() => r("https://www.dropbox.com/scl/fo/raw13/a?rlkey=r&dl=0"), 700));
    case "link_copy_plan":
      return new Promise((r) => setTimeout(() => r({ name: "Vada & Corin RAW", files: 412, bytes: 310 * GB }), 1200));
    case "link_copy_start":
      copying = { id: 1, url: args.url, accountId: args.accountId, name: "Vada & Corin RAW", path: "Vada & Corin RAW", files: 412, bytes: 310 * GB, doneFiles: 96, doneBytes: 74 * GB, hereBytes: 0, now: "Card A/C0012.MP4", state: "running", error: null };
      return copying;
    case "link_copy_list":
      return copying ? [copying] : [];
    case "link_copy_stop":
      return null;
    case "notion_card": {
      const t = (text: string, o: object = {}) => ({ text, ...o });
      const at = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
      const url = "https://www.dropbox.com/scl/fo/cut2/a?rlkey=k&st=1&dl=0";
      return new Promise((r) => setTimeout(() => r({
        title: "Vada & Corin HLF",
        props: [
          { name: "Clients", kind: "relation", value: ["Juniper Films"] }, { name: "Data checked", kind: "checkbox", value: false },
          { name: "tag", kind: "multi_select", value: [{ name: "HLF", color: "gray" }, { name: "trailer", color: "brown" }] },
          { name: "Date", kind: "date", value: { start: "2026-12-01", end: null } }, { name: "Due", kind: "date", value: { start: "2026-12-20T11:37:00.000Z", end: null } },
          { name: "assignee", kind: "people", value: ["Noor Aziz"] }, { name: "Priority", kind: "select", value: [{ name: "High", color: "red" }] },
          { name: "progress", kind: "status", value: [{ name: "done", color: "green" }] }, { name: "Account Manager", kind: "people", value: ["Remy Rivera"] },
          { name: "Hard Drive", kind: "multi_select", value: [{ name: "Granite 8TB", color: "yellow" }] }, { name: "Initial Project Value", kind: "number", value: 2.5 },
          { name: "start date", kind: "date", value: { start: "2026-12-08T11:37:00.000Z", end: null } }, { name: "Completion Date", kind: "date", value: null }, { name: "Reviewer Feedback", kind: "rich_text", value: null },
          { name: "Brief", kind: "rich_text", value: [t("Length: "), t("cinematic highlight film, 7 to 10 minutes", { bold: true }), t(", plus a trailer of 30 to 60 seconds.\n\nFootage part 1: "), t("we.tl/t-demo", { href: "https://we.tl/t-demo" }), t("\n\n"), t("Music:", { bold: true }), t("\nPlease suggest a few tracks first.\n\n".repeat(6))] },
        ],
        blocks: [{ kind: "paragraph", depth: 0, text: [t("PC 2 > Download")] }],
        comments: [
          { id: "1", author: "Remy Rivera", at: at(90), text: [t("@Noor Aziz", { mention: true }), t(" the client is happy with the songs, go ahead.\n\n\n")], files: [{ name: "a.png", url: "https://file.notion.so/a.png?s=1", image: true }, { name: "b.png", url: "https://file.notion.so/b.png?s=1", image: true }] },
          { id: "3", author: "FDM · Noor", at: at(4), text: [t("@Remy Rivera", { mention: true }), t("\nhttps://www.dropbox.com/scl/fo/raw13/a?rlkey=r&dl=0")], files: [], fdm: true },
          { id: "2", author: "Noor Aziz", at: at(3), text: [t(url, { href: url }), t("\n"), t("@Remy Rivera", { mention: true }), t(" changed the song and trimmed the first half. Runtime is now 6 minutes 30.")], files: [] },
        ],
      }), 600));
    }
    case "storage_sizes":
      return { video: 412 * 1024 ** 2, indexes: 35 * 1024 ** 2 };
    case "notion_image": {
      const n = (args as { url: string }).url.includes("b.png") ? ["#3b6ea5", "Second"] : ["#1c1c1f", "Elva & Roberto  511 files  22.65 GB"];
      return `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="${n[1] === "Second" ? 1800 : 260}"><rect width="100%" height="100%" fill="${n[0]}"/><text x="60" y="140" font-size="44" font-family="sans-serif" fill="white">${n[1].replace("&", "&amp;")}</text></svg>`)}`;
    }
    case "notion_delete_comment":
      return null;
    case "notion_edit_comment": {
      const a = args as { commentId: string; parts: ({ text: string } | { user: string })[] };
      return { id: a.commentId, author: "", at: "", text: a.parts.map((x) => ("user" in x ? { text: "@Noor Aziz", mention: true, user: x.user } : { text: x.text, href: (x as { link?: string }).link })), files: [], thread: "", fdm: true };
    }
    case "notion_post_comment": {
      const a = args as { parts: ({ text: string } | { user: string })[]; author: string | null; thread?: string };
      return new Promise((r) => setTimeout(() => r({ id: String(Date.now()), author: a.author ? `FDM · ${a.author}` : "FDM", at: new Date().toISOString(), text: a.parts.map((x) => ("user" in x ? { text: "@Noor Aziz", mention: true, user: x.user } : { text: x.text, href: (x as { link?: string }).link })), files: [], thread: a.thread ?? `d${Date.now()}`, fdm: true }), 700));
    }
    case "notion_review_card":
      return {
        progress: "done",
        editors: [{ id: "e1", name: "Rowan Hale" }],
        accountManagers: [{ id: "u1", name: "Remy Rivera" }],
        people: [{ id: "e1", name: "Rowan Hale" }, { id: "u1", name: "Remy Rivera" }, { id: "u2", name: "Jules Park" }, { id: "u3", name: "Noor Aziz" }],
        statuses: [
          ["Not Downloaded", "default", "To-do"], ["Downloaded", "yellow", "To-do"], ["Copied", "pink", "To-do"], ["on Hold", "red", "To-do"],
          ["In Progress", "blue", "In progress"], ["In Revision", "blue", "In progress"],
          ["first done", "green", "Complete"], ["done", "green", "Complete"], ["approved", "green", "Complete"], ["delivered", "green", "Complete"], ["success", "purple", "Complete"], ["Lost", "red", "Complete"],
        ].map(([name, color, group]) => ({ name, color, group })),
      };
    case "notion_send_review":
      return new Promise((r) => setTimeout(() => r({ commented: !!(args as { comment?: unknown }).comment, progressError: null }), 900));
    case "notion_get_progress":
      // Fresh re-read before a drive delete: the preview's delete suggestions are all delivered.
      return "success";
    case "dropbox_link_meta":
      return { name: "Raw Footage", id: "id:preview", sharedFolderId: null, isFolder: true };
    case "dropbox_find_saved":
      return null;
    case "dropbox_saved_snapshot":
      return { accounts: ["dropbox_northlightstudio"], existing: [] };
    case "get_secret":
      return null;
    default:
      return null;
  }
}

/** A week of completed downloads so Home's "Last 7 days" + history render. */
function seedHistory() {
  const KEY = "download_history_v1";
  try {
    if (localStorage.getItem(KEY)) return;
    const names = ["C0001.MP4", "A001_C009.mov", "Toast.BRAW", "DJI_0022_D.MP4", "ZOOM0001.WAV", "Selects.mov", "A002.R3D", "Final Film 4K.mp4"];
    const items = [];
    let id = 900;
    for (let d = 0; d < 7; d++) {
      const n = [3, 5, 0, 2, 6, 4, 1][d];
      for (let k = 0; k < n; k++) {
        const size = (4 + ((d * 7 + k * 13) % 30)) * GB;
        const at = now - d * 86_400_000 - k * 3_000_000;
        items.push({
          jobId: id++,
          name: names[(d + k) % names.length],
          accountId: ACCOUNTS[(d + k) % 3].id,
          dest: "/Volumes/Footage",
          size,
          status: "success",
          at,
          startedAt: at - 240_000,
          finishedAt: at,
          durationMs: 240_000,
          avgSpeed: size / 240,
        });
      }
    }
    localStorage.setItem(KEY, JSON.stringify(items));
  } catch {
    /* storage unavailable */
  }
}

export function installPreviewMock(): void {
  mockWindows("main");
  mockIPC((cmd, args) => handle(cmd, (args ?? {}) as Record<string, unknown>), { shouldMockEvents: true });
  seedHistory();
  // Live transfers: the real app starts polling when something is queued.
  setTimeout(() => {
    void import("../store/transfers").then((m) => m.useTransfers.getState().ensurePolling());
  }, 300);
  // ?theme=light|dark previews either theme without touching saved settings.
  const theme = new URLSearchParams(location.search).get("theme");
  if (theme) document.documentElement.dataset.theme = theme;
  console.info("[FDM] browser design preview - mocked backend");
}

/** localStorage flag for the dev-only "Use mock data" toggle (Tauri dev app). */
export const DEV_MOCK_KEY = "fdm_dev_mock";

/** Data commands the mock answers; everything else goes to the real backend. */
const MOCKED = new Set([
  "list_accounts",
  "account_email",
  "rc_call",
  "list_jobs",
  "index_get",
  "index_load",
  "catalog_state",
  "catalog_on",
  "catalog_look",
  "catalog_search",
  "account_search",
  "search_all_accounts",
  "account_recent",
  "get_or_create_team_drive_link",
  "get_or_create_my_drive",
  "share_info",
  "share_invite",
  "share_update",
  "share_set_link",
  "get_or_create_drive_link",
  "list_shared_drives",
  // Mock account ids match real remote names - never let these touch rclone.
  "index_start",
  "index_recrawl",
  "index_folder",
  "index_cancel",
  "index_remove",
  "index_status",
]);

/**
 * DEV-only, inside the real Tauri app (`npm run tauri dev`) with the dev menu's
 * "Use mock data" on: answer the DATA commands from the mock (accounts, files,
 * transfers, search) and pass everything else - window show/reveal, events,
 * settings, secrets - straight to the real backend, so the window plumbing can
 * never break. Not mockWindows/mockIPC: those replace ALL of IPC.
 */
export function installTauriDevMock(): void {
  // Read through the dev-only core shim (see src/dev/tauri-core-shim.ts) -
  // Tauri's __TAURI_INTERNALS__.invoke is read-only, so we never touch it.
  (globalThis as { __FDM_DEV_MOCK__?: unknown }).__FDM_DEV_MOCK__ = {
    has: (cmd: string) => MOCKED.has(cmd),
    handle: (cmd: string, args: Record<string, unknown>) => handle(cmd, args),
  };
  setTimeout(() => {
    void import("../store/transfers").then((m) => m.useTransfers.getState().ensurePolling());
  }, 300);
  console.info("[FDM] dev mock data ON - data commands mocked, the rest is live");
}

// ---- Keep the mock out of real app data ------------------------------------

const BACKUP_KEY = "fdm_dev_mock_backup";

/** Before turning mock data ON: snapshot every localStorage key (real data). */
export function snapshotRealData(): void {
  try {
    const snap: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (k !== BACKUP_KEY && k !== DEV_MOCK_KEY) snap[k] = localStorage.getItem(k) ?? "";
    }
    localStorage.setItem(BACKUP_KEY, JSON.stringify(snap));
  } catch {
    /* storage full / unavailable - mock just won't be reversible */
  }
}

/** After turning mock data OFF: put the real data back exactly (drops anything
 *  the mock session wrote - history, caches, notifications). */
export function restoreRealData(): void {
  try {
    const raw = localStorage.getItem(BACKUP_KEY);
    if (!raw) return purgeMockHistory();
    const snap = JSON.parse(raw) as Record<string, string>;
    localStorage.clear();
    for (const [k, v] of Object.entries(snap)) localStorage.setItem(k, v);
  } catch {
    purgeMockHistory();
  }
}

/** Remove transfer-history entries the mock's fake jobs left behind (for mock
 *  sessions that predate the snapshot). Matches name + account + size exactly. */
export function purgeMockHistory(): void {
  const sig = new Set(jobs().map((j) => `${j.name}|${j.accountId}|${j.totalBytes}`));
  for (const key of ["download_history_v1", "upload_history_v1"]) {
    try {
      const items = JSON.parse(localStorage.getItem(key) ?? "[]") as { name: string; accountId: string; size: number }[];
      const kept = items.filter((h) => !sig.has(`${h.name}|${h.accountId}|${h.size}`));
      if (kept.length !== items.length) localStorage.setItem(key, JSON.stringify(kept));
    } catch {
      /* ignore */
    }
  }
}
