/**
 * Document previews (Word, spreadsheets / CSV, text and code, fonts): which files, how big, and
 * small helpers the viewer (components/DocViewer) uses. Files come through the same local stream
 * as video, so nothing here needs the app's core.
 */
import { extOf } from "./review";

export type DocKind = "docx" | "sheet" | "text" | "font" | "project";

const DOCX = new Set(["docx"]);
const SHEET = new Set(["xlsx", "xlsm", "xls", "ods", "csv", "tsv"]);
const TEXT = new Set([
  "txt", "md", "markdown", "log", "rtf",
  "srt", "vtt", "ass", "ssa", "sbv",
  "json", "yaml", "yml", "toml", "ini", "cfg", "conf", "env",
  "html", "htm", "css", "js", "ts", "tsx", "jsx", "py", "rb", "go", "rs", "sh", "lua", "sql",
  "edl", "xmp", "cube", "lut", "ale",
]);
const FONT = new Set(["ttf", "otf", "woff", "woff2"]);
/** Editing projects shown as a timeline (lib/timeline). Plain .xml tries that too, else text. */
const PROJECT = new Set(["drp", "prproj", "fcpxml", "xml"]);

export function docKind(name: string): DocKind | null {
  const e = extOf(name);
  if (DOCX.has(e)) return "docx";
  if (SHEET.has(e)) return "sheet";
  if (TEXT.has(e)) return "text";
  if (FONT.has(e)) return "font";
  if (PROJECT.has(e)) return "project";
  return null;
}

/** Code-ish text is shown in a monospace face; prose (txt, md, subtitles) in the UI face. */
export function isCodeLike(name: string): boolean {
  return !["txt", "md", "markdown", "rtf", "srt", "vtt", "sbv"].includes(extOf(name));
}

const MB = 1024 * 1024;
/** Whole-file formats are read in full; past these sizes we offer the download instead. */
const LIMIT: Record<DocKind, number> = { docx: 40 * MB, sheet: 30 * MB, font: 20 * MB, text: Infinity, project: 250 * MB };
/** Text reads only this much from the start of the file. */
export const TEXT_BYTES = 2 * MB;

export function docTooBig(kind: DocKind, size: number): boolean {
  return size > LIMIT[kind];
}

export function prettyJson(s: string): string {
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return s;
  }
}

/** A sheet as a rectangle of display strings, capped so a huge sheet stays quick to draw. */
export function sheetRows(raw: unknown[][], maxRows = 1000, maxCols = 60) {
  const moreRows = raw.length > maxRows;
  const body = raw.slice(0, maxRows);
  const width = body.reduce((w, r) => Math.max(w, r.length), 0);
  const cols = Math.min(width, maxCols);
  const rows = body.map((r) => Array.from({ length: cols }, (_, i) => (r[i] == null ? "" : String(r[i]))));
  // Wider rows anywhere in the sheet (not only the rows shown) mean columns were left out.
  const moreCols = raw.some((r) => r.length > cols);
  return { rows, cols, moreRows, moreCols };
}
