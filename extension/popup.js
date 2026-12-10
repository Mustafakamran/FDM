// FDM Downloader - popup logic
//
// Everyday view is just the connection status + the intercept toggle; the
// pairing fields live in a collapsible "Connection" section that only opens
// itself when there's no token yet. The status auto-checks on open.

const DEFAULT_PORT = 53713;

// ---- Dev mock ---------------------------------------------------------------
// Opened outside Chrome (e.g. popup.html in a plain browser tab while working
// on the design), there's no extension runtime. Stub just the APIs this popup
// uses with fake data. Pick a scenario with ?state=ok|fail|outdated|unpaired.
if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.id) {
  const scenario = new URLSearchParams(location.search).get("state") || "ok";
  const store = {
    fdmToken: scenario === "unpaired" ? "" : "dev-token-1234",
    fdmPort: DEFAULT_PORT,
    fdmIntercept: true,
  };
  window.chrome = {
    runtime: {
      id: "dev-mock",
      lastError: undefined,
      getManifest: () => ({ version: "0.3.1" }),
      sendMessage: (msg, cb) =>
        setTimeout(() => {
          if (scenario === "fail") return cb({ ok: false });
          if (msg.type === "fdm:status") {
            const t = (Date.now() / 1000) % 100;
            return cb({
              ok: true,
              transfers:
                scenario === "idle"
                  ? { speed: 0, active: [], queued: 0 }
                  : {
                      speed: 41.3e6,
                      queued: 2,
                      active: [
                        { name: "C0001.MP4", pct: Math.round(t), speed: 28.4e6, eta: 74, upload: false },
                        { name: "Wedding Film Editing Tracker.pdf", pct: 88, speed: 1.2e6, eta: 3, upload: false },
                        { name: "Selects_v2.mov", pct: 34, speed: 11.7e6, eta: 312, upload: true },
                        { name: "vimeo.com/123456789", pct: null, speed: 0, eta: null, upload: false },
                      ],
                    },
            });
          }
          cb({ ok: true, version: "2.11.0", extVersion: scenario === "outdated" ? "0.4.0" : "0.3.1" });
        }, 600),
    },
    storage: {
      local: {
        get: async (keys) => Object.fromEntries(keys.map((k) => [k, store[k]])),
        set: async (obj) => Object.assign(store, obj),
      },
    },
  };
}

const $token = document.getElementById("token");
const $port = document.getElementById("port");
const $save = document.getElementById("save");
const $test = document.getElementById("test");
const $reveal = document.getElementById("reveal");
const $intercept = document.getElementById("intercept");
const $buttons = document.getElementById("buttons");
const $status = document.getElementById("status");
const $setup = document.getElementById("setup");
const $summary = $setup.querySelector("summary");
const $msg = $status.querySelector(".msg");
const $update = document.getElementById("update");
const $sub = document.getElementById("status-sub");
const $xfers = document.getElementById("xfers");
const $xList = document.getElementById("x-list");
const $xSpeed = document.getElementById("x-speed");
const $ver = document.getElementById("ver");

