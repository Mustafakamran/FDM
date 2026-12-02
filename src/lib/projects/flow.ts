import type { ChildEntry, DriveProjectFolder, ExtDrive, NotionProject, TopEntry } from "../tauri/projects";
import { classifyLink } from "./links";
import { matchStrength } from "./match";
import { clientTokens, coupleKey, isMiscEntry, isWorkingFolder, matchClient } from "./couples";
import {
  allSourcesDone, canRemoveLocal, groupCouples, projectStage, resolveFolderClient, targetDrives, topUpDrives,
  type CoupleGroup, type LedgerEntry,
} from "./pipeline";

/** Where a project sits on the Projects page. */
export type Step = "download" | "fdm" | "check" | "editor";

const norm = (s: string) => s.trim().toLowerCase();
const CHECK = new Set(["downloaded", "copied", "copying"]);

/** FDM still has something to do or show for this ledger entry. */
export function entryActive(e: LedgerEntry | undefined): boolean {
  if (!e) return false;
  return !(projectStage(e) === "on-drive" && e.localRemoved && topUpDrives(e).length === 0);
}

/** The Notion status decides the step; a project FDM is working on is always "In FDM". */
export function stepOf(p: NotionProject, entry?: LedgerEntry): Step {
  if (entryActive(entry)) return "fdm";
  const s = norm(p.progress);
  if (s === "not downloaded") return "download";
  if (CHECK.has(s)) return "check";
  return "editor";
}

export type ActionKind =
  | "download" | "dropbox" | "open-link" | "copy" | "copy-new" | "choose-drive" | "connect-drive"
  | "busy" | "on-drive" | "client-missing" | "checking" | "no-link" | "none";

export interface Action {
  kind: ActionKind;
  label: string;
  url?: string;
  drive?: string;
  drives?: string[];
  /** on-drive: the local staging copy can be removed now. */
  canRemoveLocal?: boolean;
}

const BUSY: Record<string, string> = {
  "cloud-pending": "Waiting for Dropbox",
  downloading: "Downloading",
  copying: "Copying to drive",
};

/**
 * The one thing a row offers. Only a Not Downloaded card (or a project FDM is already handling) ever
 * gets Download / Add to Dropbox; every other Notion status gets nothing but the drive check. Pure.
 */
export function nextAction(
  p: NotionProject, entry: LedgerEntry | undefined, sources: string[], drives: ExtDrive[],
  opts: { commentsKnown?: boolean } = {},
): Action {
  const step = stepOf(p, entry);
  if (step === "check" || step === "editor") return { kind: "none", label: "" };
  const clientMissing = !p.client.trim();

  if (step === "download" || !entry) {
    if (clientMissing) return { kind: "client-missing", label: "Client is missing in Notion" };
    if (sources.length === 0) {
      return opts.commentsKnown
        ? { kind: "no-link", label: "No download link in Notion yet" }
        : { kind: "checking", label: "Checking comments…" };
    }
    return linkAction(sources);
  }

  const stage = projectStage(entry);
  const chosen = entry.chosenDrives ?? [];
  if (stage === "on-drive" && topUpDrives(entry).length === 0) {
    const on = chosen.length ? chosen : Object.keys(entry.drives);
    return {
      kind: "on-drive", label: `On ${on.join(", ")}`, drives: on,
      canRemoveLocal: canRemoveLocal(entry) && allSourcesDone(entry) && !entry.localRemoved,
    };
  }
  if (BUSY[stage]) return { kind: "busy", label: BUSY[stage] };
  if (clientMissing) return { kind: "client-missing", label: "Client is missing in Notion" };
  const pending = entry.sources.filter((s) => s.status === "todo" || s.status === "failed").map((s) => s.url);
  if (pending.length > 0) return linkAction(pending);
  if (!allSourcesDone(entry)) return { kind: "none", label: "" };

  const targets = targetDrives(p.hardDrives, drives);
  if (topUpDrives(entry).length > 0) {
    const connected = chosen.every((n) => drives.some((d) => norm(d.name) === norm(n)));
    return connected
      ? { kind: "copy-new", label: `Copy new files to ${chosen.join(", ")}`, drives: chosen }
      : { kind: "connect-drive", label: `Connect ${chosen.join(", ")}`, drives: chosen };
  }
  if (entry.needsDriveChoice && targets.connected.length > 0) return { kind: "choose-drive", label: "Choose drive" };
  if (targets.connected.length === 1) {
    const name = targets.connected[0].name;
    return { kind: "copy", label: `Copy to ${name}`, drive: name };
  }
  if (targets.connected.length > 1) return { kind: "choose-drive", label: "Choose drive" };
  return { kind: "connect-drive", label: p.hardDrives.length ? `Connect ${p.hardDrives.join(" or ")}` : "No drive on the Notion card" };
}

function linkAction(urls: string[]): Action {
  const kinds = urls.map(classifyLink);
  if (kinds.every((k) => k === "other")) return { kind: "open-link", label: "Open link", url: urls[0] };
  if (kinds.every((k) => k === "dropbox" || k === "other")) return { kind: "dropbox", label: "Add to Dropbox" };
  return { kind: "download", label: "Download" };
}

