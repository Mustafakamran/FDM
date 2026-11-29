// FDM Downloader - content script
//
// Runs on every page. Two jobs:
//   (a) Decorate DIRECT download links (anchors whose href ends in a known
//       downloadable extension) with a small, tasteful "FDM" button that
//       appears on hover and sends { url, kind:"file" } to the background.
//   (b) On YouTube, inject a "Download with FDM" control INTO the player's
//       right-controls cluster. On other media/social sites or any generic
//       <video>, anchor a "FDM" button to the TOP-RIGHT CORNER of that
//       specific video element. Both send { url: location.href, kind:"media" }.
//
// All UI is rendered inside a single closed-ish ShadowRoot host appended to
// <html>, so the page's CSS can't clobber our styling and ours can't leak.

(function () {
  "use strict";

  // Guard against double-injection (e.g. bfcache restores, manual re-inject).
  if (window.__fdmDownloaderInjected) return;
  window.__fdmDownloaderInjected = true;

  // --------------------------------------------------------------------------
  // Config
  // --------------------------------------------------------------------------

  const DOWNLOADABLE_EXTS = new Set([
    // archives
    "zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz",
    // video
    "mp4", "mov", "mkv", "webm", "avi", "flv", "m4v", "wmv", "mpg", "mpeg",
    // audio
    "mp3", "wav", "flac", "aac", "ogg", "m4a", "wma", "aiff",
    // docs
    "pdf", "epub", "mobi",
    // disk images / installers
    "dmg", "exe", "iso", "msi", "pkg", "deb", "rpm", "appimage", "apk",
    // images / design
    "jpg", "jpeg", "png", "gif", "webp", "bmp", "tiff", "svg",
    "psd", "ai", "eps", "raw", "cr2", "nef", "arw", "dng",
    // data / misc
    "csv", "json", "xml", "sql", "bin", "img",
  ]);

  // Hostnames where a whole-page "media" download (yt-dlp) makes sense.
  const MEDIA_HOSTS = [
    "youtube.com", "youtu.be", "m.youtube.com",
    "instagram.com",
    "tiktok.com",
    "x.com", "twitter.com", "mobile.twitter.com",
    "facebook.com", "fb.watch", "m.facebook.com",
    "vimeo.com",
    "dailymotion.com",
    "twitch.tv",
    "reddit.com",
    "soundcloud.com",
    "bilibili.com",
    "pinterest.com",
    "linkedin.com",
  ];

  // --------------------------------------------------------------------------
  // Messaging
  // --------------------------------------------------------------------------

  function send(url, kind, onResult) {
    try {
      chrome.runtime.sendMessage(
        { type: "fdm:send", url, kind, referrer: location.href },
        (res) => {
          // chrome.runtime.lastError is read to avoid "Unchecked runtime.lastError".
          const err = chrome.runtime.lastError;
          if (typeof onResult === "function") onResult(err ? { ok: false } : res);
        }
      );
    } catch (_) {
      if (typeof onResult === "function") onResult({ ok: false });
    }
  }

  // --------------------------------------------------------------------------
  // Shadow host + styles
  // --------------------------------------------------------------------------

  const host = document.createElement("div");
  host.id = "fdm-downloader-host";
  // Keep the host itself out of the page's layout/flow entirely.
  host.style.cssText =
    "all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;";
  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  // FDM design system v3 (hardcoded - the extension can't read app CSS vars):
  // tone-on-tone surfaces with a 1px edge highlight, concentric radii, SVG
  // icons. Follows the OS light/dark theme like the popup.
  style.textContent = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .fdm-layer {
      --panel: #1f1f1f; --well: #292929; --raised: #303030;
      --edge: rgba(255,255,255,.1); --ink: #f3f3f3; --mut: #a1a1a1;
      --acc: #f3f3f3; --onacc: #141414; --ok: #3ccf74; --err: #f0616a;
      --shadow: 0 0 0 1px var(--edge), 0 1px 0 rgba(255,255,255,.05) inset, 0 12px 32px -12px rgba(0,0,0,.7);
      --ease: cubic-bezier(.32,.72,0,1);
      font: 600 12px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
    }
    @media (prefers-color-scheme: light) {
      .fdm-layer {
        --panel: #ffffff; --well: #eaeaea; --raised: #ffffff;
        --edge: rgba(0,0,0,.12); --ink: #1c1c1c; --mut: #6b6b6b;
        --acc: #1c1c1c; --onacc: #ffffff; --ok: #16a34a; --err: #e5484d;
        --shadow: 0 0 0 1px var(--edge), 0 12px 28px -12px rgba(0,0,0,.28);
      }
    }
    .fdm-ico { width: 14px; height: 14px; flex: none; display: block; }
    .fdm-spin { animation: fdm-spin .8s linear infinite; }
    @keyframes fdm-spin { to { transform: rotate(360deg); } }

    /* Shared hover button (direct-download links + large images). */
    .fdm-btn {
      position: absolute; display: inline-flex; align-items: center; gap: 6px;
      height: 28px; padding: 0 10px 0 8px; font: inherit; color: var(--ink);
      background: var(--panel); border: 0; border-radius: 10px; box-shadow: var(--shadow);
      cursor: pointer; white-space: nowrap; user-select: none; pointer-events: auto;
      opacity: 0; transform: translateY(-3px) scale(.96);
      transition: opacity .16s ease, transform .3s var(--ease), background .15s ease, color .15s ease;
    }
    .fdm-btn.fdm-show { opacity: 1; transform: none; }
    .fdm-btn:hover { background: var(--raised); }
    .fdm-btn:active { transform: scale(.97); }
    .fdm-btn.fdm-ok { color: var(--ok); }
    .fdm-btn.fdm-fail { color: var(--err); }

    /* Compact accent button on a video's top-right corner. */
    .fdm-vbtn {
      position: absolute; display: inline-flex; align-items: center; gap: 6px;
      height: 32px; padding: 0 12px 0 10px; font: inherit; font-size: 12.5px;
      color: var(--onacc); background: var(--acc); border: 0; border-radius: 10px;
      box-shadow: 0 8px 22px -8px rgba(0,0,0,.6);
      cursor: pointer; pointer-events: auto; user-select: none; white-space: nowrap;
      transition: transform .3s var(--ease), opacity .15s ease, background .15s ease;
    }
    .fdm-vbtn:hover { transform: translateY(-1px); }
    .fdm-vbtn:active { transform: scale(.97); }
    .fdm-vbtn.fdm-ok { background: var(--ok); color: #0b0b0b; }
    .fdm-vbtn.fdm-fail { background: var(--err); color: #0b0b0b; }

    /* Toast: badge + title + detail, bottom-right. */
    .fdm-toast {
      position: fixed; right: 18px; bottom: 18px; max-width: 320px;
      display: flex; align-items: center; gap: 10px;
      color: var(--ink); background: var(--panel); border-radius: 12px; box-shadow: var(--shadow);
      padding: 9px 14px 9px 9px; pointer-events: none;
      opacity: 0; transform: translateY(10px) scale(.97);
      transition: opacity .18s ease, transform .36s var(--ease);
    }
    .fdm-toast.fdm-show { opacity: 1; transform: none; }
    .fdm-badge {
      width: 26px; height: 26px; flex: none; border-radius: 50%;
      display: grid; place-items: center; background: var(--well); color: var(--mut);
    }
    .fdm-toast.fdm-ok .fdm-badge { background: color-mix(in srgb, var(--ok) 18%, transparent); color: var(--ok); }
    .fdm-toast.fdm-fail .fdm-badge { background: color-mix(in srgb, var(--err) 16%, transparent); color: var(--err); }
    .fdm-ttext { min-width: 0; }
    .fdm-tmsg { font-size: 12.5px; line-height: 1.25; }
    .fdm-tsub { margin-top: 2px; font-weight: 500; font-size: 11.5px; line-height: 1.25; color: var(--mut);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .fdm-tsub:empty { display: none; }
  `;
  shadow.appendChild(style);

  const layer = document.createElement("div");
  layer.className = "fdm-layer";
  shadow.appendChild(layer);

  /** Last path segment of a URL, decoded - for the toast's detail line. */
  function nameFromUrl(u) {
    try {
      const seg = new URL(u).pathname.split("/").filter(Boolean).pop() || new URL(u).hostname;
      return decodeURIComponent(seg).slice(0, 80);
    } catch {
      return "";
    }
  }

  // Inline SVG icons (no emoji/text glyphs).
  const ICON = {
    down: '<svg class="fdm-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>',
    wait: '<svg class="fdm-ico fdm-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.2-8.6"/></svg>',
    ok: '<svg class="fdm-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    fail: '<svg class="fdm-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><path d="M12 7v6M12 17h.01"/></svg>',
  };
  const btnHTML = (icon, label) => `${ICON[icon]}<span class="fdm-vlabel">${label}</span>`;

  function mountHost() {
    if (!host.isConnected) {
      (document.documentElement || document.body).appendChild(host);
    }
  }

  // --------------------------------------------------------------------------
  // Toast (transient FDM-styled feedback, bottom-right of the viewport)
  // --------------------------------------------------------------------------

  const toast = document.createElement("div");
  toast.className = "fdm-toast";
  toast.innerHTML = `<span class="fdm-badge"></span><span class="fdm-ttext"><div class="fdm-tmsg"></div><div class="fdm-tsub"></div></span>`;
  layer.appendChild(toast);
  const toastMsg = toast.querySelector(".fdm-tmsg");
  const toastSub = toast.querySelector(".fdm-tsub");
  const toastBadge = toast.querySelector(".fdm-badge");
  let toastTimer = null;

  function showToast(text, state, detail) {
    mountHost();
    toast.classList.remove("fdm-ok", "fdm-fail");
    if (state === "ok") toast.classList.add("fdm-ok");
    else if (state === "fail") toast.classList.add("fdm-fail");
    toastBadge.innerHTML = ICON[state === "ok" ? "ok" : state === "fail" ? "fail" : "down"];
    toastMsg.textContent = text;
    toastSub.textContent = detail || "";
    toast.classList.add("fdm-show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove("fdm-show");
    }, 2600);
  }

  // --------------------------------------------------------------------------
  // (a) Hover "FDM" buttons - for direct-download links AND large images
  //
  // ONE shared button element follows the hovered target. This is far lighter
  // than injecting a button per-element on large pages (Google Images, Drive
  // grids, etc.). The hovered target can be:
  //   - an <a href> whose URL ends in a known downloadable extension, OR
  //   - a large <img> (we grab its current src as kind:"file").
  // --------------------------------------------------------------------------

  const linkBtn = document.createElement("button");
  linkBtn.className = "fdm-btn";
  linkBtn.type = "button";
  linkBtn.innerHTML = btnHTML("down", "FDM");
  layer.appendChild(linkBtn);

  // The element the shared button is currently attached to, plus the resolved
  // URL + kind to send when clicked. el is the DOM node we track for position.
  let currentTarget = null; // { el, url, kind }
  let hideTimer = null;

  function isDownloadableHref(href) {
    if (!href) return false;
    let u;
    try {
      u = new URL(href, location.href);
    } catch (_) {
      return false;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    // Strip query/hash, take the last path segment's extension.
    const path = u.pathname;
    const lastDot = path.lastIndexOf(".");
    if (lastDot < 0) return false;
    const ext = path.slice(lastDot + 1).toLowerCase();
    return DOWNLOADABLE_EXTS.has(ext);
  }

  // Minimum rendered size for an <img> to get a grab button. Skips icons,
  // sprites, tracking pixels, avatars, etc.
  const MIN_IMG_W = 120;
  const MIN_IMG_H = 120;

  // Resolve the best downloadable URL for an <img>. Prefers currentSrc (the
  // actually-rendered source from srcset), falls back to src. Rejects
  // data:/blob: which FDM can't fetch over the network.
  function imageUrl(img) {
    const raw = img.currentSrc || img.src || "";
    if (!raw) return null;
    let u;
    try {
      u = new URL(raw, location.href);
    } catch (_) {
      return null;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.href;
  }

  function isGrabbableImage(img) {
    if (!img || img.tagName !== "IMG") return false;
    if (!imageUrl(img)) return false;
    const r = img.getBoundingClientRect();
    return r.width >= MIN_IMG_W && r.height >= MIN_IMG_H;
  }

  function positionButton(el) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    // Place at the top-right corner of the element, nudged slightly inward.
    const btnW = linkBtn.offsetWidth || 56;
    let left = r.right - btnW - 4;
    let top = r.top + 4;
    // Keep it on-screen. Coordinates are viewport-relative: the layer lives
    // inside a position:fixed host, so absolute offsets match
    // getBoundingClientRect() directly (no scroll offset needed).
    left = Math.max(2, Math.min(left, window.innerWidth - btnW - 2));
    top = Math.max(2, top);
    linkBtn.style.left = `${left}px`;
    linkBtn.style.top = `${top}px`;
    return true;
  }

  function showButtonFor(target) {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    currentTarget = target;
    mountHost();
    linkBtn.classList.remove("fdm-ok", "fdm-fail");
    linkBtn.innerHTML = btnHTML("down", "FDM");
    if (positionButton(target.el)) {
      linkBtn.classList.add("fdm-show");
    }
  }

  function scheduleHide() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      linkBtn.classList.remove("fdm-show");
      currentTarget = null;
    }, 220);
  }

  // Resolve the hovered DOM node to a grab target (anchor link or image), or
  // null if neither applies. Anchors win over images they may wrap.
  function targetFromNode(node) {
    if (!node || !node.closest) return null;
    const anchor = node.closest("a[href]");
    if (anchor && isDownloadableHref(anchor.href)) {
      return { el: anchor, url: anchor.href, kind: "file" };
    }
    const img = node.tagName === "IMG" ? node : node.closest("img");
    if (img && isGrabbableImage(img)) {
      const url = imageUrl(img);
      if (url) return { el: img, url, kind: "file" };
    }
    return null;
  }

  // Delegate hover detection on the document.
  document.addEventListener(
    "mouseover",
    (e) => {
      const target = targetFromNode(e.target);
      if (target) showButtonFor(target);
    },
    true
  );

  document.addEventListener(
    "mouseout",
    (e) => {
      // Only hide if we're leaving the tracked element and not entering the button.
      const to = e.relatedTarget;
      if (to && (to === linkBtn || (to.closest && to.closest("#fdm-downloader-host")))) return;
      if (!currentTarget) return;
      const from = e.target;
      if (from && currentTarget.el && (from === currentTarget.el || (from.contains && from.contains(currentTarget.el)) || (currentTarget.el.contains && currentTarget.el.contains(from)))) {
        scheduleHide();
      }
    },
    true
  );

  linkBtn.addEventListener("mouseenter", () => {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  });
  linkBtn.addEventListener("mouseleave", scheduleHide);

  linkBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!currentTarget) return;
    const { url, kind } = currentTarget;
    linkBtn.innerHTML = btnHTML("wait", "Sending");
    send(url, kind || "file", (res) => {
      if (res && res.ok) {
        linkBtn.classList.add("fdm-ok");
        linkBtn.innerHTML = btnHTML("ok", "Sent");
        showToast("Sent to FDM", "ok", nameFromUrl(url));
      } else {
        linkBtn.classList.add("fdm-fail");
        linkBtn.innerHTML = btnHTML("fail", "Failed");
        showToast("Couldn’t reach FDM", "fail", "Open the FDM app and try again");
      }
      setTimeout(() => {
        linkBtn.classList.remove("fdm-ok", "fdm-fail");
        linkBtn.classList.remove("fdm-show");
        currentTarget = null;
      }, 1400);
    });
  });

  // Keep the button glued to its target while scrolling.
  window.addEventListener(
    "scroll",
    () => {
      if (currentTarget && linkBtn.classList.contains("fdm-show")) {
        if (!positionButton(currentTarget.el)) {
          linkBtn.classList.remove("fdm-show");
          currentTarget = null;
        }
      }
    },
    true
  );

  // --------------------------------------------------------------------------
  // (b) Media "Download with FDM" button
  //
  // Two placements, IDM-style:
  //   - YouTube: a real player control injected INTO .ytp-right-controls, next
  //     to settings / fullscreen, so it lives with the native buttons.
  //   - Any other media/social site or a generic sized <video>: a button
  //     anchored to the TOP-RIGHT CORNER of that specific <video>, positioned
  //     over the video (tracked via the shadow-root overlay layer).
  // --------------------------------------------------------------------------

  function isMediaHost() {
    const h = location.hostname.replace(/^www\./, "");
    return MEDIA_HOSTS.some((m) => h === m || h.endsWith("." + m));
  }

  function isYouTube() {
    const h = location.hostname.replace(/^www\./, "");
    return h === "youtube.com" || h === "m.youtube.com" || h === "youtu.be";
  }

  // Click handler shared by both placements: send the page URL as media.
  function sendMediaFrom(btn, setLabel) {
    const url = location.href;
    if (setLabel) setLabel("wait");
    send(url, "media", (res) => {
      if (res && res.ok) {
        btn.classList.add("fdm-ok");
        if (setLabel) setLabel("ok");
        showToast("Sent to FDM", "ok", (document.title || location.hostname).slice(0, 80));
      } else {
        btn.classList.add("fdm-fail");
        if (setLabel) setLabel("fail");
        showToast("Couldn’t reach FDM", "fail", "Open the FDM app and try again");
      }
      setTimeout(() => {
        btn.classList.remove("fdm-ok", "fdm-fail");
        if (setLabel) setLabel(null);
      }, 2200);
    });
  }

  // ---- YouTube: inject a .ytp-button control into .ytp-right-controls -------

  const YT_BTN_ID = "fdm-yt-button";

  function buildYouTubeButton() {
    const right = document.querySelector(".ytp-right-controls");
    if (!right) return false;
    if (right.querySelector("#" + YT_BTN_ID)) return true; // de-duped

    const btn = document.createElement("button");
    btn.id = YT_BTN_ID;
    btn.className = "ytp-button";
    btn.title = "Download with FDM";
    btn.setAttribute("aria-label", "Download with FDM");
    // Native YouTube control icons are FILLED white paths centered in a 36x36
    // viewBox (occupying roughly the middle ~20px). Match that weight/size so the
    // FDM download button reads like the native controls, not a thin/small glyph.
    btn.innerHTML =
      '<svg height="100%" viewBox="0 0 36 36" width="100%" fill="#fff">' +
      '<path d="M18 22.4l-6.2-6.2 1.7-1.7 3.4 3.4V9h2.2v8.9l3.4-3.4 1.7 1.7z" />' +
      '<path d="M11 25.6h14v2.2H11z" />' +
      "</svg>";
    btn.style.verticalAlign = "top";

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.style.opacity = "0.6";
      sendMediaFrom(btn, null);
      setTimeout(() => {
        btn.style.opacity = "";
      }, 2200);
    });

    // Insert as the first of the right-controls (before settings) so it sits
    // alongside the native settings / fullscreen cluster.
    right.insertBefore(btn, right.firstChild);
    return true;
  }

  function refreshYouTubeButton() {
    // YouTube re-renders the player chrome on navigation; (re)inject if needed.
    buildYouTubeButton();
  }

  // ---- Generic <video>: a corner button tracked over the element ----------
  //
  // We keep at most a handful of tracked videos. Each gets one overlay button
  // in our shadow layer, kept positioned at the video's top-right corner.

  const tracked = new Map(); // video element -> { btn }

  function isSizedVideo(v) {
    const r = v.getBoundingClientRect();
    return r.width >= 160 && r.height >= 90;
  }

  function makeVideoButton(video) {
    const btn = document.createElement("button");
    btn.className = "fdm-vbtn";
    btn.type = "button";
    btn.innerHTML = btnHTML("down", "FDM");
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      // State -> icon + label ("wait" | "ok" | "fail" | null = idle).
      const LABEL = { wait: "Sending", ok: "Sent", fail: "Failed" };
      sendMediaFrom(btn, (st) => {
        btn.innerHTML = st == null ? btnHTML("down", "FDM") : btnHTML(st, LABEL[st]);
      });
    });
    layer.appendChild(btn);
    return btn;
  }

  function positionVideoButton(video, btn) {
    const r = video.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) {
      btn.style.display = "none";
      return;
    }
    // Off-screen videos: hide the button.
    if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) {
      btn.style.display = "none";
      return;
    }
    btn.style.display = "";
    // Top-right corner of the video, nudged inside by a small margin.
    const margin = 8;
    const btnW = btn.offsetWidth || 64;
    let left = r.right - btnW - margin;
    let top = r.top + margin;
    left = Math.max(2, Math.min(left, window.innerWidth - btnW - 2));
    top = Math.max(2, top);
    btn.style.left = `${left}px`;
    btn.style.top = `${top}px`;
  }

  function refreshVideoButtons() {
    // On YouTube we use the player control instead of corner buttons.
    if (isYouTube()) {
      // Tear down any stray corner buttons (e.g. after navigating into YT).
      for (const [video, entry] of tracked) {
        if (entry.btn && entry.btn.parentNode) entry.btn.parentNode.removeChild(entry.btn);
        tracked.delete(video);
      }
      return;
    }

    const live = new Set();
    const vids = document.querySelectorAll("video");
    for (const v of vids) {
      if (!isSizedVideo(v)) continue;
      live.add(v);
      if (!tracked.has(v)) {
        mountHost();
        tracked.set(v, { btn: makeVideoButton(v) });
      }
    }
    // Remove buttons for videos that vanished or shrank away.
    for (const [video, entry] of tracked) {
      if (!live.has(video) || !video.isConnected) {
        if (entry.btn && entry.btn.parentNode) entry.btn.parentNode.removeChild(entry.btn);
        tracked.delete(video);
      }
    }
    repositionAll();
  }

  function repositionAll() {
    for (const [video, entry] of tracked) {
      positionVideoButton(video, entry.btn);
    }
  }

  function refreshMedia() {
    if (isYouTube()) {
      refreshYouTubeButton();
      refreshVideoButtons(); // clears corner buttons on YT
    } else if (isMediaHost() || document.querySelector("video")) {
      refreshVideoButtons();
    }
  }

  // Keep corner buttons glued to their videos while scrolling / resizing.
  window.addEventListener("scroll", repositionAll, true);
  window.addEventListener("resize", repositionAll, true);

  // --------------------------------------------------------------------------
  // SPA awareness: observe DOM mutations + URL changes (debounced).
  // --------------------------------------------------------------------------

  let lastUrl = location.href;
  let debounceTimer = null;

  function onMaybeChanged() {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        // New "page" in an SPA - drop the old YouTube button so it re-injects
        // into the fresh player chrome.
        const stale = document.getElementById(YT_BTN_ID);
        if (stale && stale.parentNode) stale.parentNode.removeChild(stale);
      }
      refreshMedia();
    }, 400);
  }

  const observer = new MutationObserver(onMaybeChanged);
  function startObserving() {
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    } else {
      // body not ready yet
      document.addEventListener("DOMContentLoaded", () => {
        observer.observe(document.body, { childList: true, subtree: true });
      });
    }
  }

  // Patch history methods so SPA navigations trigger a re-check.
  ["pushState", "replaceState"].forEach((fn) => {
    const orig = history[fn];
    history[fn] = function () {
      const ret = orig.apply(this, arguments);
      window.dispatchEvent(new Event("fdm:locationchange"));
      return ret;
    };
  });
  window.addEventListener("popstate", onMaybeChanged);
  window.addEventListener("fdm:locationchange", onMaybeChanged);

  // --------------------------------------------------------------------------
  // Boot
  // --------------------------------------------------------------------------

  function boot() {
    mountHost();
    startObserving();
    refreshMedia();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
