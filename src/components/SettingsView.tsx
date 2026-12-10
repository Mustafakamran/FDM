import { useEffect, useState, type ReactNode } from "react";
import { FolderOpen, Check, RefreshCw, Download, Loader2, Copy, Puzzle, Sun, Moon, FolderTree, Power, Bell, Gauge, KeyRound, Code2, SlidersHorizontal, FileText, RotateCw, type LucideIcon } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { pickFolder } from "../store/file-picker";
import { getVersion } from "@tauri-apps/api/app";
import { enable as autostartEnable, disable as autostartDisable, isEnabled as autostartIsEnabled } from "@tauri-apps/plugin-autostart";
import { getSecret, setSecret, SECRET_KEYS, bdmGetConfig, bdmSetConfig, ingestToken, prepareExtension, revealPath, quitApp } from "../lib/tauri/commands";
import { Button, TextField } from "./ui";
import { LogoMark, CubeGlyph } from "./ui/Logo";
import { NotionIcon as NotionMark } from "./icons";
import { FeedbackButton } from "./ui/FeedbackButton";
import { SHOW_WHATS_NEW_EVENT } from "./WhatsNewDialog";
import { DEVTOOLS_SHORTCUT, devtoolsEnabled, setDevtoolsEnabled, toggleDevtools as toggleDevtoolsWindow } from "../lib/ui-health";
import { useToasts } from "../store/toast";
import { useTransfers } from "../store/transfers";
import { useUpdater } from "../store/updater";
import { useTheme, ACCENTS, type Accent } from "../store/theme";
import { useSettings, effectiveStaging } from "../store/settings";
import { loadDlSettings, saveDlSettings, type DlSettings } from "../lib/dl-settings";
import { getAskWhereToSave, setAskWhereToSave } from "../lib/ask-where";
import { FOLDER_KEY } from "../lib/ingest";
import { loadRaw, saveRaw } from "../lib/persisted";
import { parseNotionId, notionTest } from "../lib/tauri/projects";

/** Swatch color shown for each accent preset (the dark-mode shade - reads fine on either background at swatch size). */
const ACCENT_SWATCH: Record<Accent, string> = {
  mono: "linear-gradient(135deg, #f3f3f3 50%, #1c1c1c 50%)",
  blue: "#5b9cf6",
  purple: "#a78bfa",
  rose: "#fb7185",
  orange: "#fb923c",
  teal: "#2dd4bf",
};
const ACCENT_LABEL: Record<Accent, string> = {
  mono: "Mono",
  blue: "Blue",
  purple: "Purple",
  rose: "Rose",
  orange: "Orange",
  teal: "Teal",
};

/** Fixed loopback port the ingest server binds (shared with the extension). */
const INGEST_PORT = 53713;

type Tab = "general" | "notifications" | "updates" | "downloads" | "performance" | "indexing" | "extension" | "apis" | "sync" | "notion" | "advanced";

const NotionIcon = NotionMark as unknown as LucideIcon;

/** Left-nav sections. */
const NAV: { group: string; items: { key: Tab; label: string; icon: LucideIcon }[] }[] = [
  {
    group: "App",
    items: [
      { key: "general", label: "General", icon: SlidersHorizontal },
      { key: "notifications", label: "Notifications", icon: Bell },
      { key: "updates", label: "Updates", icon: RefreshCw },
    ],
  },
  {
    group: "Downloads",
    items: [
      { key: "downloads", label: "Saving", icon: Download },
      { key: "performance", label: "Speed", icon: Gauge },
      { key: "indexing", label: "Indexing", icon: FolderTree },
    ],
  },
  {
    group: "Connections",
    items: [
      { key: "extension", label: "Browser extension", icon: Puzzle },
      { key: "apis", label: "Cloud API keys", icon: KeyRound },
      // BDM sync is hidden (not used in the current workflow); its tab still exists.
      { key: "notion", label: "Notion", icon: NotionIcon },
    ],
  },
  {
    group: "Advanced",
    items: [{ key: "advanced", label: "Developer", icon: Code2 }],
  },
];

const SUB: Record<Tab, string> = {
  general: "Look, feel and how FDM starts.",
  notifications: "What FDM tells you when transfers finish.",
  updates: "Keep FDM up to date.",
  downloads: "Where your downloads land.",
  performance: "How hard FDM pulls from the cloud.",
  indexing: "Folder sizes and file counts.",
  extension: "Send downloads from Chrome straight to FDM.",
  apis: "Your own OAuth apps for Google Drive and Dropbox.",
  sync: "Take downloads assigned from the Bilal-Drive-Man portal.",
  notion: "Pull projects from Notion and report progress back.",
  advanced: "Tools for troubleshooting.",
};