export interface Presence {
  drive: string;
  state: "on" | "maybe" | "missing" | "offline" | "scanning";
  path?: string;
}

const sameDrive = (a: string, b: string) => norm(a) === norm(b);
const sameTokens = (a: string, b: string) => clientTokens(a).join(" ") === clientTokens(b).join(" ");

/**
 * Is this project's footage on each drive named on its card? Matches a folder under the card's client
 * (by client tokens) whose couple is the same (couple key or strong name match). Pure.
 */
export function presenceOf(
  p: NotionProject, drives: ExtDrive[], scans: Record<string, DriveProjectFolder[]>, clients: string[],
): Presence[] {
  const known = [...new Set([...clients, p.client].filter((c) => c.trim()))];
  const key = coupleKey(p.name);
  return p.hardDrives.map((name) => {
    const d = drives.find((x) => sameDrive(x.name, name));
    if (!d) return { drive: name, state: "offline" };
    const folders = scans[d.path];
    if (!folders) return { drive: d.name, state: "scanning" };
    const underClient = folders.filter((f) => {
      const c = matchClient(f.client, known);
      return !!c && !!p.client.trim() && sameTokens(c, p.client);
    });
    const sameKey = (f: DriveProjectFolder) => !!key && coupleKey(f.couple) === key;
    const hit = underClient.find((f) => sameKey(f) || matchStrength(p.name, f.couple) === "strong");
    if (hit) return { drive: d.name, state: "on", path: hit.path };
    const maybe =
      underClient.find((f) => matchStrength(p.name, f.couple) === "partial") ??
      folders.find((f) => sameKey(f) || matchStrength(p.name, f.couple) === "strong");
    if (maybe) return { drive: d.name, state: "maybe", path: maybe.path };
    return { drive: d.name, state: "missing" };
  });
}

export interface DriveProject {
  child: ChildEntry;
  /** The couple's cards (film, teaser, reels…); undefined when only a partial match was found. */
  group?: CoupleGroup;
  match: "strong" | "partial";
}

export type DriveGroup =
  | {
      kind: "client";
      client: string;
      folderName: string;
      path: string;
      projects: DriveProject[];
      /** Working folders (renders, songs, references…): never projects, never deletable. */
      other: ChildEntry[];
      notInNotion: ChildEntry[];
    }
  /** A top-level folder that isn't a Notion client (but has folders in it). */
  | { kind: "unmatched"; folderName: string; path: string; children: ChildEntry[] }
  /** Apps, installers, tooling and loose files. */
  | { kind: "misc"; entries: TopEntry[] };

/**
 * A drive, structured the way the studio thinks of it: client → couple → cards, then folders that
 * aren't Notion clients, then Misc. Clients are matched by client tokens ("Aloha media" = "Aloha Media
 * Production"); couples by couple key or a name match within that client. Pure.
 */
export function groupDriveContents(tree: TopEntry[], projects: NotionProject[], clients: string[]): DriveGroup[] {
  const known = [...new Set([...clients, ...projects.map((p) => p.client)].filter((c) => c.trim()))];
  const groups = groupCouples(projects);
  const clientGroups: DriveGroup[] = [];
  const unmatched: DriveGroup[] = [];
  const misc: TopEntry[] = [];

  for (const top of tree) {
    if (!top.isDir || isMiscEntry(top.name)) {
      misc.push(top);
      continue;
    }
    // By name, else tallied from the projects inside it. An unknown folder is shown as "Not a Notion
    // client" (never hidden in Misc: Misc is only apps, installers and loose files).
    const client = resolveFolderClient(top.name, top.children.map((c) => c.name), groups, known);
    if (!client) {
      unmatched.push({ kind: "unmatched", folderName: top.name, path: top.path, children: top.children });
      continue;
    }
    const mine = groups.filter((g) => sameTokens(g.client, client));
    const out: Extract<DriveGroup, { kind: "client" }> = {
      kind: "client", client, folderName: top.name, path: top.path, projects: [], other: [], notInNotion: [],
    };
    for (const child of top.children) {
      const key = coupleKey(child.name);
      const strong = mine.filter((g) => (!!key && g.key === key) || g.cards.some((p) => matchStrength(p.name, child.name) === "strong"));
      if (strong.length === 1) {
        out.projects.push({ child, group: strong[0], match: "strong" });
        continue;
      }
      if (isWorkingFolder(child.name)) {
        out.other.push(child);
        continue;
      }
      const partial = mine.filter((g) => g.cards.some((p) => matchStrength(p.name, child.name) === "partial"));
      if (strong.length === 0 && partial.length === 1) out.projects.push({ child, group: partial[0], match: "partial" });
      else out.notInNotion.push(child);
    }
    clientGroups.push(out);
  }
  const byName = (a: { folderName: string }, b: { folderName: string }) => a.folderName.localeCompare(b.folderName, undefined, { sensitivity: "base" });
  return [
    ...(clientGroups as Array<Extract<DriveGroup, { kind: "client" }>>).sort(byName),
    ...(unmatched as Array<Extract<DriveGroup, { kind: "unmatched" }>>).sort(byName),
    ...(misc.length ? [{ kind: "misc" as const, entries: misc }] : []),
  ];
}
