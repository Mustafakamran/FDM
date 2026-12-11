/**
 * Editing project files → one timeline model, for the project viewer.
 *
 *   .drp     DaVinci Resolve project export: a zip of XML (timelines in SeqContainer/*.xml, their
 *            names / frame rate / resolution in MediaPool/**​/MpFolder.xml)
 *   .prproj  Premiere Pro project: gzipped XML object graph (Sequence → track groups → tracks →
 *            clip items → sub-clips), times in ticks (254,016,000,000 a second)
 *   .fcpxml  Final Cut Pro X XML (spine + connected clips on lanes, rational times like "100/2500s")
 *   .xml     Final Cut Pro 7 / Premiere / Resolve XML export (xmeml)
 *
 * Everything is read locally from the file's bytes; nothing is sent anywhere.
 */
import { gunzipSync, unzipSync, strFromU8 } from "fflate";

export type TrackKind = "video" | "audio" | "subtitle";
export interface Clip {
  name: string;
  /** Timeline position and length, in frames. */
  start: number;
  duration: number;
  /** Source in-point, in frames, when known. */
  sourceIn?: number;
  path?: string;
}
export interface Track {
  kind: TrackKind;
  name: string;
  clips: Clip[];
}
export interface Timeline {
  name: string;
  fps: number;
  width?: number;
  height?: number;
  /** Length in frames (end of the last clip). */
  duration: number;
  /** Frame number the timeline's timecode starts at (positions are shifted to start at 0). */
  tcStart: number;
  tracks: Track[];
}
export interface MediaFile {
  name: string;
  path: string;
  uses: number;
}
export interface Project {
  app: "DaVinci Resolve" | "Premiere Pro" | "Final Cut Pro" | "Final Cut Pro 7 XML";
  timelines: Timeline[];
  media: MediaFile[];
}

export async function parseProject(name: string, bytes: Uint8Array): Promise<Project> {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "drp") return parseDrp(bytes);
  if (ext === "prproj") return parsePrproj(bytes);
  const text = strFromU8(bytes);
  if (/<fcpxml[\s>]/.test(text)) return parseFcpxml(text);
  if (/<xmeml[\s>]/.test(text)) return parseXmeml(text);
  throw new Error("This XML isn't an editing timeline (Final Cut, Premiere or Resolve export).");
}

