import { Link2 } from "lucide-react";
import { siBox, siDropbox, siFacebook, siGoogledrive, siIcloud, siInstagram, siMega, siTiktok, siVimeo, siWetransfer, siYoutube } from "simple-icons";
import { openNotionLink } from "../../lib/tauri/commands";
import { linkLabel } from "./ProjectRow";

type Glyph = { path: string; hex: string } | null;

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
 * A platform's own colour, for its logo and a faint tint behind it. Brands that are black or white
 * (Vimeo's ink, TikTok) read as plain text instead, so they work in light and dark.
 */
export function brandColor(url: string): string | undefined {
  const g = platformOf(url).glyph;
  if (!g) return undefined;
  const hex = g.hex.toLowerCase();
  const [r, gr, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const light = (0.299 * r + 0.587 * gr + 0.114 * b) / 255;
  return light < 0.18 || light > 0.9 ? undefined : `#${hex}`;
}

/**
 * A link on a project: platform logo + name, tinted in the platform's colour. Hover says where it
 * goes (and who posted it); a click opens it in the default browser without selecting the row.
 */
export function LinkChip({ url, postedBy }: { url: string; postedBy?: string }) {
  const { label } = platformOf(url);
  const brand = brandColor(url);
  const where = url.replace(/^https?:\/\//, "");
  const tip = `${postedBy ? `Posted by ${postedBy} · ` : ""}Open in browser · ${where.length > 60 ? `${where.slice(0, 60)}…` : where}`;
  return (
    <button
      type="button"
      aria-label={`Open ${label} link`}
      data-tip={tip}
      onClick={(e) => {
        e.stopPropagation();
        void openNotionLink(url);
      }}
      className={`chip link-chip ${brand ? "is-brand" : ""}`}
      style={brand ? ({ "--brand": brand } as React.CSSProperties) : undefined}
    >
      <PlatformIcon url={url} />
      <span className="truncate">{label}</span>
    </button>
  );
}

/**
 * Links on no platform FDM knows (a client's CRM, a NAS address, a search result) folded into one
 * quiet chip, so the row shows where the footage is rather than every link on the card.
 */
export function OtherLinksChip({ urls }: { urls: string[] }) {
  const hosts = urls.map((u) => {
    try {
      return new URL(u).hostname.replace(/^www\./, "");
    } catch {
      return u;
    }
  });
  return (
    <span className="chip link-chip is-other" data-tip={hosts.join(" · ")}>
      <Link2 size={12} aria-hidden />
      {urls.length === 1 ? hosts[0] : `${urls.length} other links`}
    </span>
  );
}
