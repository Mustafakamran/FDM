import { jsPDF } from "jspdf";
import { timecode } from "./review";

/** One review note, with its frame (JPEG data URL) when the video could be captured. */
export interface PdfNote {
  time: number;
  text: string;
  frame?: { data: string; w: number; h: number } | null;
}

export interface ReviewPdfInput {
  fileName: string;
  /** "Dropbox · Marlin", "Google Drive · Photography" … */
  source: string;
  email?: string;
  status: "in_progress" | "reviewed";
  durationSec?: number;
  width?: number;
  height?: number;
  notes: PdfNote[];
  /** Brand colour for the header, numbers and timecodes (hex). */
  accent: string;
  date: Date;
}

const A4 = { w: 595.28, h: 841.89 };
const M = 40; // page margin
const INK: [number, number, number] = [24, 24, 27];
const MUT: [number, number, number] = [110, 110, 118];
const FAINT: [number, number, number] = [160, 160, 168];
const LINE: [number, number, number] = [229, 229, 233];
const WELL: [number, number, number] = [246, 246, 248];

/**
 * The review PDF: a header with what was reviewed, then one card per note - its frame on the
 * left (timecode on it), the note on the right - several per page, a contact sheet of every
 * frame at the end, and a footer with the file and page number on each page.
 */
