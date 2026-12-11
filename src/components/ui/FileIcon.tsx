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
  const app = projectApp(name);
  if (app) return <AppGlyph app={app} size={size} className={className} />;
  const ft = fileType(name, false);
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

function PageGlyph({ kind, ext, color, size, className }: { kind: FileKind; ext: string; color: string; size: number; className: string }) {
  const label = ext.length > 4 ? ext.slice(0, 4) : ext;
  const showLabel = size >= 24 && !!label;
  // Glyph sits higher when there's a label under it.
  const gy = showLabel ? 19 : 24;
  return (
    <svg viewBox="0 0 40 48" height={size} width={(size * 40) / 48} className={`shrink-0 ${className}`} aria-hidden>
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
        <KindGlyph kind={kind} />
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
 * An editing project's icon: a rounded tile with the app's monogram in its colours (Pr, Ae, FC),
 * Resolve's with three colour dots - FDM's own drawing, recognisable at a glance.
 */
export function AppGlyph({ app, size = 32, className = "" }: { app: ProjectApp; size?: number; className?: string }) {
  const resolve = app.mono === "DR";
  const fcp = app.mono === "FC";
  const id = `fc-${size}`;
  return (
    <svg viewBox="0 0 40 40" height={size * 0.92} width={size * 0.92} className={`shrink-0 ${className}`} aria-label={app.app} role="img">
      {fcp && (
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f2709c" />
            <stop offset="1" stopColor="#8a5cf6" />
          </linearGradient>
        </defs>
      )}
      <rect x="1" y="1" width="38" height="38" rx="9" fill={app.bg} />
      <rect x="1.5" y="1.5" width="37" height="37" rx="8.5" fill="none" stroke={resolve || fcp ? "rgba(255,255,255,0.14)" : app.fg} strokeOpacity={resolve || fcp ? 1 : 0.55} strokeWidth="1" />
      {resolve ? (
        <g>
          <circle cx="14.5" cy="15.5" r="4.6" fill="#f0a63a" />
          <circle cx="25.5" cy="15.5" r="4.6" fill="#3fb6e8" />
          <circle cx="20" cy="25" r="4.6" fill="#e5484d" />
        </g>
      ) : (
        <text
          x="20"
          y="26"
          textAnchor="middle"
          fontSize="16"
          fontWeight="700"
          letterSpacing="-0.3"
          fill={fcp ? `url(#${id})` : app.fg}
          fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
        >
          {app.mono}
        </text>
      )}
    </svg>
  );
}
