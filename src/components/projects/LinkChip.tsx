import { Link2 } from "lucide-react";
import { siBox, siDropbox, siFacebook, siGoogledrive, siIcloud, siInstagram, siMega, siTiktok, siVimeo, siWetransfer, siYoutube } from "simple-icons";
import { openWebLink } from "../../lib/tauri/commands";
import { linkLabel } from "./ProjectRow";

type Glyph = { path: string } | null;

/** The platform a link points at: its name and logo (simple-icons, CC0), or null for a generic link icon. */
export function platformOf(url: string): { label: string; glyph: Glyph } {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    // not a URL: falls through to the generic label
  }
  const is = (...d: string[]) => d.some((x) => host === x || host.endsWith(`.${x}`));
  if (is("vimeo.com")) return { label: "Vimeo", glyph: siVimeo };
  if (is("youtube.com", "youtu.be")) return { label: "YouTube", glyph: siYoutube };
  if (is("drive.google.com", "docs.google.com")) return { label: "Google Drive", glyph: siGoogledrive };
  if (is("dropbox.com", "db.tt")) return { label: "Dropbox", glyph: siDropbox };
  if (is("wetransfer.com", "we.tl")) return { label: "WeTransfer", glyph: siWetransfer };
  if (is("mega.nz", "mega.io")) return { label: "MEGA", glyph: siMega };
  if (is("instagram.com", "instagr.am")) return { label: "Instagram", glyph: siInstagram };
  if (is("facebook.com", "fb.watch")) return { label: "Facebook", glyph: siFacebook };
  if (is("tiktok.com")) return { label: "TikTok", glyph: siTiktok };
  if (is("icloud.com")) return { label: "iCloud", glyph: siIcloud };
  if (is("box.com")) return { label: "Box", glyph: siBox };
  return { label: linkLabel(url), glyph: null };
}

/** A platform's logo in the current text colour. */
export function PlatformIcon({ url, size = 12 }: { url: string; size?: number }) {
  const { glyph } = platformOf(url);
  if (!glyph) return <Link2 size={size} aria-hidden />;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d={glyph.path} />
    </svg>
  );
}

/**
 * A link on a project: platform logo + name. Hover says where it goes (and who posted it); a click
 * opens it in the default browser without selecting the row it sits in.
 */
export function LinkChip({ url, postedBy }: { url: string; postedBy?: string }) {
  const { label } = platformOf(url);
  const where = url.replace(/^https?:\/\//, "");
  const tip = `${postedBy ? `Posted by ${postedBy} · ` : ""}Open in browser · ${where.length > 60 ? `${where.slice(0, 60)}…` : where}`;
  return (
    <button
      type="button"
      aria-label={`Open ${label} link`}
      data-tip={tip}
      onClick={(e) => {
        e.stopPropagation();
        void openWebLink(url);
      }}
      className="chip link-chip"
    >
      <PlatformIcon url={url} />
      {label}
    </button>
  );
}