export function timecode(frames: number, fps: number): string {
  const base = Math.max(1, Math.round(fps));
  const f = Math.max(0, Math.round(frames));
  const ff = f % base;
  const s = Math.floor(f / base);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(ff)}`;
}

// ---- small XML helpers -------------------------------------------------------------------------

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] ?? m),
  );
}

/** First `<tag>text</tag>` inside `s`, decoded. */
function text(s: string, tag: string): string | undefined {
  const m = s.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return m ? decode(m[1]) : undefined;
}

function num(v: string | undefined, d = 0): number {
  const n = v === undefined ? NaN : Number(v);
  return Number.isFinite(n) ? n : d;
}

interface XNode {
  tag: string;
  attrs: Record<string, string>;
  children: XNode[];
  text: string;
  parent?: XNode;
}

/** A tiny tolerant XML tree (enough for FCPXML / xmeml exports). */
function parseXml(src: string): XNode {
  const root: XNode = { tag: "#root", attrs: {}, children: [], text: "" };
  let cur = root;
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)([^>]*?)(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[1] !== undefined) cur.text += m[1];
    else if (m[2] !== undefined) {
      // Close the nearest open element with this name (tolerates stray closes).
      let n: XNode | undefined = cur;
      while (n && n.tag !== m[2]) n = n.parent;
      if (n?.parent) cur = n.parent;
    } else if (m[3] !== undefined) {
      const attrs: Record<string, string> = {};
      for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decode(a[3] ?? a[4] ?? "");
      const node: XNode = { tag: m[3], attrs, children: [], text: "", parent: cur };
      cur.children.push(node);
      if (!m[5]) cur = node;
    } else if (m[6] !== undefined && m[6].trim()) cur.text += decode(m[6]);
  }
  return root;
}

const kids = (n: XNode | undefined, tag?: string) => (n ? n.children.filter((c) => !tag || c.tag === tag) : []);
const kid = (n: XNode | undefined, tag: string) => n?.children.find((c) => c.tag === tag);
const kidText = (n: XNode | undefined, tag: string) => kid(n, tag)?.text.trim();
function* walk(n: XNode): Generator<XNode> {
  for (const c of n.children) {
    yield c;
    yield* walk(c);
  }
}

function fileUrlToPath(u: string): string {
  let p = u.replace(/^file:\/\/(localhost)?/i, "");
  try {
    p = decodeURIComponent(p);
  } catch {
    /* keep as is */
  }
  // "/C:/..." on Windows exports
  return /^\/[A-Za-z]:\//.test(p) ? p.slice(1) : p;
}

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() || p;
}

/** Finish a timeline: shift to start at 0, sort clips, compute length, drop empty tracks. */
function finish(t: Omit<Timeline, "duration" | "tcStart">): Timeline {
  const tracks = t.tracks.filter((k) => k.clips.length);
  let min = Infinity;
  for (const k of tracks) for (const c of k.clips) min = Math.min(min, c.start);
  if (!Number.isFinite(min)) min = 0;
  let end = 0;
  for (const k of tracks) {
    for (const c of k.clips) c.start -= min;
    k.clips.sort((a, b) => a.start - b.start);
    for (const c of k.clips) end = Math.max(end, c.start + c.duration);
  }
  return { ...t, tracks, duration: end, tcStart: min };
}

function mediaOf(timelines: Timeline[], extra: string[] = []): MediaFile[] {
  const m = new Map<string, MediaFile>();
  for (const t of timelines)
    for (const k of t.tracks)
      for (const c of k.clips)
        if (c.path) {
          const e = m.get(c.path) ?? { name: baseName(c.path), path: c.path, uses: 0 };
          e.uses++;
          m.set(c.path, e);
        }
  for (const p of extra) if (!m.has(p)) m.set(p, { name: baseName(p), path: p, uses: 0 });
  return [...m.values()].sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name));
}

// ---- DaVinci Resolve ---------------------------------------------------------------------------

/** Resolve stores the frame rate as a little-endian double in hex. */
/** Resolve frame counts, sometimes with a sub-frame part: "90856|0060fdd54ac9ea3f". */
function drpFrames(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v.split("|")[0]);
  return Number.isFinite(n) ? n : undefined;
}

function drpFps(hex: string | undefined): number {
  if (!hex || hex.length < 16) return 24;
  const b = new Uint8Array(8);
  for (let i = 0; i < 8; i++) b[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const v = new DataView(b.buffer).getFloat64(0, true);
  return v > 0 && v < 1000 ? Math.round(v * 1000) / 1000 : 24;
}

function drpResolution(hex: string | undefined): { width?: number; height?: number } {
  if (!hex || hex.length < 32) return {};
  const w = parseInt(hex.slice(8, 16), 16);
  const h = parseInt(hex.slice(24, 32), 16);
  return w > 0 && h > 0 && w < 20000 && h < 20000 ? { width: w, height: h } : {};
}

function parseDrp(bytes: Uint8Array): Project {
  const files = unzipSync(bytes, { filter: (f) => f.name.endsWith(".xml") && (f.name.startsWith("SeqContainer/") || f.name.startsWith("MediaPool/")) });
  // Timeline names / rate / size, by sequence id.
  const meta = new Map<string, { name: string; fps: number; width?: number; height?: number }>();
  for (const [path, data] of Object.entries(files)) {
    if (!path.startsWith("MediaPool/")) continue;
    const s = strFromU8(data);
    // A sequence belongs to a timeline or to a compound clip (its own little timeline).
    for (const m of s.matchAll(/<Sm2Sequence DbId="([^"]+)"/g)) {
      const at = m.index ?? 0;
      const tl = s.lastIndexOf("<Sm2MpTimelineClip ", at);
      const cc = s.lastIndexOf("<Sm2MpCompoundClip ", at);
      const owner = Math.max(tl, cc);
      if (owner < 0) continue;
      const name = text(s.slice(owner, at), "Name") ?? "Timeline";
      const close = s.indexOf("</Sm2Sequence>", at);
      const after = s.slice(at, close > at ? close : at + 60000);
      meta.set(m[1], {
        name: cc > tl ? `${name} (compound clip)` : name,
        fps: drpFps(text(after, "FrameRate")),
        ...drpResolution(text(after, "Resolution")),
      });
    }
  }
  const bySeq = new Map<string, Track[]>();
  for (const [path, data] of Object.entries(files)) {
    if (!path.startsWith("SeqContainer/")) continue;
    const s = strFromU8(data);
    for (const tm of s.matchAll(/<Sm2TiTrack\b[\s\S]*?<\/Sm2TiTrack>/g)) {
      const blk = tm[0];
      const type = num(text(blk, "Type"));
      const seq = text(blk, "Sequence") ?? "";
      const kind: TrackKind = type === 1 ? "audio" : type === 2 ? "subtitle" : "video";
      const clips: Clip[] = [];
      for (const cm of blk.matchAll(/<(Sm2Ti\w*?Clip|Sm2TiGenerator\w*)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
        const c = cm[2];
        const path = text(c, "MediaFilePath") || undefined;
        const start = drpFrames(text(c, "Start"));
        if (start === undefined) continue; // no position: not on the timeline
        clips.push({
          name: text(c, "Name") || (path ? baseName(path) : "Clip"),
          start,
          duration: Math.max(1, drpFrames(text(c, "Duration")) ?? 1),
          sourceIn: drpFrames(text(c, "In")),
          path,
        });
      }
      const list = bySeq.get(seq) ?? [];
      const n = list.filter((k) => k.kind === kind).length + 1;
      list.push({ kind, name: `${kind === "video" ? "V" : kind === "audio" ? "A" : "S"}${n}`, clips });
      bySeq.set(seq, list);
    }
  }
  const timelines: Timeline[] = [];
  for (const [seq, tracks] of bySeq) {
    const m = meta.get(seq);
    const order: Record<TrackKind, number> = { video: 0, subtitle: 1, audio: 2 };
    tracks.sort((a, b) => order[a.kind] - order[b.kind]);
    const t = finish({ name: m?.name ?? "Timeline", fps: m?.fps ?? 24, width: m?.width, height: m?.height, tracks });
    if (t.tracks.length) timelines.push(t);
  }
  // Real timelines first, compound clips after, each by name.
  const isCompound = (t: Timeline) => t.name.endsWith("(compound clip)");
  timelines.sort((a, b) => Number(isCompound(a)) - Number(isCompound(b)) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!timelines.length) throw new Error("No timelines with clips were found in this project.");
  return { app: "DaVinci Resolve", timelines, media: mediaOf(timelines) };
}

// ---- Premiere Pro ------------------------------------------------------------------------------

const TICKS_PER_SECOND = 254016000000;

function parsePrproj(bytes: Uint8Array): Project {
  const s = strFromU8(gunzipSync(bytes));
  // Index the object types we need, by ObjectID / ObjectUID.
  const byId = new Map<string, string>();
  const byUid = new Map<string, string>();
  const tags = "VideoClipTrackItem|AudioClipTrackItem|SubClip|VideoTrackGroup|AudioTrackGroup|VideoClipTrack|AudioClipTrack|Sequence";
  const re = new RegExp(`<(${tags}) Object(ID|UID)="([^"]+)"[^>]*>`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const end = s.indexOf(`</${m[1]}>`, re.lastIndex);
    if (end < 0) continue;
    const blk = s.slice(m.index, end);
    (m[2] === "ID" ? byId : byUid).set(m[3], blk);
  }
  const timelines: Timeline[] = [];
  for (const [, seq] of byUid) {
    if (!seq.startsWith("<Sequence ")) continue;
    const names = [...seq.matchAll(/<Name>([^<]*)<\/Name>/g)];
    const name = names.length ? decode(names[names.length - 1][1]).trim() || "Sequence" : "Sequence";
    let ticksPerFrame = TICKS_PER_SECOND / 25;
    let width: number | undefined;
    let height: number | undefined;
    const tracks: Track[] = [];
    for (const g of seq.matchAll(/<TrackGroup\b[^>]*>[\s\S]*?<Second ObjectRef="(\d+)"\/>/g)) {
      const grp = byId.get(g[1]);
      if (!grp) continue;
      const kind: TrackKind | null = grp.startsWith("<VideoTrackGroup") ? "video" : grp.startsWith("<AudioTrackGroup") ? "audio" : null;
      if (!kind) continue;
      if (kind === "video") {
        ticksPerFrame = num(text(grp, "FrameRate"), ticksPerFrame) || ticksPerFrame;
        const rect = text(grp, "FrameRect")?.split(",").map(Number);
        if (rect?.length === 4) [width, height] = [rect[2] - rect[0], rect[3] - rect[1]];
      }
      let n = 0;
      for (const t of grp.matchAll(/<Track Index="\d+" ObjectURef="([^"]+)"\/>/g)) {
        const tr = byUid.get(t[1]);
        if (!tr) continue;
        n++;
        const clips: Clip[] = [];
        for (const it of tr.matchAll(/<TrackItem Index="\d+" ObjectRef="(\d+)"\/>/g)) {
          const item = byId.get(it[1]);
          if (!item) continue;
          const ti = item.match(/<TrackItem\b[^>]*>([\s\S]*?)<\/TrackItem>/)?.[1] ?? "";
          const start = num(text(ti, "Start"));
          const end = num(text(ti, "End"), start);
          const sub = item.match(/<SubClip ObjectRef="(\d+)"/)?.[1];
          const subName = sub ? text(byId.get(sub) ?? "", "Name") : undefined;
          clips.push({ name: subName || "Clip", start, duration: Math.max(0, end - start) });
        }
        tracks.push({ kind, name: `${kind === "video" ? "V" : "A"}${n}`, clips });
      }
    }
    // Ticks → frames.
    for (const k of tracks)
      for (const c of k.clips) {
        c.start = Math.round(c.start / ticksPerFrame);
        c.duration = Math.max(1, Math.round(c.duration / ticksPerFrame));
      }
    const fps = Math.round((TICKS_PER_SECOND / ticksPerFrame) * 1000) / 1000;
    const t = finish({ name, fps, width, height, tracks });
    if (t.tracks.length) timelines.push(t);
  }
  if (!timelines.length) throw new Error("No sequences with clips were found in this project.");
  timelines.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const paths = new Set<string>();
  for (const p of s.matchAll(/<(?:ActualMediaFilePath|FilePath)>([^<]+)<\/(?:ActualMediaFilePath|FilePath)>/g)) paths.add(decode(p[1]));
  return { app: "Premiere Pro", timelines, media: mediaOf(timelines, [...paths]) };
}

