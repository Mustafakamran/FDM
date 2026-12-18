import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X, Loader2, Download, Info, MoreHorizontal, ExternalLink, FolderOpen, FileArchive, FileQuestion, Link2, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Maximize2 } from "lucide-react";
import { usePreview } from "../store/preview";
import { useApp } from "../store/app";
import { useTransfers } from "../store/transfers";
import { useToasts } from "../store/toast";
import { useMediaSource } from "../lib/use-media-source";
import { ACTIONS, matches } from "../lib/shortcuts";
import { isArchive, isVideo } from "../lib/review";
import { useReview } from "../store/review";
import { useReviewDraft } from "../store/review-draft";
import { LOCAL_ACCOUNT, localDir } from "../lib/local-review";
import { listRemoteZip } from "../lib/zip-remote";
import { fileType, projectApp } from "../lib/file-types";
import { formatBytes } from "../lib/format";
import { pickDownloadDest } from "../lib/ingest";
import { openInFileManager, revealPath, listArchive, extractArchive, type DownloadItem, type ArchiveEntry } from "../lib/tauri/commands";
import { ReviewPlayer } from "./ReviewPlayer";
import { ReviewPanel, useReviewComments } from "./ReviewPanel";
import { AudioMeter } from "./AudioMeter";
import { useAudioMeter } from "../store/audio-meter";
import { dragWindow } from "../lib/window-drag";
import { fileFacts, resolutionLabel, type FileFacts } from "../lib/file-facts";
import { ShareDialog } from "./ShareDialog";
import { FileIcon } from "./ui/FileIcon";
import { PaneGlyph } from "./ui/PaneGlyph";
import { FeedbackButton } from "./ui/FeedbackButton";
import { loadRaw, saveRaw } from "../lib/persisted";
import { BusyLine } from "./ui/BusyLine";
import { DocViewer } from "./DocViewer";
import { AudioViewer } from "./AudioViewer";

const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);

/**
 * File preview - opens like a document window inside the app (theme surface, not a
 * dark cinematic overlay): images, video, audio, and PDF render in-app; archives
 * list their contents with one-click extract; other types get an info card. Its
 * title bar clears the macOS traffic lights and is draggable. Esc or the backdrop
 * edge closes. Mount ONCE near the app root; renders nothing when nothing's open.
 */
export function PreviewOverlay() {
  const current = usePreview((s) => s.current);
  const close = usePreview((s) => s.close);

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".dlg-card")) close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [current, close]);

  if (!current) return null;
  return createPortal(<PreviewBody key={`${current.accountId}:${current.target.path}`} />, document.body);
}

/** Join a folder + leaf with the folder's own separator (handles Windows paths). */
function joinPath(dir: string, name: string): string {
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  return dir.endsWith("/") || dir.endsWith("\\") ? dir + name : dir + sep + name;
}

const INFO_KEY = "viewer_info_open_v1";
const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

