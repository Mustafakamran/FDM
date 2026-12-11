import type React from "react";
import { fileType, fileKind, projectApp, type FileKind, type ProjectApp } from "../../lib/file-types";

/**
 * FDM's own file-browser icon set (replaces generic lucide glyphs).
 *
 *  - Folder: two-tone accent folder (darker back tab, solid front).
 *  - File: a page with a folded corner, a category glyph in the type colour and
 *    an extension label ("MP4", "BRAW", "PDF") - readable at list size, with
 *    the label dropped at tiny sizes where it can't be read.
 *
 * `size` is the icon HEIGHT in px; widths follow each shape's aspect.
 */
export function FileIcon({ name, isDir, size = 32, className = "" }: { name: string; isDir: boolean; size?: number; className?: string }) {
  if (isDir) return <FolderGlyph size={size} className={className} />;
  const ft = fileType(name, false);
  const app = projectApp(name);
  if (app)
    return <PageGlyph kind="project" ext={app.label} color={app.color} size={size} className={className} mark={<AppMark app={app} />} title={app.app} />;
  return <PageGlyph kind={fileKind(name)} ext={ft.ext} color={ft.color} size={size} className={className} />;
}

/** The file browser's folder, on its own; `badge="download"` adds a down arrow on its front. */
export function FolderIcon({ size = 32, className = "", badge }: { size?: number; className?: string; badge?: "download" }) {
  return <FolderGlyph size={size} className={className} badge={badge} />;
}

function FolderGlyph({ size, className, badge }: { size: number; className: string; badge?: "download" }) {
  return (
    <svg viewBox="0 0 48 40" height={size * 0.84} width={size} className={`shrink-0 ${className}`} aria-hidden>
      <path d="M5 2h12.5c1.1 0 2.1.5 2.8 1.3L23 6.5h20a5 5 0 0 1 5 5V35a5 5 0 0 1-5 5H5a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5Z" fill="var(--acc)" opacity="0.55" />
      <rect x="0" y="11" width="48" height="29" rx="5" fill="var(--acc)" />
      <rect x="0.5" y="11.5" width="47" height="1.5" rx="0.75" fill="#fff" opacity="0.22" />
      {badge === "download" && (
        <g data-badge="download" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M24 17.5v13" />
          <path d="M18.5 25.5 24 31l5.5-5.5" />
        </g>
      )}
    </svg>
  );
}

