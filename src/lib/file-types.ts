import {
  Folder,
  FileText,
  FileSpreadsheet,
  Presentation,
  FileImage,
  FileVideo,
  FileAudio,
  FileArchive,
  Clapperboard,
  File as FileIcon,
  type LucideIcon,
} from "lucide-react";

export interface FileType {
  Icon: LucideIcon;
  color: string;
  /** Category label ("Video", "Image"...) - used for grouping. */
  label: string;
  /** Upper-case extension ("MP4"), or "" for none / folders - shown as Type. */
  ext: string;
}

export type FileKind = "video" | "image" | "audio" | "sheet" | "slides" | "pdf" | "doc" | "archive" | "project" | "other";

const VIDEO = { kind: "video" as FileKind, Icon: FileVideo, color: "#7c93ff", label: "Video" };
const IMAGE = { kind: "image" as FileKind, Icon: FileImage, color: "#b07bdc", label: "Image" };
const AUDIO = { kind: "audio" as FileKind, Icon: FileAudio, color: "#d98ad6", label: "Audio" };
const SHEET = { kind: "sheet" as FileKind, Icon: FileSpreadsheet, color: "#3fa463", label: "Spreadsheet" };
const SLIDES = { kind: "slides" as FileKind, Icon: Presentation, color: "#e8893c", label: "Slides" };
const PDF = { kind: "pdf" as FileKind, Icon: FileText, color: "#f15b50", label: "PDF" };
const DOC = { kind: "doc" as FileKind, Icon: FileText, color: "#4a8cff", label: "Document" };
const ARCHIVE = { kind: "archive" as FileKind, Icon: FileArchive, color: "#aeb4bd", label: "Archive" };

const PROJECT = { kind: "project" as FileKind, Icon: Clapperboard, color: "#8a7cf0", label: "Project" };

const BY_EXT: Record<string, Omit<FileType, "ext"> & { kind: FileKind }> = {
  mxf: VIDEO, mov: VIDEO, mp4: VIDEO, avi: VIDEO, braw: VIDEO, r3d: VIDEO, mkv: VIDEO, m4v: VIDEO, mts: VIDEO,
  png: IMAGE, jpg: IMAGE, jpeg: IMAGE, gif: IMAGE, webp: IMAGE, bmp: IMAGE, svg: IMAGE, heic: IMAGE, heif: IMAGE,
  tiff: IMAGE, dng: IMAGE, cr2: IMAGE, cr3: IMAGE, arw: IMAGE, nef: IMAGE, raf: IMAGE, orf: IMAGE, rw2: IMAGE,
  wav: AUDIO, mp3: AUDIO, aac: AUDIO, aiff: AUDIO, flac: AUDIO,
  xlsx: SHEET, xls: SHEET, csv: SHEET, numbers: SHEET,
  pptx: SLIDES, ppt: SLIDES, key: SLIDES,
  pdf: PDF,
  doc: DOC, docx: DOC, txt: DOC, rtf: DOC, pages: DOC,
  prproj: PROJECT, drp: PROJECT, drt: PROJECT, fcpxml: PROJECT, fcpxmld: PROJECT, fcpbundle: PROJECT, aep: PROJECT,
  zip: ARCHIVE, rar: ARCHIVE, "7z": ARCHIVE, tar: ARCHIVE, gz: ARCHIVE,
};

const extOfName = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/** Resolve a colored icon + Type labels for an entry. */
export function fileType(name: string, isDir: boolean): FileType {
  if (isDir) return { Icon: Folder, color: "var(--accent)", label: "Folder", ext: "" };
  const ext = extOfName(name);
  const t = BY_EXT[ext];
  const EXT = ext.toUpperCase();
  if (t) return { Icon: t.Icon, color: t.color, label: t.label, ext: EXT };
  return { Icon: FileIcon, color: "var(--mut)", label: EXT || "File", ext: EXT };
}

/** Broad category of a file name (drives the icon glyph). */
export function fileKind(name: string): FileKind {
  return BY_EXT[extOfName(name)]?.kind ?? "other";
}

/** What the Type column shows: the extension ("MP4"), "Folder", or "File". */
export function typeText(name: string, isDir: boolean): string {
  if (isDir) return "Folder";
  return extOfName(name).toUpperCase() || "File";
}

/** The editing app a project file belongs to: drawn as a line mark inside the file icon, in the app's colour. */
export interface ProjectApp {
  app: string;
  mark: "pr" | "ae" | "resolve" | "fcp";
  color: string;
  /** Label on the icon ("PROJ" rather than a cut-off "PRPR"). */
  label: string;
}
const APPS: Record<string, ProjectApp> = {
  prproj: { app: "Premiere Pro", mark: "pr", color: "#8b7cff", label: "PROJ" },
  aep: { app: "After Effects", mark: "ae", color: "#9b7cf0", label: "AEP" },
  drp: { app: "DaVinci Resolve", mark: "resolve", color: "#3b8fd9", label: "DRP" },
  drt: { app: "DaVinci Resolve", mark: "resolve", color: "#3b8fd9", label: "DRT" },
  fcpxml: { app: "Final Cut Pro", mark: "fcp", color: "#9b5cf0", label: "FCPX" },
  fcpxmld: { app: "Final Cut Pro", mark: "fcp", color: "#9b5cf0", label: "FCPX" },
  fcpbundle: { app: "Final Cut Pro", mark: "fcp", color: "#9b5cf0", label: "FCP" },
};
export function projectApp(name: string): ProjectApp | null {
  return APPS[extOfName(name)] ?? null;
}
/** The same, from the app's name (as the project viewer reports it). */
export function projectAppByName(app: string): ProjectApp | null {
  const a = app.toLowerCase();
  if (a.includes("premiere")) return APPS.prproj;
  if (a.includes("resolve")) return APPS.drp;
  if (a.includes("final cut")) return APPS.fcpxml;
  return null;
}
