import {
  Folder,
  FileText,
  FileSpreadsheet,
  Presentation,
  FileImage,
  FileVideo,
  FileAudio,
  FileArchive,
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

export type FileKind = "video" | "image" | "audio" | "sheet" | "slides" | "pdf" | "doc" | "archive" | "other";

const VIDEO = { kind: "video" as FileKind, Icon: FileVideo, color: "#7c93ff", label: "Video" };
const IMAGE = { kind: "image" as FileKind, Icon: FileImage, color: "#b07bdc", label: "Image" };
const AUDIO = { kind: "audio" as FileKind, Icon: FileAudio, color: "#d98ad6", label: "Audio" };
const SHEET = { kind: "sheet" as FileKind, Icon: FileSpreadsheet, color: "#3fa463", label: "Spreadsheet" };
const SLIDES = { kind: "slides" as FileKind, Icon: Presentation, color: "#e8893c", label: "Slides" };
const PDF = { kind: "pdf" as FileKind, Icon: FileText, color: "#f15b50", label: "PDF" };
const DOC = { kind: "doc" as FileKind, Icon: FileText, color: "#4a8cff", label: "Document" };
const ARCHIVE = { kind: "archive" as FileKind, Icon: FileArchive, color: "#aeb4bd", label: "Archive" };

const BY_EXT: Record<string, Omit<FileType, "ext"> & { kind: FileKind }> = {
  mxf: VIDEO, mov: VIDEO, mp4: VIDEO, avi: VIDEO, braw: VIDEO, r3d: VIDEO, mkv: VIDEO, m4v: VIDEO, mts: VIDEO,
  png: IMAGE, jpg: IMAGE, jpeg: IMAGE, gif: IMAGE, webp: IMAGE, bmp: IMAGE, svg: IMAGE, heic: IMAGE, heif: IMAGE,
  tiff: IMAGE, dng: IMAGE, cr2: IMAGE, cr3: IMAGE, arw: IMAGE, nef: IMAGE, raf: IMAGE, orf: IMAGE, rw2: IMAGE,
  wav: AUDIO, mp3: AUDIO, aac: AUDIO, aiff: AUDIO, flac: AUDIO,
  xlsx: SHEET, xls: SHEET, csv: SHEET, numbers: SHEET,
  pptx: SLIDES, ppt: SLIDES, key: SLIDES,
  pdf: PDF,
  doc: DOC, docx: DOC, txt: DOC, rtf: DOC, pages: DOC,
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