/* ---------- building blocks: a titled section of label | control rows ---------- */

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="ui-card px-5 pb-1 pt-4">
      <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--ink)]">{title}</h2>
      {hint && <p className="mt-0.5 text-[12.5px] text-[var(--mut)]">{hint}</p>}
      <div className="mt-2">{children}</div>
    </section>
  );
}

/** A setting row. Default: label | control. `stack`: label above a column of
 *  controls. `wide`: label above one full-width line (value box + buttons). */
function Row({ title, hint, children, stack, wide }: { title?: ReactNode; hint?: ReactNode; children?: ReactNode; stack?: boolean; wide?: boolean }) {
  const below = stack || wide;
  return (
    <div className={`border-t border-[var(--line)] py-3.5 first:border-t-0 ${below ? "flex flex-col gap-3" : "flex items-center justify-between gap-5"}`}>
      {(title || hint) && (
        <div className="flex min-w-0 flex-col gap-0.5">
          {title && <div className="text-[13.5px] font-medium text-[var(--ink)]">{title}</div>}
          {hint && <div className="text-[12.5px] leading-snug text-[var(--mut)]">{hint}</div>}
        </div>
      )}
      {children && (
        <div className={wide ? "flex min-w-0 items-center gap-2" : stack ? "flex flex-col gap-4" : "flex shrink-0 items-center justify-end gap-2"}>{children}</div>
      )}
    </div>
  );
}

function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      onClick={() => onChange(!on)}
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className={`relative h-[26px] w-[44px] shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50 ${on ? "bg-[var(--acc)]" : "bg-[var(--well)] shadow-[inset_0_0_0_1px_var(--edge-strong)]"}`}
    >
      <span
        className={`absolute left-[3px] top-[3px] h-5 w-5 rounded-full shadow-[0_1px_3px_rgba(0,0,0,.3)] transition-transform duration-200 ease-[var(--side-ease)] ${on ? "translate-x-[18px] bg-[var(--onacc)]" : "bg-white"}`}
      />
    </button>
  );
}

function PathBox({ children }: { children: ReactNode }) {
  return <div className="tnum min-w-0 flex-1 truncate rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2 text-[13px] text-[var(--ink-soft)]">{children}</div>;
}

function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-[6px] bg-[var(--well)] px-1.5 py-0.5 font-sans text-[11.5px] font-medium text-[var(--ink-soft)] shadow-[inset_0_0_0_1px_var(--edge)]">{children}</kbd>;
}