// ---- Final Cut Pro X (FCPXML) ------------------------------------------------------------------

/** "100/2500s", "3600s", "0s" → seconds. */
function rational(v: string | undefined): number {
  if (!v) return 0;
  const m = v.trim().match(/^(-?\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?s?$/);
  if (!m) return 0;
  return Number(m[1]) / (m[2] ? Number(m[2]) : 1);
}

const FCP_CLIPS = new Set(["asset-clip", "clip", "ref-clip", "mc-clip", "sync-clip", "title", "video", "audio", "spine"]);

function parseFcpxml(src: string): Project {
  const root = parseXml(src);
  const formats = new Map<string, { fps: number; width?: number; height?: number }>();
  const assets = new Map<string, { name: string; path?: string }>();
  for (const n of walk(root)) {
    if (n.tag === "format") {
      const fd = rational(n.attrs.frameDuration);
      formats.set(n.attrs.id, { fps: fd > 0 ? Math.round((1 / fd) * 1000) / 1000 : 25, width: num(n.attrs.width) || undefined, height: num(n.attrs.height) || undefined });
    } else if (n.tag === "asset") {
      const rep = kid(n, "media-rep")?.attrs.src ?? n.attrs.src;
      assets.set(n.attrs.id, { name: n.attrs.name ?? "", path: rep ? fileUrlToPath(rep) : undefined });
    }
  }
  const timelines: Timeline[] = [];
  for (const proj of walk(root)) {
    if (proj.tag !== "project") continue;
    const seq = kid(proj, "sequence");
    const spine = kid(seq, "spine");
    if (!seq || !spine) continue;
    const f = formats.get(seq.attrs.format) ?? { fps: 25 };
    const fps = f.fps;
    const lanes = new Map<number, Clip[]>();
    const add = (lane: number, c: Clip) => {
      const list = lanes.get(lane) ?? [];
      list.push(c);
      lanes.set(lane, list);
    };
    const fr = (sec: number) => Math.round(sec * fps);
    // `abs` is the timeline second where this container's local time `localStart` sits.
    const visit = (container: XNode, abs: number, localStart: number, lane: number) => {
      for (const el of container.children) {
        if (!FCP_CLIPS.has(el.tag) && el.tag !== "gap") continue;
        const elLane = el.attrs.lane !== undefined ? lane + num(el.attrs.lane) : lane;
        const at = abs + (rational(el.attrs.offset) - localStart);
        const start = rational(el.attrs.start);
        const dur = rational(el.attrs.duration);
        if (el.tag === "spine") {
          // Secondary storyline: its children are laid end to end from its offset.
          visit(el, at, 0, elLane);
          continue;
        }
        if (el.tag !== "gap") {
          const asset = el.attrs.ref ? assets.get(el.attrs.ref) : undefined;
          add(elLane, { name: el.attrs.name || asset?.name || el.tag, start: fr(at), duration: Math.max(1, fr(dur)), sourceIn: fr(start), path: asset?.path });
        }
        // Connected clips / storylines inside this clip, in its own time.
        if (el.children.some((c) => c.attrs.lane !== undefined)) visit({ ...el, children: el.children.filter((c) => c.attrs.lane !== undefined) }, at, start, elLane);
      }
    };
    visit(spine, 0, 0, 0);
    const tracks: Track[] = [...lanes.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([lane, clips]) => ({ kind: (lane < 0 ? "audio" : "video") as TrackKind, name: lane === 0 ? "Storyline" : `Lane ${lane}`, clips }));
    timelines.push(finish({ name: proj.attrs.name || "Project", fps, width: f.width, height: f.height, tracks }));
  }
  if (!timelines.length) throw new Error("No projects were found in this FCPXML.");
  return { app: "Final Cut Pro", timelines, media: mediaOf(timelines) };
}

// ---- Final Cut Pro 7 XML / Premiere / Resolve export (xmeml) -----------------------------------

function parseXmeml(src: string): Project {
  const root = parseXml(src);
  const filePaths = new Map<string, string>();
  for (const n of walk(root)) {
    if (n.tag === "file" && n.attrs.id) {
      const u = kidText(n, "pathurl");
      if (u) filePaths.set(n.attrs.id, fileUrlToPath(u));
    }
  }
  const timelines: Timeline[] = [];
  for (const seq of walk(root)) {
    if (seq.tag !== "sequence" || !kid(seq, "media")) continue;
    // Skip sequences nested inside a clip (they repeat in the export as their own sequence too).
    let p = seq.parent;
    let nested = false;
    while (p) {
      if (p.tag === "clipitem") nested = true;
      p = p.parent;
    }
    if (nested) continue;
    const rate = kid(seq, "rate");
    const tb = num(kidText(rate, "timebase"), 25);
    const ntsc = kidText(rate, "ntsc")?.toUpperCase() === "TRUE";
    const fps = ntsc ? Math.round(((tb * 1000) / 1001) * 1000) / 1000 : tb;
    const media = kid(seq, "media");
    const sc = kid(kid(kid(media, "video"), "format"), "samplecharacteristics");
    const tracks: Track[] = [];
    for (const kind of ["video", "audio"] as const) {
      kids(kid(media, kind), "track").forEach((tr, i) => {
        const clips: Clip[] = [];
        let prevEnd = 0;
        for (const ci of tr.children) {
          if (ci.tag !== "clipitem" && ci.tag !== "generatoritem") continue;
          const inP = num(kidText(ci, "in"));
          const outP = num(kidText(ci, "out"), inP);
          let start = num(kidText(ci, "start"), -1);
          let end = num(kidText(ci, "end"), -1);
          if (start < 0) start = prevEnd; // next to a transition
          if (end < 0) end = start + Math.max(1, outP - inP);
          prevEnd = end;
          const file = kid(ci, "file");
          const path = file ? (kidText(file, "pathurl") ? fileUrlToPath(kidText(file, "pathurl")!) : filePaths.get(file.attrs.id ?? "")) : undefined;
          clips.push({ name: kidText(ci, "name") || "Clip", start, duration: Math.max(1, end - start), sourceIn: inP, path });
        }
        tracks.push({ kind, name: `${kind === "video" ? "V" : "A"}${i + 1}`, clips });
      });
    }
    timelines.push(finish({ name: kidText(seq, "name") || "Sequence", fps, width: num(kidText(sc, "width")) || undefined, height: num(kidText(sc, "height")) || undefined, tracks }));
  }
  if (!timelines.length) throw new Error("No sequences were found in this XML.");
  return { app: "Final Cut Pro 7 XML", timelines, media: mediaOf(timelines) };
}
