// FDM Downloader - background service worker (MV3)
//
// Responsibilities:
//   - Hold the shared config (pairing token + loopback port).
//   - Receive { url, kind, ... } messages from content.js and the popup.
//   - POST them to FDM's loopback ingest server with the X-FDM-Token header.
//   - Provide the right-click "Download with FDM" context menu.
//   - INTERCEPT browser-initiated downloads (IDM-style): when interception is
//     enabled and FDM is reachable, cancel + erase the Chrome download and hand
//     it to FDM instead - with the URL's cookies, referrer and User-Agent so
//     cookie/referer-gated direct downloads still succeed.
//   - Surface success / failure / not-paired state via the toolbar badge
//     and (where available) desktop notifications.
//
// The shared contract with the FDM desktop app:
//   GET  http://127.0.0.1:<port>/fdm/ping    -> 200 { ok:true, version }
//   POST http://127.0.0.1:<port>/fdm/ingest  -> 200 { ok:true } | 401
//        body:    { url, kind:"file"|"media", filename?, referrer?, cookie?,
//                   ua?, prompt? }
//        header:  X-FDM-Token: <token>

importScripts("settings.js");

const DEFAULT_PORT = 53713;
const DEFAULT_HOST = "127.0.0.1";

// ----------------------------------------------------------------------------
// Config helpers
// ----------------------------------------------------------------------------

async function getConfig() {
  const { fdmToken = "", fdmPort = DEFAULT_PORT } = await chrome.storage.local.get(["fdmToken", "fdmPort"]);
  const port = Number(fdmPort) || DEFAULT_PORT;
  const settings = await FDMSettings.load();
  return { token: fdmToken, port, intercept: settings.intercept, settings };
}

function baseUrl(port) {
  return `http://${DEFAULT_HOST}:${port || DEFAULT_PORT}`;
}

// ----------------------------------------------------------------------------
// Badge helpers (transient toast-like feedback on the toolbar icon)
// ----------------------------------------------------------------------------

let badgeTimer = null;

function flashBadge(text, color, ttlMs = 2500) {
  try {
    chrome.action.setBadgeBackgroundColor({ color });
    chrome.action.setBadgeText({ text });
    if (badgeTimer) clearTimeout(badgeTimer);
    badgeTimer = setTimeout(() => {
      chrome.action.setBadgeText({ text: "" });
    }, ttlMs);
  } catch (_) {
    /* setBadge* can throw if the action is gone; ignore. */
  }
}

const badgeOk = () => flashBadge("✓", "#16a34a");
const badgeFail = () => flashBadge("!", "#dc2626", 4000);
const badgeSending = () => flashBadge("…", "#2563eb", 8000);

function notify(title, message) {
  // Notifications are best-effort; the permission may be denied by the user.
  if (!chrome.notifications || !chrome.notifications.create) return;
  try {
    chrome.notifications.create({
      type: "basic",
      iconUrl: "icons/icon128.png",
      title,
      message,
    });
  } catch (_) {
    /* ignore */
  }
}

// ----------------------------------------------------------------------------
// FDM ingest
// ----------------------------------------------------------------------------