export function SettingsView() {
  const [tab, setTab] = useState<Tab>("general");
  const theme = useTheme((s) => s.theme);
  const setTheme = useTheme((s) => s.setTheme);
  const accent = useTheme((s) => s.accent);
  const highContrast = useTheme((s) => s.highContrast);
  const completionPopups = useSettings((s) => s.completionPopups);
  const sidebarOrder = useSettings((s) => s.sidebarOrder);
  const setSidebarOrder = useSettings((s) => s.setSidebarOrder);
  const setCompletionPopups = useSettings((s) => s.setCompletionPopups);
  const setHighContrast = useTheme((s) => s.setHighContrast);
  const setAccent = useTheme((s) => s.setAccent);
  const [googleId, setGoogleId] = useState("");
  const [googleSecret, setGoogleSecret] = useState("");
  const [dropboxKey, setDropboxKey] = useState("");
  const [dropboxSecret, setDropboxSecret] = useState("");
  const [folder, setFolder] = useState<string>(() => loadRaw(FOLDER_KEY, ""));
  const [saved, setSaved] = useState<string | null>(null);
  const toast = useToasts((s) => s.push);
  const concurrency = useTransfers((s) => s.concurrency);
  const setConcurrency = useTransfers((s) => s.setConcurrency);
  const updater = useUpdater();
  const [appVersion, setAppVersion] = useState("");
  const [dl, setDl] = useState<DlSettings>(() => loadDlSettings());
  const [token, setToken] = useState<string | null>(null);
  const [tokenErr, setTokenErr] = useState(false);
  const [askWhere, setAskWhere] = useState<boolean>(() => getAskWhereToSave());
  const [extFolder, setExtFolder] = useState<string | null>(null);
  const [extBusy, setExtBusy] = useState(false);
  const [devtools, setDevtools] = useState<boolean>(() => devtoolsEnabled());
  const autoIndex = useSettings((s) => s.autoIndex);
  const setAutoIndex = useSettings((s) => s.setAutoIndex);
  const showDrawer = useSettings((s) => s.showTransferDrawer);
  const setShowDrawer = useSettings((s) => s.setShowTransferDrawer);
  const notify = useSettings((s) => s.notifyOnComplete);
  const setNotify = useSettings((s) => s.setNotifyOnComplete);
  const sound = useSettings((s) => s.completionSound);
  const singleClickOpen = useSettings((s) => s.singleClickOpen);
  const setSingleClickOpen = useSettings((s) => s.setSingleClickOpen);
  const setSound = useSettings((s) => s.setCompletionSound);
  const notionDbId = useSettings((s) => s.notionDbId);
  const setNotionDbId = useSettings((s) => s.setNotionDbId);
  const projectStaging = useSettings((s) => s.projectStaging);
  const setProjectStaging = useSettings((s) => s.setProjectStaging);
  const autoCopy = useSettings((s) => s.autoCopy);
  const setAutoCopy = useSettings((s) => s.setAutoCopy);
  const notionWriteBack = useSettings((s) => s.notionWriteBack);
  const setNotionWriteBack = useSettings((s) => s.setNotionWriteBack);
  const [notionToken, setNotionToken] = useState("");
  const [loadedToken, setLoadedToken] = useState("");
  const [notionUrl, setNotionUrl] = useState(notionDbId);
  const [notionStatus, setNotionStatus] = useState<{ ok: boolean; text: string } | null>(null);

  // Load the pairing token lazily when the Browser-extension tab is first opened
  // (it generates one on first read, no need to do it on every Settings mount).
  useEffect(() => {
    if (tab !== "extension" || token !== null) return;
    let alive = true;
    ingestToken()
      .then((t) => alive && setToken(t))
      .catch(() => alive && setTokenErr(true));
    return () => {
      alive = false;
    };
  }, [tab, token]);

  function copyToken() {
    if (!token) return;
    navigator.clipboard
      .writeText(token)
      .then(() => markSaved("token", "Token copied"))
      .catch(() => toast("Couldn't copy token", "error"));
  }

  async function installExtension() {
    setExtBusy(true);
    try {
      const folder = await prepareExtension();
      setExtFolder(folder);
      await revealPath(folder).catch(() => {});
      markSaved("ext", "Extension folder ready, opened in your file manager");
    } catch (e) {
      toast(`Couldn't prepare the extension: ${e}`, "error");
    } finally {
      setExtBusy(false);
    }
  }

  function toggleAskWhere(on: boolean) {
    setAskWhere(on);
    setAskWhereToSave(on);
    markSaved("askwhere", on ? "Will ask where to save" : "Saving to default folder");
  }

  function setDlField(k: keyof DlSettings, v: number) {
    const next = { ...dl, [k]: Number.isFinite(v) && v >= 0 ? v : 0 };
    setDl(next);
    saveDlSettings(next);
  }

  function toggleDevtools(on: boolean) {
    setDevtools(on);
    setDevtoolsEnabled(on);
    toast(on ? `Developer tools enabled - press ${DEVTOOLS_SHORTCUT}` : "Developer tools disabled", "success");
  }

  const [bdm, setBdm] = useState({
    enabled: false,
    portalUrl: "https://bilal-drive-man.vercel.app",
    machine: "FDM-PC1",
    destRoot: "",
    hasKey: false,
    status: "",
  });
  const [bdmKey, setBdmKey] = useState("");
  useEffect(() => {
    bdmGetConfig().then((c) => c && setBdm(c)).catch(() => {});
  }, []);
  async function saveBdm() {
    await bdmSetConfig(bdm.enabled, bdm.portalUrl, bdm.machine, bdm.destRoot, bdmKey || undefined);
    setBdmKey("");
    const c = await bdmGetConfig().catch(() => null);
    if (c) setBdm(c);
    markSaved("bdm", "Sync settings saved");
  }
  async function pickDestRoot() {
    const picked = await pickFolder({ title: "BDM download folder", startDir: bdm.destRoot || undefined, purpose: "bdm" });
    if (picked) setBdm((b) => ({ ...b, destRoot: picked }));
  }

  useEffect(() => {
    getVersion().then(setAppVersion).catch(() => {});
    (async () => {
      const [gi, gs, dk, ds] = await Promise.all([
        getSecret(SECRET_KEYS.drive.id),
        getSecret(SECRET_KEYS.drive.secret),
        getSecret(SECRET_KEYS.dropbox.id),
        getSecret(SECRET_KEYS.dropbox.secret),
      ]);
      if (gi) setGoogleId(gi);
      if (gs) setGoogleSecret(gs);
      if (dk) setDropboxKey(dk);
      if (ds) setDropboxSecret(ds);
    })();
    getSecret(SECRET_KEYS.notion).then((t) => t && (setNotionToken(t), setLoadedToken(t))).catch(() => {});
  }, []);

  function markSaved(key: string, msg: string) {
    toast(msg, "success");
    setSaved(key);
    setTimeout(() => setSaved((s) => (s === key ? null : s)), 2200);
  }

  async function saveGoogle() {
    await Promise.all([setSecret(SECRET_KEYS.drive.id, googleId), setSecret(SECRET_KEYS.drive.secret, googleSecret)]);
    markSaved("google", "Google credentials saved");
  }
  async function saveDropbox() {
    await Promise.all([setSecret(SECRET_KEYS.dropbox.id, dropboxKey), setSecret(SECRET_KEYS.dropbox.secret, dropboxSecret)]);
    markSaved("dropbox", "Dropbox credentials saved");
  }
  async function saveNotion() {
    const id = parseNotionId(notionUrl);
    if (!id) {
      toast("Couldn't find a Notion database id in that URL", "error");
      return false;
    }
    const tok = notionToken.trim();
    if (!tok) {
      toast("Enter your Notion integration token", "error");
      return false;
    }
    await setSecret(SECRET_KEYS.notion, tok);
    useSettings.getState().setNotionTokenSet(true);
    setLoadedToken(tok);
    setNotionToken(tok);
    setNotionDbId(id);
    setNotionUrl(id);
    markSaved("notion", "Notion connection saved");
  }
  async function testNotion() {
    const id = parseNotionId(notionUrl) ?? notionDbId;
    if (!id) {
      setNotionStatus({ ok: false, text: "Enter a database URL first" });
      return false;
    }
    try {
      // Test what is on screen: persist a newly typed token first (the backend reads the keychain).
      const tok = notionToken.trim();
      if (tok && tok !== loadedToken) {
        await setSecret(SECRET_KEYS.notion, tok);
        useSettings.getState().setNotionTokenSet(true);
        setLoadedToken(tok);
      }
      await notionTest(id);
      setNotionStatus({ ok: true, text: "Connected" });
    } catch (e) {
      setNotionStatus({ ok: false, text: String(e) });
      throw e;
    }
  }
  async function chooseStaging() {
    const picked = await pickFolder({ title: "Project staging folder", startDir: projectStaging || undefined, purpose: "projects" });
    if (picked) {
      setProjectStaging(picked);
      markSaved("staging", "Staging folder set");
    }
  }
  async function chooseFolder() {
    const picked = await pickFolder({ title: "Default download folder", startDir: folder || undefined, purpose: "download" });
    if (picked) {
      setFolder(picked);
      saveRaw(FOLDER_KEY, picked);
      markSaved("folder", "Default folder set");
    }
  }

  const tick = (key: string) =>
    saved === key ? (
      <span className="flex items-center gap-1 text-[12.5px] text-[var(--ok)]">
        <Check size={14} /> Saved
      </span>
    ) : null;

  const activeLabel = NAV.flatMap((g) => g.items).find((i) => i.key === tab)?.label ?? "Settings";
  return (
    <div className="flex h-[74vh] max-h-[700px] min-h-[460px] gap-3 p-3">
      {/* Left nav: its own panel, grouped sections. */}
      <nav className="ui-card flex w-[214px] shrink-0 flex-col overflow-y-auto p-2">
        <div className="flex items-center gap-2 px-2.5 pb-3 pt-2">
          <LogoMark size={22} />
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">Settings</span>
        </div>
        {NAV.map((grp) => (
          <div key={grp.group} className="mb-2">
            <div className="px-3 pb-1 pt-1.5 text-[11.5px] font-medium text-[var(--mut)]">{grp.group}</div>
            <div className="flex flex-col gap-0.5">
              {grp.items.map((it) => {
                const on = tab === it.key;
                return (
                  <button
                    key={it.key}
                    onClick={() => setTab(it.key)}
                    aria-current={on ? "page" : undefined}
                    className={`flex h-[36px] w-full items-center gap-[10px] rounded-[var(--r-ctl)] px-3 text-left text-[13.5px] ${on ? "bg-[var(--acc)] text-[var(--onacc)] shadow-[var(--shadow-panel)]" : "text-[var(--ink-soft)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]"}`}
                  >
                    <it.icon size={16} className={on ? "text-[var(--onacc)]" : "text-[var(--mut)]"} /> {it.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        <div className="mt-auto px-3 pb-1 pt-3 text-[11.5px] text-[var(--faint)]">{appVersion ? `FDM ${appVersion}` : "FDM"}</div>
      </nav>

      {/* Right pane - the active section. */}
      <div className="scroll-fade min-w-0 flex-1 overflow-y-auto pb-4 pl-2 pr-3 pt-3">
        <div key={tab} className="screen-in flex flex-col gap-3">
          <div className="mb-1 pr-10">
            <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[var(--ink)]">{activeLabel}</h1>
            <p className="mt-0.5 text-[13px] text-[var(--mut)]">{SUB[tab]}</p>
          </div>

          {tab === "general" && (
            <>
              <Section title="Appearance">
                <Row title="Theme" hint="Light or dark interface.">
                  <div className="seg">
                    <button onClick={() => setTheme("light")} className={theme === "light" ? "on" : ""}>
                      <Sun size={13} /> Light
                    </button>
                    <button onClick={() => setTheme("dark")} className={theme === "dark" ? "on" : ""}>
                      <Moon size={13} /> Dark
                    </button>
                  </div>
                </Row>
                <Row title="Accent colour" hint="Used for primary buttons, selection and progress.">
                  <div className="flex items-center gap-2">
                    {ACCENTS.map((a) => (
                      <button
                        key={a}
                        onClick={() => setAccent(a)}
                        aria-label={`${ACCENT_LABEL[a]} accent`}
                        data-tip={ACCENT_LABEL[a]}
                        className={`relative flex h-[30px] w-[30px] items-center justify-center rounded-full ring-2 ring-offset-2 ring-offset-[var(--panel)] transition-shadow ${
                          accent === a ? "ring-[var(--acc)]" : "ring-transparent hover:ring-[var(--edge-strong)]"
                        }`}
                      >
                        <span className="h-[22px] w-[22px] rounded-full" style={{ background: ACCENT_SWATCH[a] }} />
                        {accent === a && <Check size={12} className="absolute text-white mix-blend-difference" />}
                      </button>
                    ))}
                  </div>
                </Row>
                <Row
                  title="High contrast"
                  hint={theme === "dark" ? "Pitch-black background with brighter accents." : "Applies in dark mode: pitch-black background with brighter accents."}
                >
                  <Switch on={highContrast} onChange={setHighContrast} label="High contrast" />
                </Row>
                <Row title="Sidebar order" hint="Drag sidebar items to rearrange them.">
                  <Button variant="secondary" onClick={() => setSidebarOrder([])} disabled={sidebarOrder.length === 0}>
                    Reset order
                  </Button>
                </Row>
              </Section>
              <Section title="File browser">
                <Row
                  title="Open with a single click"
                  hint={
                    singleClickOpen
                      ? "One click opens folders and shows files. Select with the checkbox or by dragging."
                      : "One click selects, double-click opens - like Finder and Explorer."
                  }
                >
                  <Switch on={singleClickOpen} onChange={setSingleClickOpen} label="Open with a single click" />
                </Row>
              </Section>
              <StartupSection />
            </>
          )}

          {tab === "notifications" && (
            <Section title="When a transfer finishes">
              <Row title="Desktop notification" hint="A system notification for each finished download or upload.">
                <Switch on={notify} onChange={setNotify} label="Desktop notification" />
              </Row>
              <Row title="Pop-up in FDM" hint="A notification at the top of the window when a download finishes or fails.">
                <Switch on={completionPopups} onChange={setCompletionPopups} label="Pop-up in FDM" />
              </Row>
              <Row title="Completion chime" hint="Play a short sound when a transfer completes.">
                <Switch on={sound} onChange={setSound} label="Completion chime" />
              </Row>
              <Row title="Transfers drawer" hint="The floating panel (or round button) showing live transfers.">
                <Switch on={showDrawer} onChange={setShowDrawer} label="Transfers drawer" />
              </Row>
            </Section>
          )}

          {tab === "updates" && (
            <Section title="Software update">
              <Row
                title={appVersion ? `FDM ${appVersion}` : "FDM"}
                hint={
                  updater.phase === "checking" ? (
                    <span className="flex items-center gap-1.5">
                      <Loader2 size={13} className="animate-spin" /> Checking…
                    </span>
                  ) : updater.phase === "uptodate" ? (
                    <span className="flex items-center gap-1.5 text-[var(--ok)]">
                      <Check size={13} /> You're on the latest version.
                    </span>
                  ) : updater.phase === "available" ? (
                    <span className="text-[var(--ink)]">Version {updater.version} is available.</span>
                  ) : updater.phase === "downloading" ? (
                    "Downloading update…"
                  ) : updater.phase === "error" ? (
                    <span className="text-[var(--err)]">{updater.error}</span>
                  ) : (
                    "FDM also checks automatically on launch."
                  )
                }
              >
                {updater.phase === "available" ? (
                  <Button variant="primary" onClick={() => void updater.install()}>
                    <Download size={15} /> Install &amp; restart
                  </Button>
                ) : (
                  <FeedbackButton
                    onAction={async () => {
                      await updater.check(true);
                      if (useUpdater.getState().phase === "error") throw new Error("check failed");
                    }}
                    disabled={updater.phase === "downloading"}
                  >
                    <RefreshCw size={15} /> Check for updates
                  </FeedbackButton>
                )}
              </Row>
              <Row title="What's new" hint="See the welcome tour for the v3 design again.">
                <Button variant="secondary" onClick={() => window.dispatchEvent(new Event(SHOW_WHATS_NEW_EVENT))}>
                  <CubeGlyph size={15} color="currentColor" /> Show
                </Button>
              </Row>
            </Section>
          )}

          {tab === "downloads" && (
            <>
            <Section title="Location">
              <Row title="Default download folder" wide hint="Downloads are saved here unless you choose otherwise.">
                <PathBox>{folder || "Not set"}</PathBox>
                <Button variant="primary" onClick={chooseFolder}>
                  <FolderOpen size={15} /> Choose…
                </Button>
                {tick("folder")}
              </Row>
              <Row title="Ask where to save" hint="Pick a folder for each download sent from the browser.">
                {tick("askwhere")}
                <Switch on={askWhere} onChange={toggleAskWhere} label="Ask where to save" />
              </Row>
            </Section>
            <Section title="Projects">
              <Row title="Project staging folder" wide hint="Project downloads land here before they are copied to drives.">
                <PathBox>{projectStaging || (effectiveStaging() ? `Default download folder · ${effectiveStaging()}` : "Not set")}</PathBox>
                <Button variant="primary" onClick={chooseStaging}>
                  <FolderOpen size={15} /> Choose…
                </Button>
                {tick("staging")}
              </Row>
              <Row title="Auto-copy to drives" hint="Copy a finished project to its hard drives automatically.">
                <Switch on={autoCopy} onChange={setAutoCopy} label="Auto-copy to drives" />
              </Row>
            </Section>
            </>
          )}

          {tab === "performance" && (
            <Section title="Download speed" hint="More connections are usually faster. 0 means no limit.">
              <Row title="Simultaneous downloads" hint="How many files download at the same time.">
                <input
                  type="number"
                  min={1}
                  value={concurrency}
                  onChange={(e) => setConcurrency(Number(e.target.value))}
                  aria-label="Simultaneous downloads"
                  className="field w-[88px] text-right"
                />
              </Row>
              <Row title="Connections per file" hint="Parallel streams for each file (1–16).">
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={dl.connections}
                  onChange={(e) => setDlField("connections", Number(e.target.value))}
                  aria-label="Connections per file"
                  className="field w-[88px] text-right"
                />
              </Row>
              <Row title="Bandwidth limit" hint="Cap total download speed in MB/s (0 = off).">
                <input
                  type="number"
                  min={0}
                  value={dl.bwLimitMbps}
                  onChange={(e) => setDlField("bwLimitMbps", Number(e.target.value))}
                  aria-label="Bandwidth limit"
                  className="field w-[88px] text-right"
                />
              </Row>
            </Section>
          )}

          {tab === "indexing" && (
            <Section title="Folder index">
              <Row title="Index folders automatically" hint={autoIndex ? "Folder sizes and file counts show everywhere, kept up to date in the background." : "Off - size folders on demand from the file browser."}>
                <Switch on={autoIndex} onChange={setAutoIndex} label="Index folders automatically" />
              </Row>
            </Section>
          )}

          {tab === "extension" && (
            <>
              <Section title="Pairing">
                <Row title="Pairing token" wide hint={<>Paste this into the extension's options. Keep it private. Listening on <span className="tnum">127.0.0.1:{INGEST_PORT}</span>.</>}>
                  <PathBox>{tokenErr ? "Unavailable" : token ?? "Loading…"}</PathBox>
                  <Button variant="primary" onClick={copyToken} disabled={!token}>
                    <Copy size={15} /> Copy
                  </Button>
                  {tick("token")}
                </Row>
              </Section>
              <Section title="Install">
                <Row title="Set up the Chrome extension" hint="Opens the extension folder so Chrome can load it.">
                  {tick("ext")}
                  <Button variant="primary" onClick={() => void installExtension()} disabled={extBusy}>
                    {extBusy ? <Loader2 size={15} className="animate-spin" /> : <Puzzle size={15} />}
                    Set up
                  </Button>
                </Row>
                {extFolder && (
                  <Row title="Extension folder" wide>
                    <PathBox>{extFolder}</PathBox>
                    <Button variant="secondary" onClick={() => void revealPath(extFolder).catch(() => {})}>
                      <FolderOpen size={15} /> Reveal
                    </Button>
                  </Row>
                )}
                <Row title="Steps" stack>
                  <ol className="ml-4 list-decimal space-y-1.5 text-[12.5px] leading-snug text-[var(--mut)]">
                    <li>
                      Click <span className="text-[var(--ink)]">Set up</span> - the extension folder opens in your file manager.
                    </li>
                    <li>
                      In Chrome, open <span className="tnum text-[var(--ink)]">chrome://extensions</span> and turn on{" "}
                      <span className="text-[var(--ink)]">Developer mode</span>.
                    </li>
                    <li>
                      Click <span className="text-[var(--ink)]">Load unpacked</span> and choose that folder.
                    </li>
                    <li>Open the extension's options, paste the pairing token and save.</li>
                    <li>A green dot in the extension means it's connected to FDM.</li>
                  </ol>
                </Row>
              </Section>
            </>
          )}

          {tab === "apis" && (
            <>
              <Section title="Google Drive" hint="Your Google OAuth client, shared by all Google accounts.">
                <Row stack>
                  <div className="grid grid-cols-2 gap-3">
                    <TextField label="Client ID" value={googleId} onChange={(e) => setGoogleId(e.target.value)} />
                    <TextField label="Client Secret" type="password" value={googleSecret} onChange={(e) => setGoogleSecret(e.target.value)} />
                  </div>
                  <div className="flex items-center justify-end gap-3">
                    <FeedbackButton onAction={saveGoogle}>Save Google credentials</FeedbackButton>
                  </div>
                </Row>
              </Section>
              <Section title="Dropbox" hint="Your Dropbox app, shared by all Dropbox accounts.">
                <Row stack>
                  <div className="grid grid-cols-2 gap-3">
                    <TextField label="App key" value={dropboxKey} onChange={(e) => setDropboxKey(e.target.value)} />
                    <TextField label="App secret" type="password" value={dropboxSecret} onChange={(e) => setDropboxSecret(e.target.value)} />
                  </div>
                  <div className="flex items-center justify-end gap-3">
                    <FeedbackButton onAction={saveDropbox}>Save Dropbox credentials</FeedbackButton>
                  </div>
                </Row>
              </Section>
            </>
          )}

          {tab === "sync" && (
            <Section title="Sync agent">
              <Row title="Enable sync" hint={bdm.status ? `Status: ${bdm.status}` : "Check the portal for assigned downloads."}>
                <Switch on={bdm.enabled} onChange={(v) => setBdm((b) => ({ ...b, enabled: v }))} label="Enable sync agent" />
              </Row>
              <Row stack>
                <div className="grid grid-cols-2 gap-3">
                  <TextField label="Portal URL" value={bdm.portalUrl} onChange={(e) => setBdm((b) => ({ ...b, portalUrl: e.target.value }))} />
                  <TextField label="Machine name" value={bdm.machine} onChange={(e) => setBdm((b) => ({ ...b, machine: e.target.value }))} />
                </div>
                <TextField
                  label={bdm.hasKey ? "API key (saved - leave blank to keep)" : "API key (x-api-key)"}
                  type="password"
                  placeholder={bdm.hasKey ? "••••••••" : ""}
                  value={bdmKey}
                  onChange={(e) => setBdmKey(e.target.value)}
                />
              </Row>
              <Row title="Download folder" wide hint="Downloads go to <folder>/client/couple.">
                <PathBox>{bdm.destRoot || "Not set"}</PathBox>
                <Button variant="secondary" onClick={pickDestRoot}>
                  <FolderOpen size={15} /> Choose…
                </Button>
              </Row>
              <div className="flex items-center justify-end gap-3 border-t border-[var(--line)] py-3.5">
                <FeedbackButton onAction={saveBdm}>Save sync settings</FeedbackButton>
              </div>
            </Section>
          )}

          {tab === "notion" && (
            <Section title="Notion connection" hint="Needs an integration with: Read content, Update content, Read comments, Read user information without email.">
              <Row stack>
                <div className="grid grid-cols-2 gap-3">
                  <TextField label="Integration token" type="password" value={notionToken} onChange={(e) => setNotionToken(e.target.value)} />
                  <TextField label="Database URL or ID" value={notionUrl} onChange={(e) => setNotionUrl(e.target.value)} />
                </div>
                <div className="flex items-center justify-end gap-3">
                  {notionStatus && <span className={`text-[12.5px] ${notionStatus.ok ? "text-[var(--ok)]" : "text-[var(--err)]"}`}>{notionStatus.text}</span>}
                  <FeedbackButton variant="secondary" onAction={testNotion}>Test connection</FeedbackButton>
                  <FeedbackButton onAction={saveNotion}>Save Notion connection</FeedbackButton>
                </div>
              </Row>
              <Row title="Update Notion status" hint="Mark projects Downloaded / Copied in Notion as work finishes.">
                <Switch on={notionWriteBack} onChange={setNotionWriteBack} label="Update Notion status" />
              </Row>
            </Section>
          )}

          {tab === "advanced" && (
            <Section title="Troubleshooting">
              <Row
                title="Developer tools"
                hint={
                  <span className="flex flex-wrap items-center gap-1">
                    Inspect the app when something looks wrong. Open with <Kbd>{DEVTOOLS_SHORTCUT}</Kbd>
                  </span>
                }
              >
                {devtools && (
                  <Button variant="secondary" onClick={toggleDevtoolsWindow}>
                    <Code2 size={15} /> Open
                  </Button>
                )}
                <Switch on={devtools} onChange={toggleDevtools} label="Enable developer tools" />
              </Row>
              <Row title="Error log" hint="FDM writes UI errors here. Send it along with a bug report.">
                <Button
                  variant="secondary"
                  onClick={() => void invoke<string>("ui_log_dir").then((d) => revealPath(d)).catch(() => toast("Couldn't open the log folder", "error"))}
                >
                  <FileText size={15} /> Open log folder
                </Button>
              </Row>
              <Row title="Preview update flow" hint="Walk through what users see when an update arrives - nothing is downloaded or installed.">
                <Button variant="secondary" onClick={() => updater.simulate()}>
                  <Download size={15} /> Preview
                </Button>
              </Row>
              <Row title="Reload window" hint="Redraw the interface. Downloads keep running.">
                <Button variant="secondary" onClick={() => location.reload()}>
                  <RotateCw size={15} /> Reload
                </Button>
              </Row>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}

/** Launch-on-startup toggle + a real Quit button (the window close button only
 *  hides FDM to the tray/menu bar so downloads keep running). */
function StartupSection() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    autostartIsEnabled()
      .then(setEnabled)
      .catch(() => setEnabled(false));
  }, []);

  const toggle = async () => {
    if (enabled === null || busy) return;
    setBusy(true);
    try {
      if (enabled) {
        await autostartDisable();
        setEnabled(false);
      } else {
        await autostartEnable();
        setEnabled(true);
      }
    } catch {
      /* leave the toggle where it was on failure */
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Startup & window">
      <Row title="Launch at login" hint="Start FDM in the background when you sign in.">
        <Switch on={enabled === true} onChange={() => void toggle()} disabled={enabled === null || busy} label="Launch at login" />
      </Row>
      <Row title="Quit FDM" hint="Closing the window keeps FDM running in the menu bar / tray so downloads continue.">
        <Button variant="danger" onClick={() => void quitApp()}>
          <Power size={15} /> Quit
        </Button>
      </Row>
    </Section>
  );
}