function PreviewBody() {
  const current = usePreview((s) => s.current)!;
  const close = usePreview((s) => s.close);
  const step = usePreview((s) => s.step);
  const wantedTab = usePreview((s) => s.tab);
  const setTab = usePreview((s) => s.setTab);
  const accounts = useApp((s) => s.accounts);
  const { accountId, target, list } = current;
  const account = accounts.find((a) => a.id === accountId);
  // Reviews are for videos: anything else only has Details.
  const canReview = isVideo(target.name);
  const tab = canReview ? wantedTab : "details";
  const index = list.findIndex((t) => t.path === target.path);
  const many = list.length > 1;

  const videoRef = useRef<HTMLVideoElement>(null);
  const meterOn = useAudioMeter((s) => s.on);
  const meterLayout = useAudioMeter((s) => s.layout);
  const [noCors, setNoCors] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [share, setShare] = useState<{ x: number; y: number } | null>(null);
  const [infoPref, setInfo] = useState(() => loadRaw(INFO_KEY, "1") === "1");
  // The Review tab always shows the sidebar (that's where comments are written).
  const info = infoPref || tab === "review";
  const [curTime, setCurTime] = useState(0);
  const [vidDur, setVidDur] = useState(0);
  const { comments } = useReviewComments(accountId, target.path);
  // Half-made marks belong to this file only.
  useEffect(() => () => useReviewDraft.getState().reset(), []);
  // Extra details from Google Drive / Dropbox (owner, resolution, camera, shared…).
  const [facts, setFacts] = useState<FileFacts | null>(null);
  useEffect(() => {
    setFacts(null);
    if (!account || (account.provider !== "drive" && account.provider !== "dropbox")) return;
    let alive = true;
    fileFacts(accountId, target.path, target.fileId)
      .then((f) => alive && setFacts(f))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [accountId, target.path, target.fileId, account]);
  const [dims, setDims] = useState<{ w: number; h: number; dur?: number } | null>(null);
  const { url, hlsUrl, isImg, isVideoFile, isAudioFile, isPdfFile, docKind, err, setErr, diag, localDest, fast } = useMediaSource(accountId, target);
  const showMeter = isVideoFile && meterOn && !err;

  const ft = fileType(target.name, false);
  const toggleInfo = () => {
    if (info && tab === "review") setTab("details");
    const next = !info;
    saveRaw(INFO_KEY, next ? "1" : "0");
    setInfo(next);
  };

  // Image zoom: null = fit to the stage; a number = scale of the natural size.
  const [zoom, setZoom] = useState<number | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // The image is always LAID OUT at its fitted size (max-w/h full) and zoomed
  // with a transform - never by making the element thousands of px wide, which
  // WebKit can fail to paint (the "zoom went blank" bug).
  const fitScale = () => {
    const el = imgRef.current;
    if (!el || !el.naturalWidth || !el.clientWidth) return 1;
    return el.clientWidth / el.naturalWidth;
  };
  const effZoom = zoom ?? fitScale();
  const setZoomTo = (z: number | null) => {
    setZoom(z === null ? null : Math.max(0.05, Math.min(8, z)));
    if (z === null) setPan({ x: 0, y: 0 });
  };
  const zoomRef = useRef(effZoom);
  zoomRef.current = effZoom;

  // Pinch (Safari gesture events on macOS) and ⌘/Ctrl+scroll zoom the image.
  // Native non-passive listeners: React's onWheel is passive, so it couldn't
  // stop the webview from zooming the WHOLE window instead.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !isImg) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      setZoom(Math.max(0.05, Math.min(8, zoomRef.current * Math.exp(-e.deltaY * 0.01))));
    };
    let start = 1;
    const gStart = (e: Event) => {
      e.preventDefault();
      start = zoomRef.current;
    };
    const gChange = (e: Event) => {
      e.preventDefault();
      const sc = (e as unknown as { scale: number }).scale || 1;
      setZoom(Math.max(0.05, Math.min(8, start * sc)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", gStart);
    el.addEventListener("gesturechange", gChange);
    el.addEventListener("gestureend", gChange);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", gStart);
      el.removeEventListener("gesturechange", gChange);
      el.removeEventListener("gestureend", gChange);
    };
  }, [isImg, url]);
  const zoomBy = (dir: 1 | -1) => {
    const cur = effZoom;
    const next = dir > 0 ? ZOOM_STEPS.find((s) => s > cur + 0.001) : [...ZOOM_STEPS].reverse().find((s) => s < cur - 0.001);
    if (next) setZoomTo(next);
  };

  // Reset per file.
  useEffect(() => {
    setZoom(null);
    setPan({ x: 0, y: 0 });
    setDims(null);
    setMenuOpen(false);
    setShare(null);
  }, [target.path]);

  // Keyboard: ← / → step, +/- zoom, 0 fit, I details.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea")) return;
      if (document.querySelector(".dlg-card")) return;
      // On a video, keys the player uses (the arrows seek) are the player's.
      if (isVideoFile && ACTIONS.some((a) => a.scope === "video" && matches(e, a.id))) return;
      if (many && matches(e, "viewer.next")) step(1);
      else if (many && matches(e, "viewer.prev")) step(-1);
      else if (isImg && matches(e, "viewer.zoomIn")) zoomBy(1);
      else if (isImg && matches(e, "viewer.zoomOut")) zoomBy(-1);
      else if (isImg && matches(e, "viewer.fit")) setZoomTo(null);
      else if (matches(e, "viewer.panel")) toggleInfo();
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [many, isImg, isVideoFile, effZoom, info, tab]);

  // The source URL resolving isn't the same as pixels on screen: keep a loader
  // up until the image decodes / the video has a first frame, and bring it back
  // while the video buffers. Keyed on the URL (a cached image can fire onLoad
  // before any reset effect would run).
  const [loadedImg, setLoadedImg] = useState<string | null>(null);
  const imgReady = !!url && loadedImg === url;
  const [vidReady, setVidReady] = useState(false);
  const [buffering, setBuffering] = useState(false);
  useEffect(() => {
    setVidReady(false);
    setBuffering(false);
  }, [url, noCors]);
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !isVideoFile || !url) return;
    const ready = () => {
      setVidReady(true);
      setBuffering(false);
    };
    const meta = () => v.videoWidth && setDims({ w: v.videoWidth, h: v.videoHeight, dur: v.duration });
    const wait = () => setBuffering(true);
    if (v.readyState >= 2) ready();
    if (v.readyState >= 1) meta();
    v.addEventListener("loadedmetadata", meta);
    v.addEventListener("loadeddata", ready);
    v.addEventListener("canplay", ready);
    v.addEventListener("playing", ready);
    v.addEventListener("waiting", wait);
    v.addEventListener("seeking", wait);
    v.addEventListener("seeked", ready);
    return () => {
      v.removeEventListener("loadedmetadata", meta);
      v.removeEventListener("loadeddata", ready);
      v.removeEventListener("canplay", ready);
      v.removeEventListener("playing", ready);
      v.removeEventListener("waiting", wait);
      v.removeEventListener("seeking", wait);
      v.removeEventListener("seeked", ready);
    };
  }, [url, hlsUrl, noCors, isVideoFile]);
  const localFile = localDest ? joinPath(localDest, target.name) : null;
  const [quick, setQuick] = useState(false);
  useEffect(() => setQuick(false), [target.path, info]);

  const download = async () => {
    setMenuOpen(false);
    const dest = await pickDownloadDest();
    if (!dest) return false;
    const item: DownloadItem = { path: target.path, name: target.name, isDir: false, size: target.size, id: target.fileId };
    useTransfers.getState().enqueue(accountId, [item], dest);
    useToasts.getState().push(`Queued ${target.name}`, "success");
  };
  const openExternal = () => {
    setMenuOpen(false);
    if (localFile) void openInFileManager(localFile);
  };
  const reveal = () => {
    setMenuOpen(false);
    if (localFile) void revealPath(localFile);
  };
  const canShare = (account?.provider === "drive" || account?.provider === "dropbox") && !account?.id.startsWith("dropboxlink_");
  const isLocal = accountId === LOCAL_ACCOUNT;
  const folder = isLocal ? localDir(target.path) : target.path.includes("/") ? target.path.slice(0, target.path.lastIndexOf("/")) : "";

  // The file facts, shown in the side panel and in the quick (i) card.
  const detailList = (
    <dl className="mt-4 flex flex-col">
      <InfoRow label="Size" value={formatBytes(target.size)} />
      <InfoRow label="Type" value={target.ext ? `${target.ext.toUpperCase()} file` : "File"} />
      {(() => {
        const w = facts?.width || dims?.w || 0;
        const h = facts?.height || dims?.h || 0;
        return w > 0 && h > 0 ? <InfoRow label="Resolution" value={resolutionLabel(w, h)} /> : null;
      })()}
      {(() => {
        const d = facts?.durationSec || (dims?.dur && Number.isFinite(dims.dur) ? dims.dur : 0);
        return d ? <InfoRow label="Duration" value={fmtDur(d)} /> : null;
      })()}
      {facts?.camera && <InfoRow label="Camera" value={facts.camera} />}
      {facts?.location && <InfoRow label="Location shot" value={facts.location} mono />}
      {/* One date: when it last changed (or, without that, when it was made). */}
      {target.modTime ? (
        <InfoRow label="Modified" value={fmtWhen(target.modTime)} />
      ) : facts?.created || facts?.takenAt ? (
        <InfoRow label="Date" value={fmtWhenLoose((facts.created || facts.takenAt)!)} />
      ) : null}
      {facts?.modifiedBy && <InfoRow label="Modified by" value={facts.modifiedBy} />}
      {facts?.owner && <InfoRow label="Owner" value={facts.owner} />}
      {facts?.shared !== undefined && (
        <InfoRow label="Sharing" value={facts.shared ? (account?.provider === "dropbox" ? "Has a share link" : "Shared") : "Private"} />
      )}
      <InfoRow label={isLocal ? "Location" : "Account"} value={isLocal ? "This computer" : account ? accountLabelOf(account) : accountId} />
      <InfoRow label="Folder" value={isLocal ? folder : folder ? `/${folder}` : "Top level"} mono />
      {localFile && !isLocal && <InfoRow label="On this computer" value={localFile} mono />}
      {facts?.description && <InfoRow label="Description" value={facts.description} />}
    </dl>
  );

  return (
    <div className="viewer animate-fade fixed inset-0 z-[120] flex bg-[#0d0d0e] text-white">
      {/* Stage */}
      <div className="group/stage relative min-w-0 flex-1">
        {/* Top bar - floats over the media; draggable, clears the traffic lights. */}
        <div
          onMouseDown={dragWindow}
          className={`absolute inset-x-0 top-0 z-20 flex h-[60px] select-none items-center gap-2 bg-gradient-to-b from-black/70 to-transparent pr-3 ${isMac ? "pl-[96px]" : "pl-3"}`}
        >
          {projectApp(target.name) ? (
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[var(--r-ctl)] bg-white/10">
              <FileIcon name={target.name} isDir={false} size={26} />
            </span>
          ) : (
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[var(--r-ctl)] bg-white/10">
              <ft.Icon size={17} style={{ color: ft.color }} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-semibold leading-tight">{target.name}</div>
            <div className="tnum truncate text-[11.5px] text-white/55">
              {many ? `${index + 1} of ${list.length} · ` : ""}
              {target.ext ? `${target.ext.toUpperCase()} · ` : ""}
              {formatBytes(target.size)}
              {localDest ? " · on this computer" : ""}
            </div>
          </div>


          {/* Share and Download live in the side panel while it's open. */}
          {canShare && !info && (
            <GlassButton
              onClick={(e) => {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setShare({ x: r.left, y: r.bottom + 8 });
              }}
              tip="Copy a share link"
            >
              <Link2 size={15} /> Share
            </GlassButton>
          )}
          {!info && !isLocal && (
            <GlassButton onClick={() => void download()} tip={localDest ? "Download again" : "Download"}>
              <Download size={15} /> Download
            </GlassButton>
          )}
          {localFile && (
            <div className="relative">
              <GlassIcon onClick={() => setMenuOpen((v) => !v)} label="More" active={menuOpen}>
                <MoreHorizontal size={17} />
              </GlassIcon>
              {menuOpen && (
                <>
                  <div className="fixed inset-0 z-0" onClick={() => setMenuOpen(false)} />
                  <div className="animate-pop absolute right-0 z-10 mt-2 w-56 rounded-[var(--r-win)] bg-[var(--raised)] p-2.5 text-[var(--ink)] shadow-[var(--shadow-pop)]">
                    <MenuItem icon={ExternalLink} label="Open in default app" onClick={openExternal} />
                    <MenuItem icon={FolderOpen} label={isMac ? "Reveal in Finder" : "Show in Explorer"} onClick={reveal} />
                  </div>
                </>
              )}
            </div>
          )}
          {/* With the side panel open, its toggle and Close move into the panel's header. */}
          {!info && (
            <>
              <span className="mx-1 h-5 w-px bg-white/15" />
              <div className="relative">
                <GlassIcon onClick={() => setQuick((q) => !q)} label="Quick details" active={quick}>
                  <Info size={17} />
                </GlassIcon>
                {quick && (
                  <>
                    <div className="fixed inset-0 z-0" onClick={() => setQuick(false)} />
                    {/* A light card of the file's facts, without opening the side panel. */}
                    <div className="animate-pop absolute right-0 z-10 mt-2 w-[320px] rounded-[var(--r-win)] bg-[var(--raised)] px-4 pb-2 pt-3 text-[var(--ink)] shadow-[var(--shadow-pop)]">
                      <div className="flex items-center gap-2.5">
                        <FileIcon name={target.name} isDir={false} size={30} />
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-semibold">{target.name}</div>
                          <div className="text-[11.5px] text-[var(--mut)]">{ft.label}</div>
                        </div>
                      </div>
                      <div className="max-h-[60vh] overflow-y-auto [&>dl]:mt-2">{detailList}</div>
                    </div>
                  </>
                )}
              </div>
              <GlassIcon onClick={toggleInfo} label="Show side panel">
                <PaneGlyph side="right" open={false} />
              </GlassIcon>
              <GlassIcon onClick={close} label="Close">
                <X size={18} />
              </GlassIcon>
            </>
          )}
        </div>

        {/* Media */}
        <div className="absolute inset-0 flex items-center justify-center overflow-hidden px-6 pb-6 pt-[68px]">
          {isImg ? (
            err ? (
              <Fallback icon={ft.Icon} title="Couldn’t load the image" body={err} onDownload={isLocal ? openExternal : download} local={isLocal} />
            ) : url ? (
              <div
                ref={stageRef}
                className={`relative flex h-full w-full items-center justify-center ${zoom !== null && effZoom > fitScale() ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}`}
                onDoubleClick={() => setZoomTo(zoom === null ? 1 : null)}
                onMouseDown={(e) => {
                  if (zoom === null) return;
                  drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
                  const move = (ev: MouseEvent) => drag.current && setPan({ x: drag.current.px + ev.clientX - drag.current.x, y: drag.current.py + ev.clientY - drag.current.y });
                  const up = () => {
                    drag.current = null;
                    window.removeEventListener("mousemove", move);
                    window.removeEventListener("mouseup", up);
                  };
                  window.addEventListener("mousemove", move);
                  window.addEventListener("mouseup", up);
                }}
              >
                <img
                  ref={imgRef}
                  key={url}
                  src={url}
                  alt={target.name}
                  draggable={false}
                  onLoad={(e) => {
                    setLoadedImg(url);
                    setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight });
                  }}
                  style={{
                    transform: zoom === null ? undefined : `translate(${pan.x}px, ${pan.y}px) scale(${effZoom / fitScale()})`,
                    transition: drag.current ? "opacity 0.3s" : "opacity 0.3s, transform 0.12s ease-out",
                  }}
                  className={`max-h-full max-w-full select-none object-contain shadow-[0_20px_60px_-20px_rgba(0,0,0,0.8)] ${imgReady ? "opacity-100" : "opacity-0"}`}
                  onError={() => setErr("This image format doesn’t decode in-app on this OS. Download it to view.")}
                />
                {!imgReady && <LoadingOverlay label="Loading image…" dark />}
              </div>
            ) : (
              <LoadingOverlay label="Opening…" dark />
            )
          ) : isAudioFile ? (
            err ? (
              <Fallback icon={ft.Icon} title="Couldn’t play this audio" body={err} onDownload={isLocal ? openExternal : download} local={isLocal} />
            ) : url ? (
              <AudioViewer key={url} url={url} name={target.name} size={target.size} onError={setErr} />
            ) : (
              <Spinner label="Opening…" />
            )
          ) : docKind ? (
            err ? (
              <Fallback icon={ft.Icon} title="Couldn’t open this file" body={err} onDownload={isLocal ? openExternal : download} local={isLocal} />
            ) : url ? (
              <DocViewer
                url={url}
                name={target.name}
                size={target.size}
                kind={docKind}
                loading={<Spinner label="Opening…" />}
                failed={(m) => <Fallback icon={ft.Icon} title="Couldn’t show this file" body={m} onDownload={isLocal ? openExternal : download} local={isLocal} />}
              />
            ) : (
              <Spinner label="Opening…" />
            )
          ) : isPdfFile ? (
            err ? (
              <Fallback icon={ft.Icon} title="Couldn’t open the PDF" body={err} onDownload={isLocal ? openExternal : download} local={isLocal} />
            ) : url ? (
              <embed src={url} type="application/pdf" className="animate-fade h-full w-full max-w-5xl rounded-[var(--r-ctl)] bg-white" />
            ) : (
              <Spinner label="Opening…" />
            )
          ) : isVideoFile ? (
            err ? (
              <Fallback icon={ft.Icon} title="Couldn’t play this file" body={err} onDownload={isLocal ? openExternal : download} local={isLocal} />
            ) : url ? (
              <div className="relative flex h-full max-h-full w-full items-center justify-center overflow-hidden rounded-[var(--r-ctl)] bg-black">
                <ReviewPlayer
                  videoRef={videoRef}
                  src={url}
                  hlsSrc={hlsUrl}
                  noCors={noCors}
                  comments={comments}
                  reviewing={tab === "review"}
                  onPin={(text, pin, time) => useReview.getState().addComment(accountId, target.path, time, text, { pin })}
                  source={fast ? "dropbox" : undefined}
                  duration={vidDur}
                  onDuration={setVidDur}
                  onTime={setCurTime}
                  onError={() => {
                    if (!noCors) setNoCors(true);
                    else setErr(diag || "The player couldn’t decode this file. Download it to review in your editor.");
                  }}
                />
                {(!vidReady || buffering) && <LoadingOverlay label={vidReady ? "Buffering…" : "Loading video…"} dark />}
              </div>
            ) : (
              <LoadingOverlay label="Opening stream…" dark />
            )
          ) : isArchive(target.name) ? (
            <ArchiveView name={target.name} size={target.size} localFile={localFile} url={url} onDownload={isLocal ? openExternal : download} />
          ) : (
            <Fallback icon={FileQuestion} title="No in-app preview" body={`.${target.ext || target.name.split(".").pop()} files can’t be previewed. Download to open.`} onDownload={isLocal ? openExternal : download} local={isLocal} />
          )}
        </div>

        {/* Prev / next */}
        {many && (
          <>
            <NavArrow side="left" onClick={() => step(-1)} />
            <NavArrow side="right" onClick={() => step(1)} />
          </>
        )}

        {/* Image zoom pill */}
        {isImg && imgReady && (
          <div className="absolute bottom-5 left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-full bg-black/60 p-1 opacity-0 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] backdrop-blur-md transition-opacity duration-200 group-hover/stage:opacity-100">
            <button onClick={() => zoomBy(-1)} aria-label="Zoom out" data-tip="Zoom out" className="grid h-8 w-8 place-items-center rounded-full text-white/80 hover:bg-white/10 hover:text-white">
              <ZoomOut size={15} />
            </button>
            <button onClick={() => setZoomTo(zoom === null ? 1 : null)} data-tip={zoom === null ? "Actual size" : "Fit"} className="tnum h-8 min-w-[56px] rounded-full px-2 text-[12px] font-medium text-white/85 hover:bg-white/10">
              {Math.round(effZoom * 100)}%
            </button>
            <button onClick={() => zoomBy(1)} aria-label="Zoom in" data-tip="Zoom in" className="grid h-8 w-8 place-items-center rounded-full text-white/80 hover:bg-white/10 hover:text-white">
              <ZoomIn size={15} />
            </button>
            <span className="mx-0.5 h-4 w-px bg-white/15" />
            <button onClick={() => setZoomTo(null)} aria-label="Fit" data-tip="Fit to window" className="grid h-8 w-8 place-items-center rounded-full text-white/80 hover:bg-white/10 hover:text-white">
              <Maximize2 size={14} />
            </button>
          </div>
        )}
      </div>

      {/* Details sidebar */}
      <aside className={`viewer-info shrink-0 overflow-hidden ${info ? "open" : ""}`}>
        <div className="flex h-full w-[var(--viewer-side)] flex-col bg-[var(--panel)] text-[var(--ink)] shadow-[-1px_0_0_var(--edge)]">
          <div className="flex h-[60px] shrink-0 items-center gap-2 px-3" onMouseDown={dragWindow}>
            <button className="icon-btn shrink-0" onClick={toggleInfo} aria-label="Hide side panel" data-tip="Hide side panel" onMouseDown={(e) => e.stopPropagation()}>
              <PaneGlyph side="right" open />
            </button>
            {!canReview && <span className="flex-1 text-center text-[13px] font-medium">Details</span>}
            {canReview && <div className="seg viewer-seg mx-auto min-w-0 max-w-[230px] flex-1" role="tablist" aria-label="Sidebar">
              <button role="tab" aria-selected={tab === "details"} className={tab === "details" ? "on" : ""} onClick={() => setTab("details")}>
                Details
              </button>
              <button role="tab" aria-selected={tab === "review"} className={tab === "review" ? "on" : ""} onClick={() => setTab("review")}>
                Review{comments.length ? <span className="tnum ml-1 opacity-60">{comments.length}</span> : null}
              </button>
            </div>}
            <button className="icon-btn shrink-0" onClick={close} aria-label="Close" data-tip="Close" onMouseDown={(e) => e.stopPropagation()}>
              <X size={17} />
            </button>
          </div>
          <div className="flex min-h-0 flex-1">
          {showMeter && meterLayout === "left" && <AudioMeter />}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {tab === "review" ? (
            <div key="review" className="viewer-tab flex min-h-0 flex-1 flex-col">
              <ReviewPanel accountId={accountId} target={target} videoRef={videoRef} curTime={curTime} isVideoFile={isVideoFile} />
            </div>
          ) : (
          <div key="details" className="viewer-tab scroll-fade min-h-0 flex-1 overflow-y-auto px-4 pb-4">
            <div className="flex items-center gap-3 rounded-[var(--r-inner)] bg-[var(--well)] p-3">
              <FileIcon name={target.name} isDir={false} size={40} />
              <div className="min-w-0">
                <div className="break-words text-[13px] font-medium leading-snug">{target.name}</div>
                <div className="mt-0.5 text-[11.5px] text-[var(--mut)]">{ft.label}</div>
              </div>
            </div>

            {detailList}

            <div className="mt-4 flex flex-col gap-2">
              {!isLocal && (
                <FeedbackButton onAction={download} className="w-full justify-center">
                  <Download size={15} /> {localDest ? "Download again" : "Download"}
                </FeedbackButton>
              )}
              {canShare && (
                <button
                  onClick={(e) => {
                    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    setShare({ x: r.left, y: r.bottom + 8 });
                  }}
                  className="btn w-full justify-center"
                >
                  <Link2 size={15} /> Share
                </button>
              )}

              {localFile && (
                <button onClick={reveal} className="btn w-full justify-center">
                  <FolderOpen size={15} /> {isMac ? "Reveal in Finder" : "Show in Explorer"}
                </button>
              )}
            </div>
          </div>
          )}
          </div>
          {showMeter && meterLayout === "right" && <AudioMeter />}
          </div>
          {showMeter && (meterLayout === "bottom" || meterLayout === "wide") && <AudioMeter />}
        </div>
      </aside>

      {share && account && (
        <ShareDialog
          account={account}
          item={{ path: target.path, id: target.fileId ?? "", isDir: false }}
          name={target.name}
          onClose={() => setShare(null)}
        />
      )}
    </div>
  );
}

function fmtWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getTime() < Date.UTC(2001, 0, 1)) return "-";
  return d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}
/** A date in any of the providers' formats (ISO, or a camera's "2026:12:04 10:00:00"); as-is if unknown. */
function fmtWhenLoose(v: string): string {
  const iso = /^\d{4}:\d{2}:\d{2} /.test(v) ? v.replace(/^(\d{4}):(\d{2}):(\d{2}) /, "$1-$2-$3T") : v;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? v : fmtWhen(d.toISOString());
}
function fmtDur(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}
function accountLabelOf(a: { label?: string; id: string }): string {
  return a.label || a.id;
}

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex gap-3 border-t border-[var(--line)] py-2.5 first:border-t-0">
      <dt className="w-[92px] shrink-0 text-[12px] text-[var(--mut)]">{label}</dt>
      <dd className={`min-w-0 flex-1 break-all text-[12.5px] text-[var(--ink)] ${mono ? "tnum" : ""}`} title={value}>
        {value}
      </dd>
    </div>
  );
}

function GlassButton({ onClick, tip, children }: { onClick: (e: React.MouseEvent) => void; tip?: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      data-tip={tip}
      className="flex h-[34px] shrink-0 items-center gap-1.5 rounded-[var(--r-ctl)] bg-white/10 px-3 text-[12.5px] font-medium text-white/90 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] backdrop-blur-md transition-colors hover:bg-white/[0.16] hover:text-white"
    >
      {children}
    </button>
  );
}