// Compare dotted versions; returns >0 if a is newer than b.
function cmpVersions(a, b) {
  const pa = String(a || "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

function setStatus(state, title, sub = "", version = "") {
  $status.classList.remove("ok", "fail");
  if (state === "ok" || state === "fail") $status.classList.add(state);
  $msg.textContent = title;
  $sub.textContent = sub;
  $ver.textContent = version ? `v${version}` : "";
}

// Reflect "paired" in the collapsed summary so the closed section still tells
// you the connection is set up.
function markPaired(paired) {
  let badge = $summary.querySelector(".paired");
  if (paired) {
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "paired";
      badge.textContent = "Paired";
      $summary.insertBefore(badge, $summary.querySelector(".chev"));
    }
  } else if (badge) {
    badge.remove();
  }
}

// ---- Persisted config -------------------------------------------------------

async function load() {
  const { fdmToken = "", fdmPort = DEFAULT_PORT } = await chrome.storage.local.get(["fdmToken", "fdmPort"]);
  const settings = await FDMSettings.load();
  $token.value = fdmToken;
  $port.value = fdmPort || DEFAULT_PORT;
  $intercept.checked = settings.intercept;
  $buttons.checked = settings.buttons.enabled;
  const paired = !!fdmToken.trim();
  markPaired(paired);
  // Open the setup section only when there's nothing paired yet.
  $setup.open = !paired;
  // Auto-check the connection so the status is live without a click.
  test();
}

async function save() {
  const fdmToken = $token.value.trim();
  let fdmPort = parseInt($port.value, 10);
  if (!Number.isFinite(fdmPort) || fdmPort < 1 || fdmPort > 65535) {
    fdmPort = DEFAULT_PORT;
    $port.value = DEFAULT_PORT;
  }
  await chrome.storage.local.set({ fdmToken, fdmPort });
  markPaired(!!fdmToken);
}

// ---- Test connection --------------------------------------------------------

function test() {
  const port = parseInt($port.value, 10) || DEFAULT_PORT;
  setStatus("", "Checking…", "Looking for the FDM app");
  chrome.runtime.sendMessage({ type: "fdm:ping", port }, (res) => {
    const err = chrome.runtime.lastError;
    if (err || !res || !res.ok) {
      setStatus("fail", "FDM isn’t running", `Open the app, or check the port (${port})`);
      stopTransfers();
      return;
    }
    if (!$token.value.trim()) {
      setStatus("ok", "FDM found", "Paste a pairing token below", res.version);
      $setup.open = true;
      stopTransfers();
    } else {
      setStatus("ok", "Connected to FDM", "Sending downloads to the app", res.version);
      startTransfers();
    }
    // Nudge to re-setup when the app bundles a newer extension than the loaded one.
    const loaded = chrome.runtime.getManifest().version;
    const outdated = res.extVersion && cmpVersions(res.extVersion, loaded) > 0;
    $update.hidden = !outdated;
    if (outdated) {
      document.getElementById("update-msg").innerHTML =
        `Update available: <b>v${res.extVersion}</b> (you have v${loaded}). In FDM open ` +
        `<b>Settings → Browser extension → Set up</b>, then reload it in chrome://extensions.`;
    }
  });
}

// ---- Live transfers ---------------------------------------------------------

const ICON_DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg>';
const ICON_UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';

function fmtSpeed(bps) {
  if (!bps) return "";
  const mb = bps / 1e6;
  return mb >= 1 ? `${mb.toFixed(mb >= 100 ? 0 : 1)} MB/s` : `${Math.round(bps / 1e3)} KB/s`;
}
function fmtEta(s) {
  if (s == null || !isFinite(s)) return "";
  if (s < 60) return `${Math.max(1, Math.round(s))}s left`;
  if (s < 3600) return `${Math.round(s / 60)}m left`;
  return `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m left`;
}
function esc(t) {
  return String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function renderTransfers(t) {
  if (!t) { $xfers.hidden = true; return; }
  $xfers.hidden = false;
  $xSpeed.textContent = fmtSpeed(t.speed);
  const rows = (t.active || []).map((j) => {
    const meta = [j.speed ? fmtSpeed(j.speed) : j.pct == null ? "Starting…" : "", fmtEta(j.eta)].filter(Boolean).join(" · ");
    return `<div class="x-row">
      <div class="x-line"><span class="x-dir">${j.upload ? ICON_UP : ICON_DOWN}</span>
        <span class="x-name" title="${esc(j.name)}">${esc(j.name)}</span>
        <span class="x-pct">${j.pct == null ? "" : j.pct + "%"}</span></div>
      <div class="x-bar${j.pct == null ? " ind" : ""}"><i style="width:${j.pct ?? 0}%"></i></div>
      ${meta ? `<div class="x-meta">${esc(meta)}</div>` : ""}
    </div>`;
  });
  if (!rows.length) rows.push(`<div class="x-empty">Nothing downloading right now.</div>`);
  if (t.queued) rows.push(`<div class="x-more">${t.queued} more queued</div>`);
  $xList.innerHTML = rows.join("");
}

let pollTimer = null;
function pollTransfers() {
  const port = parseInt($port.value, 10) || DEFAULT_PORT;
  chrome.runtime.sendMessage({ type: "fdm:status", port }, (res) => {
    const err = chrome.runtime.lastError;
    renderTransfers(!err && res && res.ok ? res.transfers || { active: [], queued: 0, speed: 0 } : null);
  });
}
function startTransfers() {
  if (pollTimer) return;
  pollTransfers();
  pollTimer = setInterval(pollTransfers, 1500);
}
function stopTransfers() {
  clearInterval(pollTimer);
  pollTimer = null;
  renderTransfers(null);
}

// ---- Wire up ----------------------------------------------------------------

$save.addEventListener("click", async () => { await save(); test(); });
$test.addEventListener("click", async () => { await save(); test(); });

$reveal.addEventListener("click", () => {
  $token.type = $token.type === "password" ? "text" : "password";
});

// Quick switches - the same settings the Settings page edits.
async function patchSettings(fn) {
  const s = await FDMSettings.load();
  fn(s);
  await FDMSettings.save(s);
}
$intercept.addEventListener("change", () => patchSettings((s) => (s.intercept = !!$intercept.checked)));
$buttons.addEventListener("change", () => patchSettings((s) => (s.buttons.enabled = !!$buttons.checked)));
document.getElementById("open-settings").addEventListener("click", () => chrome.runtime.openOptionsPage());

// Save automatically when the popup closes, so a pasted token isn't lost.
window.addEventListener("blur", save);

load();