function PageGlyph({
  kind,
  ext,
  color,
  size,
  className,
  mark,
  title,
}: {
  kind: FileKind;
  ext: string;
  color: string;
  size: number;
  className: string;
  mark?: React.ReactNode;
  title?: string;
}) {
  const label = ext.length > 4 ? ext.slice(0, 4) : ext;
  const showLabel = size >= 24 && !!label;
  // Glyph sits higher when there's a label under it.
  const gy = showLabel ? 19 : 24;
  return (
    <svg
      viewBox="0 0 40 48"
      height={size}
      width={(size * 40) / 48}
      className={`shrink-0 ${className}`}
      {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
    >
      {/* Page */}
      <path
        d="M7 .75h18.6c.9 0 1.7.35 2.3 1l9.4 9.4c.6.6 1 1.4 1 2.3V42A5.25 5.25 0 0 1 33 47.25H7A5.25 5.25 0 0 1 1.75 42V6A5.25 5.25 0 0 1 7 .75Z"
        fill="var(--raised)"
        stroke="var(--edge-strong)"
        strokeWidth="1.5"
      />
      {/* Folded corner */}
      <path d="M26 1.5v7.5a3.5 3.5 0 0 0 3.5 3.5H37" fill="none" stroke="var(--edge-strong)" strokeWidth="1.5" strokeLinejoin="round" />
      <g transform={`translate(20 ${gy})`} fill={color} stroke={color}>
        {mark ?? <KindGlyph kind={kind} />}
      </g>
      {showLabel && (
        <>
          <rect x="6" y="31" width="28" height="11" rx="3.5" fill={color} />
          <text
            x="20"
            y="39.1"
            textAnchor="middle"
            fontSize={label.length > 3 ? 7 : 7.8}
            fontWeight="700"
            letterSpacing="0.2"
            fill="#fff"
            fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
          >
            {label}
          </text>
        </>
      )}
    </svg>
  );
}

/** Category glyph, drawn around (0,0) within roughly ±7. */
function KindGlyph({ kind }: { kind: FileKind }) {
  switch (kind) {
    case "video":
      return <path d="M-3.5-5.2v10.4c0 .8.9 1.3 1.6.8l7.6-5.2c.6-.4.6-1.2 0-1.6l-7.6-5.2c-.7-.5-1.6 0-1.6.8Z" stroke="none" />;
    case "image":
      return (
        <g stroke="none">
          <circle cx="3.8" cy="-3.6" r="1.9" />
          <path d="M-7 5.5l4.6-6.2c.4-.5 1.1-.5 1.5 0L3 4.2l1.5-1.8c.4-.5 1.1-.5 1.5 0L7.5 5.5Z" />
        </g>
      );
    case "audio":
      return (
        <g strokeWidth="2.2" strokeLinecap="round" fill="none">
          <path d="M-6-1.5v3M-3-4.5v9M0-6.5v13M3-3.5v7M6-1v2" />
        </g>
      );
    case "sheet":
      return (
        <g fill="none" strokeWidth="1.8">
          <rect x="-6.5" y="-5.5" width="13" height="11" rx="1.8" />
          <path d="M-6.5-1.5h13M-6.5 2h13M-1.5-5.5v11" />
        </g>
      );
    case "slides":
      return (
        <g fill="none" strokeWidth="1.8" strokeLinecap="round">
          <rect x="-7" y="-5.5" width="14" height="9" rx="1.8" />
          <path d="M0 3.5v3M-3 6.5h6" />
        </g>
      );
    case "pdf":
    case "doc":
      return (
        <g strokeWidth="2" strokeLinecap="round" fill="none">
          <path d="M-6-4.5h12M-6-0.5h12M-6 3.5h7.5" />
        </g>
      );
    case "archive":
      return (
        <g stroke="none">
          <rect x="-1.5" y="-7" width="3" height="2.4" rx=".6" />
          <rect x="-1.5" y="-3.6" width="3" height="2.4" rx=".6" />
          <rect x="-2.6" y="0" width="5.2" height="6" rx="1.4" />
        </g>
      );
    default:
      return null;
  }
}


/**
 * An editing app's mark in line style, drawn around (0,0) within roughly ±7 like the other
 * glyphs: Premiere / After Effects as their two letters, Resolve as three outlined petals in its
 * colours, Final Cut as an outlined clapperboard.
 */
export function AppMark({ app }: { app: ProjectApp }) {
  switch (app.mark) {
    case "pr":
    case "ae":
      return (
        <text y="4.6" textAnchor="middle" fontSize="13" fontWeight="700" letterSpacing="-0.4" stroke="none" fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif">
          {app.mark === "pr" ? "Pr" : "Ae"}
        </text>
      );
    case "resolve":
      // Petals from the Resolve outline artwork (900-unit canvas), centred and scaled to ±7.
      return (
        <g transform="scale(0.029) translate(-450 -441)" strokeWidth="54" strokeLinejoin="round" fillOpacity="0.16">
          <path stroke="#22b8e8" fill="#22b8e8" d="M450 176c64 0 112 53 112 110 0 63-61 126-103 165q-9 9-18 0c-42-39-103-102-103-165 0-57 48-110 112-110Z" />
          <path stroke="#b8c224" fill="#b8c224" d="M425 486q8 3 6 14c-14 64-41 133-78 169-40 37-103 34-143-3-49-45-49-117-7-164 49-53 118-49 222-16Z" />
          <path stroke="#ec4d4d" fill="#ec4d4d" d="M475 486q-8 3-6 14c14 64 41 133 78 169 40 37 103 34 143-3 49-45 49-117 7-164-49-53-118-49-222-16Z" />
        </g>
      );
    case "fcp":
      // A clapperboard: the board, and the striped arm raised from its left hinge.
      return (
        <g fill="none" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <rect x="-6.5" y="-0.6" width="13" height="7.6" rx="1.8" />
          <g transform="rotate(-20 -6.5 -1.4)">
            <rect x="-6.5" y="-4.4" width="13" height="2.8" rx="0.9" />
            <path d="M-3.2-4.4-1.8-1.6M0.4-4.4 1.8-1.6M4-4.4 5.4-1.6" strokeWidth="1.3" />
          </g>
        </g>
      );
  }
}