export function buildReviewPdf(input: ReviewPdfInput): jsPDF {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const acc = hexToRgb(input.accent);
  const contentW = A4.w - M * 2;
  const footerY = A4.h - 28;
  const bottom = footerY - 18;

  // ---- Header -------------------------------------------------------------------------
  doc.setFillColor(...acc);
  doc.rect(0, 0, A4.w, 6, "F");
  let y = M + 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...acc);
  doc.text("REVIEW NOTES", M, y);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...MUT);
  doc.text(fmtDate(input.date), A4.w - M, y, { align: "right" });
  y += 26;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.setTextColor(...INK);
  const titleLines = doc.splitTextToSize(stripExt(input.fileName), contentW) as string[];
  doc.text(titleLines.slice(0, 2), M, y);
  y += 24 * Math.min(2, titleLines.length) - 6;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...MUT);
  const meta = [input.fileName, input.source, input.email].filter(Boolean).join("   ·   ");
  doc.text(doc.splitTextToSize(meta, contentW) as string[], M, y + 6);
  y += 22;

  // Facts row: status pill + note count + length + resolution.
  const reviewed = input.status === "reviewed";
  const pill = reviewed ? "Reviewed" : "In review";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  const pw = doc.getTextWidth(pill) + 16;
  const pillCol: [number, number, number] = reviewed ? [22, 140, 90] : acc;
  doc.setFillColor(...pillCol);
  doc.roundedRect(M, y, pw, 17, 8.5, 8.5, "F");
  doc.setTextColor(255, 255, 255);
  doc.text(pill, M + 8, y + 11.6);
  const facts = [
    `${input.notes.length} note${input.notes.length === 1 ? "" : "s"}`,
    input.durationSec ? `${timecode(input.durationSec)} long` : "",
    input.width && input.height ? `${input.width} × ${input.height}` : "",
    input.notes.length ? `${timecode(input.notes[0].time)} – ${timecode(input.notes[input.notes.length - 1].time)}` : "",
  ].filter(Boolean);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...INK);
  doc.text(facts.join("     "), M + pw + 12, y + 12);
  y += 34;
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.8);
  doc.line(M, y, A4.w - M, y);
  y += 20;

  // ---- Notes --------------------------------------------------------------------------
  const frameW = 214;
  const textX = M + frameW + 18;
  const textW = A4.w - M - textX;
  const newPage = () => {
    doc.addPage();
    y = M + 10;
  };

  if (input.notes.length === 0) {
    doc.setFontSize(11);
    doc.setTextColor(...MUT);
    doc.text("No notes were added to this review.", M, y + 10);
  }

  input.notes.forEach((n, i) => {
    // Frame box: full column width; tall (vertical) frames are capped and centred in it.
    const MAX_FH = 170;
    let fw = frameW;
    let frameH = n.frame ? Math.round(frameW * (n.frame.h / n.frame.w)) : 0;
    if (frameH > MAX_FH) {
      fw = Math.round(MAX_FH * (n.frame!.w / n.frame!.h));
      frameH = MAX_FH;
    }
    const fx = M + (frameW - fw) / 2;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10.5);
    const tw = n.frame ? textW : contentW - 40;
    const lines = doc.splitTextToSize(n.text, tw) as string[];
    const textH = 30 + lines.length * 14.5;
    const cardH = Math.max(frameH, textH);
    if (y + cardH > bottom) newPage();

    const tx = n.frame ? textX : M + 40;
    if (n.frame) {
      doc.setFillColor(...WELL);
      doc.rect(M, y, frameW, frameH, "F");
      doc.addImage(n.frame.data, "JPEG", fx, y, fw, frameH, undefined, "FAST");
      // Timecode tag on the frame's corner.
      const tc = timecode(n.time);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      const tagW = doc.getTextWidth(tc) + 12;
      doc.setFillColor(...acc);
      doc.roundedRect(M + 7, y + frameH - 22, tagW, 15, 3, 3, "F");
      doc.setTextColor(255, 255, 255);
      doc.text(tc, M + 13, y + frameH - 11.6);
    }
    // Number + timecode, then the note.
    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.setTextColor(...acc);
    doc.text(String(i + 1).padStart(2, "0"), n.frame ? tx : M, y + 13);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...MUT);
    doc.text(`at ${timecode(n.time)}`, (n.frame ? tx : M) + 26, y + 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10.5);
    doc.setTextColor(...INK);
    doc.text(lines, n.frame ? tx : M + 40, y + 32, { lineHeightFactor: 1.38 });

    y += cardH + 14;
    if (i < input.notes.length - 1 && y < bottom) {
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.6);
      doc.line(M, y - 7, A4.w - M, y - 7);
    }
  });

  // ---- Contact sheet ------------------------------------------------------------------
  const framed = input.notes.map((n, i) => ({ n, i })).filter((x) => x.n.frame);
  if (framed.length >= 2) {
    newPage();
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.setTextColor(...INK);
    doc.text("All frames", M, y + 4);
    y += 24;
    const cols = 3;
    const gap = 12;
    const cw = (contentW - gap * (cols - 1)) / cols;
    framed.forEach(({ n, i }, k) => {
      const col = k % cols;
      const ch = Math.min(Math.round(cw * (n.frame!.h / n.frame!.w)), 150);
      const iw = Math.round(ch * (n.frame!.w / n.frame!.h));
      if (col === 0 && k > 0) y += ch + 30;
      if (y + ch + 20 > bottom) newPage();
      const x = M + col * (cw + gap);
      doc.setFillColor(...WELL);
      doc.rect(x, y, cw, ch, "F");
      doc.addImage(n.frame!.data, "JPEG", x + (cw - Math.min(iw, cw)) / 2, y, Math.min(iw, cw), ch, undefined, "FAST");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(...acc);
      doc.text(String(i + 1).padStart(2, "0"), x, y + ch + 12);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(...MUT);
      doc.text(timecode(n.time), x + 16, y + ch + 12);
    });
  }

  // ---- Footer on every page -----------------------------------------------------------
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.6);
    doc.line(M, footerY - 12, A4.w - M, footerY - 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...FAINT);
    doc.text(`FDM  ·  ${input.fileName}`, M, footerY);
    doc.text(`Page ${p} of ${pages}`, A4.w - M, footerY, { align: "right" });
  }
  return doc;
}

/** A print-safe brand colour from the app's accent: very light accents (dark theme) go ink. */
export function pdfAccent(cssColor: string): string {
  const rgb = parseColor(cssColor);
  if (!rgb) return "#1f1f23";
  const [r, g, b] = rgb;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum > 0.72 ? "#1f1f23" : `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function parseColor(c: string): [number, number, number] | null {
  const s = c.trim();
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split("").map((x) => x + x).join("") : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = s.match(/rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

function hexToRgb(hex: string): [number, number, number] {
  return parseColor(hex) ?? [31, 31, 35];
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, "").trim() || name;
}

function fmtDate(d: Date): string {
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
