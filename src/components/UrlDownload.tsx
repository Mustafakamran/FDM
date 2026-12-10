import { useEffect, useRef, useState } from "react";
import { Globe, Plus, X, Magnet, Send, Film, Cloud, FileDown, FileUp, Download } from "lucide-react";
import { pickOpen } from "../store/file-picker";
import { useTransfers } from "../store/transfers";
import { useToasts } from "../store/toast";
import { Button } from "./ui";
import { FeedbackButton } from "./ui/FeedbackButton";
import { MorphPopover } from "./ui/MorphPopover";
import MagnetHover from "./reactbits/Magnet";
import { pickDownloadDest } from "../lib/ingest";

/**
 * "Add web download" - a compact button that opens a dropdown with the URL input,
 * a destination-folder picker, and Download. (Replaces the always-open box so the
 * Web Downloads screen leads with the list, not a form.) Exercises the SECONDARY
 * scheduling lane (account id "http") so it never disturbs primary Drive/Dropbox.
 */
export function UrlDownload() {
  const enqueueUrl = useTransfers((s) => s.enqueueUrl);
  const enqueueTorrentFile = useTransfers((s) => s.enqueueTorrentFile);
  const toast = useToasts((s) => s.push);
  const [url, setUrl] = useState("");
  const [open_, setOpen] = useState(false);
  // Frame.io shares expose both a full-res master and proxy renditions; the user
  // picks which to pull. Ignored for every other link type.
  const [mode, setMode] = useState<"original" | "proxy">("original");
  const [proxyRes, setProxyRes] = useState<"highest" | "1080" | "720" | "smallest">("highest");
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const isFrameio = (() => {
    try {
      const h = new URL(url.trim()).hostname.toLowerCase();
      return h === "frame.io" || h.endsWith(".frame.io") || h === "f.io";
    } catch {
      return false;
    }
  })();

  useEffect(() => {
    if (open_) setTimeout(() => inputRef.current?.focus(), 0);
  }, [open_]);


  async function submit() {
    const trimmed = url.trim();
    if (!trimmed) return false;
    const dest = await pickDownloadDest();
    if (!dest) return false;
    const quality = isFrameio ? (mode === "original" ? "original" : `proxy-${proxyRes}`) : undefined;
    enqueueUrl(trimmed, dest, quality);
    toast(trimmed.toLowerCase().startsWith("magnet:") ? "Queued torrent" : "Queued download from URL", "success");
    // Let the button's check draw in before the popover folds away.
    window.setTimeout(() => {
      setUrl("");
      setOpen(false);
    }, 750);
  }

  async function addTorrentFile() {
    const files = await pickOpen({ extensions: ["torrent"], title: "Open a .torrent file", purpose: "torrent" });
    const picked = files?.[0];
    if (!picked) return;
    const dest = await pickDownloadDest();
    if (!dest) return;
    enqueueTorrentFile(picked, dest);
    toast("Queued torrent", "success");
    setOpen(false);
  }

  const kind = detectKind(url);

  return (
    <div ref={wrapRef} className="relative">
      {/* React Bits Magnet: the main action leans toward the cursor as it comes near. */}
      <MagnetHover padding={36} magnetStrength={4} maxOffset={5} scale={1.02} disabled={open_}>
        <Button variant="download" onClick={() => setOpen((o) => !o)} data-tip="Add a link" data-spark>
          <Plus size={15} /> Add download
        </Button>
      </MagnetHover>

      <MorphPopover anchorRef={wrapRef} open={open_} onClose={() => setOpen(false)} width={400} className="p-[14px]">
            <div className="flex items-start gap-2 px-0.5">
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-[var(--ink)]">Add download</div>
                <div className="truncate text-[12px] text-[var(--mut)]">Files, transfer links, video pages or magnets</div>
              </div>
              <button onClick={() => setOpen(false)} aria-label="Close" className="icon-btn -mr-1 -mt-1 h-7 w-7">
                <X size={14} />
              </button>
            </div>

            <div className="mt-3 flex h-[38px] items-center gap-2 rounded-[var(--r-ctl)] bg-[var(--well)] pl-2.5 pr-1 shadow-[inset_0_0_0_1px_var(--edge)] focus-within:shadow-[inset_0_0_0_1px_var(--edge-strong),0_0_0_3px_var(--hover)]">
              <Globe size={15} className="shrink-0 text-[var(--faint)]" />
              <input
                ref={inputRef}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void submit()}
                placeholder="Paste a link…"
                aria-label="Link to download"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)]"
              />
              {url ? (
                <button onClick={() => setUrl("")} aria-label="Clear" className="icon-btn h-7 w-7 text-[var(--mut)]">
                  <X size={14} />
                </button>
              ) : (
                // A hint, not a clipboard read: reading the clipboard from the
                // page makes macOS WebKit pop its own "Paste" permission bubble.
                <span className="mr-1.5 rounded-[6px] bg-[var(--raised)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--mut)] shadow-[var(--shadow-ring)]">
                  {navigator.platform.toLowerCase().includes("mac") ? "⌘V" : "Ctrl V"}
                </span>
              )}
            </div>

            {/* What the link was recognised as */}
            {kind && (
              <div className="mt-2 flex items-center">
                <span className="chip h-[20px] gap-1 px-2 text-[11px] font-medium">
                  <kind.Icon size={11} /> {kind.label}
                </span>
              </div>
            )}

            {isFrameio && (
              <div className="mt-3 rounded-[var(--r-inner)] bg-[var(--well)] p-2.5">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[12.5px] font-medium text-[var(--ink)]">Frame.io quality</span>
                  <span className="text-[11.5px] text-[var(--mut)]">{mode === "original" ? "Full-resolution masters" : "Smaller H.264 previews"}</span>
                </div>
                <div className="seg flex w-full">
                  {(["original", "proxy"] as const).map((m) => (
                    <button key={m} onClick={() => setMode(m)} className={`flex-1 justify-center ${mode === m ? "on" : ""}`}>
                      {m === "original" ? "Original" : "Proxy"}
                    </button>
                  ))}
                </div>
                {mode === "proxy" && (
                  <div className="seg mt-2 flex w-full">
                    {([
                      ["highest", "Highest"],
                      ["1080", "1080p"],
                      ["720", "720p"],
                      ["smallest", "Smallest"],
                    ] as const).map(([v, l]) => (
                      <button key={v} onClick={() => setProxyRes(v)} className={`flex-1 justify-center ${proxyRes === v ? "on" : ""}`}>
                        {l}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="mt-3 flex items-center justify-between">
              <button onClick={() => void addTorrentFile()} className="btn ghost h-[30px] px-2 text-[12px] text-[var(--mut)]" data-tip="Load a .torrent file from disk">
                <FileUp size={13} /> Open .torrent
              </button>
              <FeedbackButton onAction={submit} disabled={!url.trim()} className="h-[32px] px-3.5 text-[12.5px] disabled:opacity-40">
                <Download size={14} /> Download
              </FeedbackButton>
            </div>
      </MorphPopover>
    </div>
  );
}

/** Recognise what a pasted link is, for the confirmation chip. */
function detectKind(raw: string): { label: string; Icon: typeof Globe } | null {
  const t = raw.trim();
  if (!t) return null;
  if (/^magnet:/i.test(t)) return { label: "Magnet link", Icon: Magnet };
  let host = "";
  let path = "";
  try {
    const u = new URL(t);
    host = u.hostname.toLowerCase().replace(/^www\./, "");
    path = u.pathname.toLowerCase();
  } catch {
    return { label: "Not a link yet", Icon: Globe };
  }
  if (host.endsWith("wetransfer.com") || host === "we.tl") return { label: "WeTransfer", Icon: Send };
  if (host.includes("filemail")) return { label: "Filemail", Icon: Send };
  if (host === "frame.io" || host.endsWith(".frame.io") || host === "f.io") return { label: "Frame.io", Icon: Film };
  if (host.includes("mega.nz") || host.includes("mega.io")) return { label: "MEGA", Icon: Cloud };
  if (/(youtube\.com|youtu\.be|vimeo\.com|instagram\.com|tiktok\.com|facebook\.com|x\.com|twitter\.com)$/.test(host)) return { label: "Video page", Icon: Film };
  if (/\.[a-z0-9]{2,5}$/.test(path)) return { label: "Direct file", Icon: FileDown };
  return { label: "Web link", Icon: Globe };
}