function GlassIcon({ onClick, label, active, children }: { onClick: () => void; label: string; active?: boolean; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      data-tip={label}
      className={`grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[var(--r-ctl)] transition-colors ${active ? "bg-white/[0.16] text-white" : "text-white/75 hover:bg-white/10 hover:text-white"}`}
    >
      {children}
    </button>
  );
}

function NavArrow({ side, onClick }: { side: "left" | "right"; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label={side === "left" ? "Previous file" : "Next file"}
      data-tip={side === "left" ? "Previous" : "Next"}
      className={`absolute top-1/2 z-20 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-black/50 text-white/85 opacity-0 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)] backdrop-blur-md transition-opacity duration-200 hover:bg-black/70 hover:text-white group-hover/stage:opacity-100 ${side === "left" ? "left-4" : "right-4"}`}
    >
      {side === "left" ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
    </button>
  );
}

/** Archive preview: lists a local ZIP/RAR's contents and offers one-click extract.
 *  A cloud archive must be downloaded first (can't list without random access). */
function ArchiveView({ name, size, localFile, url, onDownload }: { name: string; size: number; localFile: string | null; url: string | null; onDownload: () => unknown }) {
  const [entries, setEntries] = useState<ArchiveEntry[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // A zip still in the cloud is listed from its end; RAR / 7z need the file on disk.
  const remoteZip = !localFile && /\.zip$/i.test(name);

  useEffect(() => {
    let alive = true;
    setEntries(null);
    setErr("");
    if (localFile) {
      listArchive(localFile).then((e) => alive && setEntries(e)).catch((e) => alive && setErr(String(e)));
      return () => { alive = false; };
    }
    if (!remoteZip || !url) return;
    const ac = new AbortController();
    listRemoteZip(url, ac.signal, size)
      .then((e) => alive && setEntries(e))
      .catch((e) => alive && !ac.signal.aborted && setErr(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
      ac.abort();
    };
  }, [localFile, remoteZip, url, size]);

  if (!localFile && !remoteZip) {
    return <Fallback icon={FileArchive} title="Archive" body="Download it first - then FDM can list and extract it here." onDownload={onDownload} />;
  }

  const extract = async () => {
    if (!localFile) return;
    setBusy(true);
    try {
      const out = await extractArchive(localFile);
      useToasts.getState().push(`Extracted to “${out.split(/[\\/]/).pop()}”`, "success");
      void revealPath(out);
    } catch (e) {
      useToasts.getState().push(`Extract failed: ${e instanceof Error ? e.message : String(e)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const fileCount = entries?.filter((e) => !e.isDir).length ?? 0;

  return (
    <div className="animate-fade flex h-full max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-[var(--r-win)] bg-[var(--panel)] shadow-[var(--shadow-pop)]">
      <div className="flex items-center gap-3 border-b border-[var(--line)] px-4 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--r-ctl)] bg-[var(--soft)]"><FileArchive size={18} className="text-[var(--mut)]" /></span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-semibold text-[var(--ink)]">{name}</div>
          <div className="text-[11.5px] text-[var(--faint)]">{entries
                ? `${fileCount.toLocaleString()} file${fileCount === 1 ? "" : "s"} · ${formatBytes(entries.reduce((n, e) => n + e.size, 0))}${localFile ? "" : " · in the cloud"}`
                : err
                  ? "Couldn’t read archive"
                  : "Reading…"}</div>
        </div>
        {localFile ? (
          <button onClick={() => void extract()} disabled={busy || !!err} className="flex items-center gap-1.5 rounded-[var(--r-ctl)] border border-[var(--acc)] bg-[var(--acc)] px-3.5 py-2 text-[12.5px] font-semibold text-[var(--onacc)] hover:opacity-90 disabled:opacity-50">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <FileArchive size={14} />} {busy ? "Extracting…" : "Extract all"}
          </button>
        ) : (
          <button onClick={() => void onDownload()} className="flex items-center gap-1.5 rounded-[var(--r-ctl)] border border-[var(--acc)] bg-[var(--acc)] px-3.5 py-2 text-[12.5px] font-semibold text-[var(--onacc)] hover:opacity-90">
            <Download size={14} /> Download
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {err ? (
          <div className="px-4 py-6 text-center text-[12.5px] text-[var(--faint)]">{err}</div>
        ) : !entries ? (
          <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-[var(--faint)]"><BusyLine kind="preview" /></div>
        ) : (
          entries.filter((e) => !e.isDir).map((e) => {
            const eft = fileType(e.name.split("/").pop() || e.name, false);
            return (
              <div key={e.name} className="flex items-center gap-2.5 border-b border-[var(--line)] px-4 py-2 text-[12px]">
                <eft.Icon size={15} style={{ color: eft.color }} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate text-[var(--ink)]" title={e.name}>{e.name}</span>
                <span className="tnum shrink-0 text-[11px] text-[var(--faint)]">{formatBytes(e.size)}</span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function MenuItem({ icon: Icon, label, onClick }: { icon: typeof Download; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="menu-item">
      <Icon size={14} className="text-[var(--mut)]" /> {label}
    </button>
  );
}

/** Centered loader for media that's still arriving: a soft ring + label.
 *  Non-interactive so the player's controls stay usable underneath. */
function LoadingOverlay({ label, dark = false }: { label: string; dark?: boolean }) {
  return (
    <div className="animate-fade pointer-events-none absolute inset-0 grid place-items-center">
      <div
        className={`flex items-center gap-2.5 rounded-[var(--r-inner)] px-4 py-2.5 text-[13px] font-medium ${
          dark ? "bg-black/55 text-white/90 backdrop-blur-md" : "bg-[var(--raised)] text-[var(--ink-soft)] shadow-[var(--shadow-pop)]"
        }`}
      >
        <Loader2 size={16} className="animate-spin" />
        {label}
      </div>
    </div>
  );
}

function Spinner({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-white/60">
      <Loader2 size={16} className="animate-spin" /> {label}
    </div>
  );
}

function Fallback({ icon: Icon, title, body, onDownload, local = false }: { icon: typeof Download; title: string; body: string; onDownload: () => unknown; local?: boolean }) {
  // A file from this computer isn't downloaded - it's offered to its own app instead.
  const text = local ? body.replace(/\s*Download (it|to|first)[^.]*\./i, " Open it in its app instead.") : body;
  return (
    <div className="flex max-w-md flex-col items-center gap-3 rounded-[var(--r-win)] bg-[var(--panel)] px-10 py-12 text-center text-[var(--ink)] shadow-[var(--shadow)]">
      <span className="flex h-16 w-16 items-center justify-center rounded-[var(--r-win)] bg-[var(--soft)]"><Icon size={30} className="text-[var(--mut)]" /></span>
      <div className="text-[15px] font-semibold">{title}</div>
      <div className="text-[13px] leading-relaxed text-[var(--faint)]">{text}</div>
      <FeedbackButton onAction={onDownload} className="mt-2">
        {local ? <ExternalLink size={14} /> : <Download size={14} />} {local ? "Open in default app" : "Download"}
      </FeedbackButton>
    </div>
  );
}
