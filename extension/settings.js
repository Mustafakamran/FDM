// FDM Downloader - settings + filters, shared by the service worker (importScripts), the content
// script and the settings page. Plain script: publishes itself on globalThis.FDMSettings.
//
// Stored in chrome.storage.local under "fdmSettings". Everything here is pure so it can be tested.

(function (root) {
  "use strict";

  const STORAGE_KEY = "fdmSettings";

  const DEFAULTS = {
    // Take over downloads the browser starts.
    intercept: true,
    // Show FDM's download dialog over the page (filename, size, folder) before sending.
    showDialog: true,
    // Leave files smaller than this to the browser (unknown size still goes to FDM).
    minSizeMB: 1,
    // Which kinds of files FDM takes over.
    types: { video: true, audio: true, archive: true, document: true, image: false, program: true, other: true },
    // Sites (and their subdomains) where FDM never takes over downloads.
    neverSites: [],
    // The little FDM buttons drawn on pages.
    buttons: {
      enabled: true,
      link: true,
      image: false,
      video: true,
      // Videos / images smaller than this get no button - skips feed thumbnails and previews.
      minMediaWidth: 360,
      minMediaHeight: 200,
      // Sites where no buttons are drawn.
      hiddenOn: [],
    },
  };

  const EXT = {
    video: ["mp4", "mov", "mkv", "webm", "avi", "flv", "m4v", "wmv", "mpg", "mpeg", "mxf", "r3d", "braw", "ts", "m2ts", "3gp"],
    audio: ["mp3", "wav", "flac", "aac", "ogg", "m4a", "wma", "aiff", "aif", "opus"],
    archive: ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "zst"],
    document: ["pdf", "epub", "mobi", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "rtf", "pages", "key", "numbers"],
    image: ["jpg", "jpeg", "png", "gif", "webp", "bmp", "tiff", "tif", "svg", "heic", "psd", "ai", "eps", "raw", "cr2", "cr3", "nef", "arw", "dng"],
    program: ["dmg", "exe", "iso", "msi", "pkg", "deb", "rpm", "appimage", "apk", "bin", "img"],
  };

  function clone(o) {
    return JSON.parse(JSON.stringify(o));
  }

  function cleanList(v) {
    if (!Array.isArray(v)) return [];
    return v
      .map((x) => String(x || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, ""))
      .filter(Boolean);
  }

  /** Stored value → complete settings (defaults filled in, junk dropped). */
  function normalize(raw) {
    const r = raw && typeof raw === "object" ? raw : {};
    const out = clone(DEFAULTS);
    if (typeof r.intercept === "boolean") out.intercept = r.intercept;
    if (typeof r.showDialog === "boolean") out.showDialog = r.showDialog;
    if (Number.isFinite(Number(r.minSizeMB)) && Number(r.minSizeMB) >= 0) out.minSizeMB = Number(r.minSizeMB);
    if (r.types && typeof r.types === "object") {
      for (const k of Object.keys(out.types)) if (typeof r.types[k] === "boolean") out.types[k] = r.types[k];
    }
    if (r.neverSites) out.neverSites = cleanList(r.neverSites);
    const b = r.buttons && typeof r.buttons === "object" ? r.buttons : {};
    for (const k of ["enabled", "link", "image", "video"]) if (typeof b[k] === "boolean") out.buttons[k] = b[k];
    for (const k of ["minMediaWidth", "minMediaHeight"]) if (Number.isFinite(Number(b[k])) && Number(b[k]) >= 0) out.buttons[k] = Number(b[k]);
    if (b.hiddenOn) out.buttons.hiddenOn = cleanList(b.hiddenOn);
    return out;
  }

  function hostMatches(host, list) {
    const h = String(host || "").toLowerCase().replace(/^www\./, "");
    if (!h) return false;
    return list.some((site) => h === site || h.endsWith("." + site));
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname;
    } catch (_) {
      return "";
    }
  }

  /** "video" | "audio" | "archive" | "document" | "image" | "program" | "other". */
  function categoryOf(filename, mime) {
    const name = String(filename || "").toLowerCase();
    const dot = name.lastIndexOf(".");
    const ext = dot >= 0 ? name.slice(dot + 1) : "";
    for (const k of Object.keys(EXT)) if (ext && EXT[k].includes(ext)) return k;
    const m = String(mime || "").toLowerCase();
    if (m.startsWith("video/")) return "video";
    if (m.startsWith("audio/")) return "audio";
    if (m.startsWith("image/")) return "image";
    if (/zip|x-7z|x-rar|x-tar|gzip/.test(m)) return "archive";
    if (/pdf|msword|officedocument|epub|text\//.test(m)) return "document";
    if (/x-apple-diskimage|x-msdownload|x-msi|octet-stream-exe/.test(m)) return "program";
    return "other";
  }

  /** Should FDM take over this browser download? */
  function shouldIntercept(d, s) {
    if (!s.intercept) return false;
    if (hostMatches(hostOf(d.url), s.neverSites) || hostMatches(d.pageHost, s.neverSites)) return false;
    const cat = categoryOf(d.filename || nameFromUrl(d.url), d.mime);
    if (!s.types[cat]) return false;
    const size = Number(d.size);
    if (size > 0 && size < s.minSizeMB * 1024 * 1024) return false;
    return true;
  }

  /** Should an on-page FDM button be drawn for this link / image / video? */
  function buttonAllowed(kind, t, s) {
    const b = s.buttons;
    if (!b.enabled || !b[kind]) return false;
    if (hostMatches(t.host, b.hiddenOn)) return false;
    if (kind === "link") return true;
    return (t.width || 0) >= b.minMediaWidth && (t.height || 0) >= b.minMediaHeight;
  }

  function nameFromUrl(url) {
    try {
      const p = new URL(url).pathname;
      return decodeURIComponent(p.slice(p.lastIndexOf("/") + 1));
    } catch (_) {
      return "";
    }
  }

  /** Read settings from chrome.storage (extension pages / content / worker only). */
  function load() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get([STORAGE_KEY], (r) => resolve(normalize(r && r[STORAGE_KEY])));
      } catch (_) {
        resolve(normalize(null));
      }
    });
  }

  function save(s) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [STORAGE_KEY]: normalize(s) }, () => resolve());
    });
  }

  root.FDMSettings = { STORAGE_KEY, DEFAULTS, normalize, categoryOf, shouldIntercept, buttonAllowed, hostMatches, nameFromUrl, load, save };
})(typeof globalThis !== "undefined" ? globalThis : self);