async function pingFdm(portOverride) {
  const { port } = await getConfig();
  const usePort = portOverride || port;
  const res = await fetch(`${baseUrl(usePort)}/fdm/ping`, {
    method: "GET",
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`ping HTTP ${res.status}`);
  const data = await res.json().catch(() => ({}));
  return data; // { ok, version }
}

/** Live transfer summary from FDM (token-gated GET /fdm/status). */
async function statusFdm(portOverride) {
  const { port, token } = await getConfig();
  if (!token) throw new Error("not paired");
  const res = await fetch(`${baseUrl(portOverride || port)}/fdm/status`, {
    method: "GET",
    cache: "no-store",
    headers: { "X-FDM-Token": token },
  });
  if (!res.ok) throw new Error(`status HTTP ${res.status}`);
  return res.json(); // { ok, transfers: { speed, active[], queued, updatedAt } }
}

// ---- Reachability cache (used by download interception) ---------------------
//
// We can't afford to await a network round-trip inside onCreated for every
// download - and if FDM is down we must let the browser download normally
// without delay. So we keep a short-lived cached ping result and refresh it
// opportunistically in the background.

let reachable = false;
let lastPingAt = 0;
const PING_TTL_MS = 8000;

async function refreshReachable() {
  try {
    const data = await pingFdm();
    reachable = !!(data && data.ok !== false);
  } catch (_) {
    reachable = false;
  }
  lastPingAt = Date.now();
  return reachable;
}

// Returns the cached reachability synchronously, and kicks off a refresh if the
// cache is stale (fire-and-forget - the next download benefits from it).
function reachableCached() {
  if (Date.now() - lastPingAt > PING_TTL_MS) {
    refreshReachable();
  }
  return reachable;
}

// Sends a download to FDM. Returns { ok, status, error? }.
// Accepts the extended payload: { url, kind, filename?, referrer?, cookie?,
// ua?, prompt? }.
async function sendToFdm(payload) {
  const { url, kind } = payload || {};
  if (!url) return { ok: false, status: 0, error: "no-url" };

  const { token, port } = await getConfig();
  if (!token) {
    badgeFail();
    notify("FDM not paired", "Open the FDM Downloader popup and paste the pairing token from FDM Settings → Browser extension.");
    return { ok: false, status: 0, error: "no-token" };
  }

  const normalizedKind = kind === "media" ? "media" : "file";
  badgeSending();

  // Build the body with only the fields we actually have (keep it lean).
  const body = { url, kind: normalizedKind };
  if (payload.filename) body.filename = payload.filename;
  if (payload.referrer) body.referrer = payload.referrer;
  if (payload.cookie) body.cookie = payload.cookie;
  if (payload.ua) body.ua = payload.ua;
  if (payload.prompt) body.prompt = true;
  if (payload.dest) body.dest = payload.dest;

  try {
    const res = await fetch(`${baseUrl(port)}/fdm/ingest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-FDM-Token": token,
      },
      body: JSON.stringify(body),
    });

    if (res.status === 401) {
      badgeFail();
      notify("FDM rejected the token", "The pairing token is wrong. Re-copy it from FDM Settings → Browser extension.");
      return { ok: false, status: 401, error: "bad-token" };
    }

    if (!res.ok) {
      badgeFail();
      notify("FDM ingest failed", `The FDM app returned HTTP ${res.status}.`);
      return { ok: false, status: res.status, error: `http-${res.status}` };
    }

    badgeOk();
    // A successful POST is also proof of reachability - keep the cache warm.
    reachable = true;
    lastPingAt = Date.now();
    return { ok: true, status: res.status };
  } catch (err) {
    // Almost always: FDM isn't running, or the port is wrong.
    badgeFail();
    reachable = false;
    lastPingAt = Date.now();
    notify("FDM isn't running", "Couldn't reach the FDM app on the loopback port. Start FDM and try again.");
    return { ok: false, status: 0, error: "unreachable" };
  }
}

// ----------------------------------------------------------------------------
// Cookie gathering for a URL → a single Cookie-header string
// ----------------------------------------------------------------------------

async function cookieHeaderForUrl(url) {
  if (!chrome.cookies || !chrome.cookies.getAll) return "";
  try {
    const cookies = await chrome.cookies.getAll({ url });
    if (!cookies || !cookies.length) return "";
    // Render as a standard "k=v; k=v" Cookie header value.
    return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  } catch (_) {
    return "";
  }
}

// ----------------------------------------------------------------------------
// Download interception (the headline IDM behaviour)
// ----------------------------------------------------------------------------

function isInterceptableUrl(url) {
  if (!url) return false;
  const lower = url.toLowerCase();
  // Never touch in-memory / inline URLs - those aren't real network downloads
  // and FDM can't fetch them.
  if (lower.startsWith("blob:") || lower.startsWith("data:")) return false;
  if (lower.startsWith("filesystem:")) return false;
  if (!(lower.startsWith("http://") || lower.startsWith("https://"))) return false;
  return true;
}

// Pull the best filename Chrome knows about for a started download.
function filenameFromItem(item) {
  if (!item) return undefined;
  if (item.filename) {
    // item.filename may be a full path on disk; take the basename.
    const parts = item.filename.split(/[\\/]/);
    const base = parts[parts.length - 1];
    if (base) return base;
  }
  return undefined;
}

// URLs the user chose to "Download with browser" from FDM's dialog - let those through once.
const bypass = new Set();

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch (_) {
    return "";
  }
}

/** Size from a HEAD request (bounded - never stalls a download for long). -1 if unknown. */
async function headSize(url, ms = 1200) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { method: "HEAD", credentials: "include", signal: ctl.signal, redirect: "follow" });
    const n = Number(res.headers.get("content-length"));
    return Number.isFinite(n) && n > 0 ? n : -1;
  } catch (_) {
    return -1;
  } finally {
    clearTimeout(t);
  }
}

// FDM's save folders (default + recent), from /fdm/status - cached briefly.
let folderCache = { default: "", recent: [] };
let folderAt = 0;
async function saveFolders() {
  if (Date.now() - folderAt < 10000) return folderCache;
  try {
    const data = await statusFdm();
    const f = data && data.transfers && data.transfers.folders;
    if (f) folderCache = { default: f.default || "", recent: Array.isArray(f.recent) ? f.recent : [] };
  } catch (_) {
    /* older FDM without folders - the dialog falls back to "FDM's default folder" */
  }
  folderAt = Date.now();
  return folderCache;
}

/**
 * Show FDM's download dialog over the active tab and wait for the answer:
 * { action: "download", filename, dest?, askInFdm? } | { action: "browser" } | { action: "cancel" },
 * or null when no page can show it (browser pages, the Web Store…).
 */
async function askInPage(info) {
  let tab;
  try {
    [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  } catch (_) {
    return null;
  }
  if (!tab || tab.id == null) return null;
  const msg = { type: "fdm:dialog", ...info };
  try {
    return await chrome.tabs.sendMessage(tab.id, msg);
  } catch (_) {
    // A tab opened before the extension was installed/updated has no content script - add it.
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["settings.js", "content.js"] });
      return await chrome.tabs.sendMessage(tab.id, msg);
    } catch (_) {
      return null;
    }
  }
}

/** Act on the dialog's answer for a download FDM took over. */
async function finishChoice(choice, payload) {
  if (!choice || choice.action === "download") {
    const res = await sendToFdm({
      ...payload,
      filename: (choice && choice.filename) || payload.filename,
      dest: (choice && choice.dest) || undefined,
      prompt: choice && choice.askInFdm ? true : undefined,
    });
    return res;
  }
  if (choice.action === "browser") {
    bypass.add(payload.url);
    try {
      await chrome.downloads.download({ url: payload.url, filename: choice.filename || payload.filename || undefined });
    } catch (_) {
      await chrome.downloads.download({ url: payload.url });
    }
  }
  return { ok: true };
}

// Returns true if the download was handed to FDM (so the caller must NOT let
// Chrome continue). `item` here comes from onDeterminingFilename, so item.filename
// is the REAL suggested name Chrome derived (Content-Disposition, else the URL) -
// exactly what we want FDM to save as, instead of a bare UUID from the URL path.
async function handleInterception(item) {
  // Choose the URL FDM should fetch: the post-redirect final URL if known.
  const url = item.finalUrl || item.url;
  if (!isInterceptableUrl(url)) return false;

  // The user picked "Download with browser" in FDM's dialog for this one.
  if (bypass.has(url) || bypass.has(item.url)) {
    bypass.delete(url);
    bypass.delete(item.url);
    return false;
  }

  const { settings } = await getConfig();
  const filename = filenameFromItem(item);
  let size = item.fileSize > 0 ? item.fileSize : item.totalBytes > 0 ? item.totalBytes : -1;
  if (size <= 0 && settings.intercept && settings.minSizeMB > 0) size = await headSize(url);
  const pageHost = hostOf(item.referrer || "");
  // Your filters: type, minimum size, excluded sites (and the master switch).
  if (!FDMSettings.shouldIntercept({ url, filename, mime: item.mime, size, pageHost }, settings)) return false;

  // Only intercept if FDM is currently reachable. If it's NOT, do nothing and
  // let the browser download normally - we must never break downloads.
  if (!reachableCached()) {
    const ok = await Promise.race([
      refreshReachable(),
      new Promise((resolve) => setTimeout(() => resolve(false), 600)),
    ]);
    if (!ok) return false;
  }

  // Cancel + erase the Chrome download. Doing this from onDeterminingFilename
  // (which fires BEFORE Chrome's own Save dialog) means the browser never shows
  // a second prompt.
  try {
    await chrome.downloads.cancel(item.id);
  } catch (_) {
    /* may already be complete/canceled; ignore */
  }
  try {
    await chrome.downloads.erase({ id: item.id });
  } catch (_) {
    /* ignore */
  }

  // Gather cookies + referrer + UA so cookie/referer-gated downloads succeed.
  const cookie = await cookieHeaderForUrl(url);
  const payload = {
    url,
    kind: "file",
    filename,
    referrer: item.referrer || undefined,
    cookie: cookie || undefined,
    ua: navigator.userAgent,
  };

  if (!settings.showDialog) {
    await sendToFdm(payload);
    return true;
  }

  // IDM-style: FDM's dialog over the page - name, size, folder - without opening the app.
  const [knownSize, folders] = await Promise.all([size > 0 ? size : headSize(url), saveFolders()]);
  const choice = await askInPage({ url, filename: filename || FDMSettings.nameFromUrl(url), size: knownSize, host: hostOf(url), folders, kind: "file" });
  await finishChoice(choice, payload);
  return true;
}

// Intercept at filename-determination time: this fires before Chrome shows any
// Save dialog AND carries the resolved filename. If we hand it to FDM we cancel
// the Chrome download and don't call suggest(); otherwise we release it normally.
if (chrome.downloads && chrome.downloads.onDeterminingFilename) {
  chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    handleInterception(item)
      .then((handled) => { if (!handled) suggest(); })
      .catch(() => suggest());
    return true; // async: we call suggest() ourselves when we don't take it
  });
} else if (chrome.downloads && chrome.downloads.onCreated) {
  // Fallback for engines without onDeterminingFilename (filename may be empty).
  chrome.downloads.onCreated.addListener((item) => {
    handleInterception(item).catch(() => {});
  });
}

// ----------------------------------------------------------------------------
// Message routing (content.js + popup.js)
// ----------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  switch (msg.type) {
    case "fdm:send": {
      // content.js may pass referrer; gather cookies for the URL here so the
      // background (which holds the "cookies" permission) does the lookup.
      (async () => {
        const cookie = await cookieHeaderForUrl(msg.url);
        return sendToFdm({
          url: msg.url,
          kind: msg.kind,
          filename: msg.filename,
          referrer: msg.referrer,
          cookie: cookie || undefined,
          ua: navigator.userAgent,
          prompt: msg.prompt,
          dest: msg.dest,
        });
      })().then(sendResponse);
      return true; // async
    }
    case "fdm:ping": {
      pingFdm(msg.port)
        .then((data) => {
          reachable = !!(data && data.ok !== false);
          lastPingAt = Date.now();
          sendResponse({ ok: true, ...data });
        })
        .catch((err) => {
          reachable = false;
          lastPingAt = Date.now();
          sendResponse({ ok: false, error: String((err && err.message) || err) });
        });
      return true; // async
    }
    case "fdm:folders": {
      saveFolders().then((f) => sendResponse({ ok: true, folders: f }));
      return true; // async
    }
    case "fdm:status": {
      statusFdm(msg.port)
        .then((data) => sendResponse({ ok: true, ...data }))
        .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
      return true; // async
    }
    default:
      return; // not ours
  }
});

// ----------------------------------------------------------------------------
// Context menus
// ----------------------------------------------------------------------------

function rebuildContextMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "fdm-link",
      title: "Download with FDM",
      contexts: ["link"],
    });
    chrome.contextMenus.create({
      id: "fdm-image",
      title: "Save image with FDM",
      contexts: ["image"],
    });
    chrome.contextMenus.create({
      id: "fdm-media",
      title: "Download video/audio with FDM",
      contexts: ["video", "audio"],
    });
    chrome.contextMenus.create({
      id: "fdm-page",
      title: "Download this page's video with FDM",
      contexts: ["page", "selection"],
    });
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  // 0.4 kept only an intercept on/off flag; carry it into the new settings once.
  try {
    const got = await chrome.storage.local.get(["fdmIntercept", FDMSettings.STORAGE_KEY]);
    if (!got[FDMSettings.STORAGE_KEY] && got.fdmIntercept === false) {
      await FDMSettings.save({ intercept: false });
    }
  } catch (_) {
    /* ignore */
  }
  rebuildContextMenus();
  refreshReachable();
});
chrome.runtime.onStartup.addListener(() => {
  rebuildContextMenus();
  refreshReachable();
});

// Helper: gather cookies for a URL then hand to FDM (used by context menus).
async function sendUrlWithCookies({ url, kind, referrer, filename }) {
  if (!url) return;
  const cookie = await cookieHeaderForUrl(url);
  const payload = { url, kind, filename, referrer, cookie: cookie || undefined, ua: navigator.userAgent };
  const { settings } = await getConfig();
  if (!settings.showDialog) return sendToFdm(payload);
  // Same in-page dialog as intercepted downloads.
  const [size, folders] = await Promise.all([kind === "file" ? headSize(url) : Promise.resolve(-1), saveFolders()]);
  const choice = await askInPage({ url, filename: filename || FDMSettings.nameFromUrl(url), size, host: hostOf(url), folders, kind });
  return finishChoice(choice, payload);
}

chrome.contextMenus &&
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    const pageUrl = info.pageUrl || (tab && tab.url) || undefined;
    if (info.menuItemId === "fdm-link") {
      // A direct file link.
      sendUrlWithCookies({ url: info.linkUrl, kind: "file", referrer: pageUrl });
    } else if (info.menuItemId === "fdm-image") {
      // "Save image as…" - cookie/referer-gated images succeed via headers.
      sendUrlWithCookies({ url: info.srcUrl, kind: "file", referrer: pageUrl });
    } else if (info.menuItemId === "fdm-media") {
      // A <video>/<audio> element: prefer its src, fall back to the page URL.
      const url = info.srcUrl || info.pageUrl || (tab && tab.url);
      sendUrlWithCookies({ url, kind: "media", referrer: pageUrl });
    } else if (info.menuItemId === "fdm-page") {
      // Whole-page social/video download via yt-dlp.
      const url = info.pageUrl || (tab && tab.url);
      sendUrlWithCookies({ url, kind: "media", referrer: pageUrl });
    }
  });
