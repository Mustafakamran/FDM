import { formatBytes } from "../format";

export interface SizeRow { name: string; files: number; bytes: number; date: string }

export const filesText = (n: number) => `${n.toLocaleString("en-US")} file${n === 1 ? "" : "s"}`;
export const longDay = (iso: string) => {
  const d = new Date(iso);
  return iso && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
};

const W = 820;
const ROW = 66;
const SCALE = 2;
const TEAL = "#4fb8ac";
const LOOKS = {
  dark: { back: "#0d0d0e", ink: "#ffffff", quiet: "rgba(255,255,255,0.6)", line: "rgba(255,255,255,0.08)", sum: "rgba(255,255,255,0.14)" },
  light: { back: "#f3f3f3", ink: "#1c1c1c", quiet: "rgba(0,0,0,0.58)", line: "rgba(0,0,0,0.08)", sum: "rgba(0,0,0,0.13)" },
};

/** Cut to fit, ending in "…". */
function fit(c: CanvasRenderingContext2D, text: string, max: number): string {
  if (c.measureText(text).width <= max) return text;
  let s = text;
  while (s && c.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/**
 * The folders as a picture: name, number of files, date and size, the way Files shows them. Several
 * folders get a total. In the theme FDM is in.
 */
export function drawSizes(rows: SizeRow[], dark: boolean): string {
  const look = LOOKS[dark ? "dark" : "light"];
  const total = rows.length > 1;
  const canvas = document.createElement("canvas");
  const h = ROW * rows.length + (total ? 44 : 0);
  canvas.width = W * SCALE;
  canvas.height = h * SCALE;
  const c = canvas.getContext("2d");
  if (!c) return "";
  c.scale(SCALE, SCALE);
  const font = getComputedStyle(document.body).fontFamily || "sans-serif";
  const text = (s: string, x: number, y: number, size: number, color: string, weight = 400, align: CanvasTextAlign = "left") => {
    c.font = `${weight} ${size}px ${font}`;
    c.fillStyle = color;
    c.textAlign = align;
    c.fillText(s, x, y);
  };
  c.fillStyle = look.back;
  c.fillRect(0, 0, W, h);
  c.textBaseline = "middle";
  rows.forEach((r, i) => {
    const y = i * ROW;
    if (i) {
      c.fillStyle = look.line;
      c.fillRect(20, y, W - 40, 1);
    }
    // Folder: a darker tab behind a solid front.
    c.fillStyle = "#2f7f77";
    c.beginPath();
    c.roundRect(20, y + 17, 38, 30, 4);
    c.fill();
    c.fillStyle = TEAL;
    c.beginPath();
    c.roundRect(20, y + 24, 38, 25, 4);
    c.fill();
    c.font = `600 16px ${font}`;
    text(fit(c, r.name, 380), 74, y + 25, 16, look.ink, 600);
    text(filesText(r.files), 74, y + 46, 13, look.quiet);
    text(longDay(r.date), 590, y + ROW / 2, 14, look.quiet, 400, "right");
    text(formatBytes(r.bytes), W - 24, y + ROW / 2, 16, look.ink, 600, "right");
  });
  if (total) {
    const y = ROW * rows.length;
    c.fillStyle = look.sum;
    c.fillRect(0, y, W, 1);
    text(`${rows.length} folders · ${filesText(rows.reduce((n, r) => n + r.files, 0))}`, 74, y + 23, 13.5, look.quiet);
    text(formatBytes(rows.reduce((n, r) => n + r.bytes, 0)), W - 24, y + 23, 16, look.ink, 600, "right");
  }
  return canvas.toDataURL("image/png");
}
