// FDM Downloader - Settings page. Every change saves right away (chrome.storage.local), and the
// content scripts / worker pick it up live.

const TYPES = [
  ["video", "Video"],
  ["audio", "Audio"],
  ["archive", "Archives"],
  ["document", "Documents"],
  ["image", "Images"],
  ["program", "Programs"],
  ["other", "Other"],
];
const QUICK_SITES = ["youtube.com", "instagram.com", "pinterest.com", "tiktok.com", "x.com", "facebook.com"];

const $ = (id) => document.getElementById(id);
let S = FDMSettings.normalize(null);
let savedTimer = null;

function lines(text) {
  return text.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
}

async function commit() {
  await FDMSettings.save(S);
  S = FDMSettings.normalize(S);
  const el = $("saved");
  el.classList.add("on");
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => el.classList.remove("on"), 1200);
  refreshDims();
}

function refreshDims() {
  document.querySelectorAll("[data-needs]").forEach((el) => {
    const on = $(el.getAttribute("data-needs")).checked;
    el.classList.toggle("dim", !on);
  });
}

function render() {
  $("intercept").checked = S.intercept;
  $("showDialog").checked = S.showDialog;
  $("minSizeMB").value = S.minSizeMB;
  $("neverSites").value = S.neverSites.join("\n");
  $("buttonsEnabled").checked = S.buttons.enabled;
  $("btnVideo").checked = S.buttons.video;
  $("btnLink").checked = S.buttons.link;
  $("btnImage").checked = S.buttons.image;
  $("minW").value = S.buttons.minMediaWidth;
  $("minH").value = S.buttons.minMediaHeight;
  $("hiddenOn").value = S.buttons.hiddenOn.join("\n");

  const types = $("types");
  types.innerHTML = "";
  for (const [key, label] of TYPES) {
    const b = document.createElement("button");
    b.className = "chip";
    b.type = "button";
    b.textContent = label;
    b.setAttribute("aria-pressed", String(!!S.types[key]));
    b.addEventListener("click", () => {
      S.types[key] = !S.types[key];
      b.setAttribute("aria-pressed", String(S.types[key]));
      commit();
    });
    types.appendChild(b);
  }

  const quick = $("quick");
  quick.querySelectorAll("button").forEach((b) => b.remove());
  for (const site of QUICK_SITES) {
    if (S.buttons.hiddenOn.includes(site)) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = site;
    b.addEventListener("click", () => {
      S.buttons.hiddenOn = [...S.buttons.hiddenOn, site];
      commit().then(render);
    });
    quick.appendChild(b);
  }
  refreshDims();
}

function bindSwitch(id, set) {
  $(id).addEventListener("change", (e) => {
    set(e.target.checked);
    commit();
  });
}
function bindNumber(id, set) {
  $(id).addEventListener("change", (e) => {
    const n = Math.max(0, Number(e.target.value) || 0);
    e.target.value = n;
    set(n);
    commit();
  });
}
function bindList(id, set) {
  $(id).addEventListener("change", (e) => {
    set(lines(e.target.value));
    commit().then(render);
  });
}

bindSwitch("intercept", (v) => (S.intercept = v));
bindSwitch("showDialog", (v) => (S.showDialog = v));
bindNumber("minSizeMB", (v) => (S.minSizeMB = v));
bindList("neverSites", (v) => (S.neverSites = v));
bindSwitch("buttonsEnabled", (v) => (S.buttons.enabled = v));
bindSwitch("btnVideo", (v) => (S.buttons.video = v));
bindSwitch("btnLink", (v) => (S.buttons.link = v));
bindSwitch("btnImage", (v) => (S.buttons.image = v));
bindNumber("minW", (v) => (S.buttons.minMediaWidth = v));
bindNumber("minH", (v) => (S.buttons.minMediaHeight = v));
bindList("hiddenOn", (v) => (S.buttons.hiddenOn = v));

FDMSettings.load().then((v) => {
  S = v;
  render();
});
