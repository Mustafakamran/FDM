import { useShallow } from "zustand/react/shallow";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FolderOpen, Check, Download, Loader2, Copy, Puzzle, Sun, Moon, Monitor, ArrowDownUp, Power, KeyRound, Code2, SlidersHorizontal, FileText, RotateCw, Info, Keyboard, Database, Search, X, type LucideIcon } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { pickFolder } from "../store/file-picker";
import { getVersion } from "@tauri-apps/api/app";
import { enable as autostartEnable, disable as autostartDisable, isEnabled as autostartIsEnabled } from "@tauri-apps/plugin-autostart";
import { getSecret, setSecret, SECRET_KEYS, ingestToken, prepareExtension, revealPath, quitApp } from "../lib/tauri/commands";
import { Button, TextField } from "./ui";
import { LogoMark } from "./ui/Logo";
import { NotionIcon as NotionMark } from "./icons";
import { FeedbackButton } from "./ui/FeedbackButton";
import { DEVTOOLS_SHORTCUT, devtoolsEnabled, setDevtoolsEnabled, toggleDevtools as toggleDevtoolsWindow } from "../lib/ui-health";
import { searchSettings, type SettingEntry, type SettingsTab } from "../lib/settings-search";
import { useToasts } from "../store/toast";
import { useTransfers } from "../store/transfers";
import { useUpdater } from "../store/updater";
import { StorageSection } from "./StorageSection";
import { KeyboardSection } from "./KeyboardSection";
import { AppSection, CreatorSection } from "./AboutSection";
import { themeFor, useTheme, type ThemeMode } from "../store/theme";
import { switchThemeWithReveal } from "../lib/theme-reveal";
import { GlassSettings } from "./GlassSettings";
import { AccentPicker } from "./AccentPicker";
import { useSettings, effectiveStaging } from "../store/settings";
import { loadDlSettings, saveDlSettings, type DlSettings } from "../lib/dl-settings";
import { getAskWhereToSave, setAskWhereToSave } from "../lib/ask-where";
import { FOLDER_KEY } from "../lib/ingest";
import { loadRaw, saveRaw } from "../lib/persisted";
import { parseNotionId, notionTest } from "../lib/tauri/projects";

/** Fixed loopback port the ingest server binds (shared with the extension). */
const INGEST_PORT = 53713;

type Tab = SettingsTab;
const PLATFORM = typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent;
const SYSTEM_NAME = /mac/i.test(PLATFORM) ? "macOS" : /win/i.test(PLATFORM) ? "Windows" : "the system";

const NotionIcon = NotionMark as unknown as LucideIcon;

/** Left-nav sections. */
const NAV: { group: string; items: { key: Tab; label: string; icon: LucideIcon }[] }[] = [
  {
    group: "App",
    items: [
      { key: "general", label: "General", icon: SlidersHorizontal },
      { key: "transfers", label: "Transfers", icon: ArrowDownUp },
      { key: "files", label: "Files", icon: FolderOpen },
      { key: "keyboard", label: "Keyboard", icon: Keyboard },
      { key: "storage", label: "Storage", icon: Database },
    ],
  },
  {
    group: "Connections",
    items: [
      { key: "apis", label: "Cloud API keys", icon: KeyRound },
      { key: "notion", label: "Notion", icon: NotionIcon },
      { key: "extension", label: "Browser extension", icon: Puzzle },
    ],
  },
  {
    group: "FDM",
    items: [
      { key: "about", label: "About", icon: Info },
      { key: "advanced", label: "Developer", icon: Code2 },
    ],
  },
];

const SUB: Record<Tab, string> = {
  general: "Look, feel and how FDM starts.",
  transfers: "Where downloads land, how fast they go, and what you hear about them.",
  files: "How the file browser behaves.",
  keyboard: "Click a key, then press the one you want instead.",
  storage: "What FDM keeps on this computer to be fast. All of it can be rebuilt.",
  extension: "Send downloads from Chrome straight to FDM.",
  apis: "Your own OAuth apps for Google Drive and Dropbox.",
  notion: "Pull projects from Notion, download them and report back.",
  advanced: "Tools for troubleshooting.",
  about: "Your version, updates, and who makes FDM.",
};

/* ---------- building blocks: a titled section of label | control rows ---------- */

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section data-setting={title} className="ui-card px-5 pb-1 pt-4">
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
    <div data-setting={typeof title === "string" ? title : undefined} className={`border-t border-[var(--line)] py-3.5 first:border-t-0 ${below ? "flex flex-col gap-3" : "flex items-center justify-between gap-5"}`}>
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
  return <kbd className="rounded-[calc(6px*var(--r-scale))] bg-[var(--well)] px-1.5 py-0.5 font-sans text-[11.5px] font-medium text-[var(--ink-soft)] shadow-[inset_0_0_0_1px_var(--edge)]">{children}</kbd>;
}

export function SettingsView() {
  const [tab, setTab] = useState<Tab>("general");
  const theme = useTheme((s) => s.theme);
  const mode = useTheme((s) => s.mode);
  const pickMode = (el: HTMLElement, m: ThemeMode) => {
    const { setMode } = useTheme.getState();
    if (m === mode) return;
    const to = themeFor(m);
    if (to === theme) setMode(m);
    else switchThemeWithReveal(el, to, () => setMode(m));
  };
  const accent = useTheme((s) => s.accent);
  const highContrast = useTheme((s) => s.highContrast);
  const completionPopups = useSettings((s) => s.completionPopups);
  const sidebarOrder = useSettings((s) => s.sidebarOrder);
  const setSidebarOrder = useSettings((s) => s.setSidebarOrder);
  const showScrollbars = useSettings((s) => s.showScrollbars);
  const { smoothScroll, setSmoothScroll, scrollSmoothness, setScrollSmoothness } = useSettings(useShallow((s) => ({
    smoothScroll: s.smoothScroll, setSmoothScroll: s.setSmoothScroll, scrollSmoothness: s.scrollSmoothness, setScrollSmoothness: s.setScrollSmoothness,
  })));
  const setShowScrollbars = useSettings((s) => s.setShowScrollbars);
  const surface = useSettings((s) => s.surface);
  const setSurface = useSettings((s) => s.setSurface);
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
  const liveIndex = useSettings((s) => s.liveIndex);
  const setLiveIndex = useSettings((s) => s.setLiveIndex);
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

  // ---- search: what's typed replaces the menu with what it finds
  const [query, setQuery] = useState("");
  const [pick, setPick] = useState(0);
  const found = searchSettings(query);
  const at = Math.min(pick, Math.max(0, found.length - 1));
  const page = useRef<HTMLDivElement>(null);
  /** The setting to show, once its page is drawn. A new object each time, so the same one can be found twice. */
  const [goal, setGoal] = useState<SettingEntry | null>(null);
  const show = (e: SettingEntry) => {
    setTab(e.tab);
    setGoal({ ...e });
  };
  useEffect(() => {
    if (!goal || goal.tab !== tab) return;
    const el = [...(page.current?.querySelectorAll<HTMLElement>("[data-setting]") ?? [])].find((x) => x.dataset.setting === goal.title);
    if (!el) return;
    el.scrollIntoView?.({ block: "center" });
    el.classList.add("is-found");
    const t = window.setTimeout(() => el.classList.remove("is-found"), 1800);
    return () => {
      window.clearTimeout(t);
      el.classList.remove("is-found");
    };
  }, [goal, tab]);
  const labelOf = (t: Tab) => NAV.flatMap((g) => g.items).find((i) => i.key === t)?.label ?? "";

  const activeLabel = NAV.flatMap((g) => g.items).find((i) => i.key === tab)?.label ?? "Settings";
  return (
    <div className="flex h-[84vh] max-h-[860px] min-h-[460px] gap-3 p-3">
      {/* Left nav: its own panel, grouped sections. */}
      <nav className="settings-nav ui-card flex w-[240px] shrink-0 flex-col overflow-y-auto p-2">
        <div className="flex items-center gap-2 px-2.5 pb-3 pt-2">
          <LogoMark size={22} />
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">Settings</span>
        </div>
        <label className="relative mb-2 flex shrink-0 items-center">
          <Search size={14} className="pointer-events-none absolute left-3 text-[var(--mut)]" />
          <input
            autoFocus
            className="field h-[34px] w-full !pl-8 !pr-8 text-[13px]"
            placeholder="Search"
            aria-label="Search settings"
            role="combobox"
            aria-expanded={!!query.trim()}
            aria-controls="settings-found"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPick(0); }}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                // The first Esc clears the search; the next one closes Settings.
                e.stopPropagation();
                e.nativeEvent.stopImmediatePropagation();
                setQuery("");
              } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (found.length) setPick((at + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length);
              } else if (e.key === "Enter" && found[at]) show(found[at]);
            }}
          />
          {query && <button type="button" className="absolute right-1.5 grid h-6 w-6 place-items-center rounded-[var(--r-sm)] text-[var(--mut)] hover:text-[var(--ink)]" aria-label="Clear search" onClick={() => setQuery("")}><X size={13} /></button>}
        </label>
        {query.trim() ? (
          <div id="settings-found" role="listbox" aria-label="Settings found" className="flex flex-col gap-0.5">
            {found.map((e, i) => (
              <button
                key={`${e.tab}-${e.title}`}
                type="button"
                role="option"
                aria-selected={i === at}
                onMouseEnter={() => setPick(i)}
                onClick={() => show(e)}
                className={`flex w-full flex-col rounded-[var(--r-ctl)] px-3 py-2 text-left ${i === at ? "bg-[var(--hover)]" : ""}`}
              >
                <span className="w-full truncate text-[13.5px] text-[var(--ink)]">{e.title}</span>
                <span className="w-full truncate text-[12px] text-[var(--mut)]">{labelOf(e.tab)}</span>
              </button>
            ))}
            {!found.length && <p className="px-3 py-3 text-[13px] text-[var(--mut)]">No setting called &ldquo;{query.trim()}&rdquo;</p>}
          </div>
        ) : NAV.map((grp) => (
          <div key={grp.group} className="mb-2">
            <div className="px-3 pb-1 pt-1.5 text-[11.5px] font-medium text-[var(--mut)]">{grp.group}</div>
            <div className="flex flex-col gap-0.5">
              {grp.items.map((it) => {
                const on = tab === it.key;
                return (
                  <button
                    key={it.key}
                    onClick={() => { setGoal(null); setTab(it.key); }}
                    aria-current={on ? "page" : undefined}
                    className={`focus-accent flex h-[36px] w-full items-center gap-[10px] rounded-[var(--r-ctl)] px-3 text-left text-[13.5px] ${on ? "bg-[var(--acc)] text-[var(--onacc)] shadow-[var(--shadow-panel)]" : "text-[var(--ink-soft)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]"}`}
                  >
                    <it.icon size={18} /> {it.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Right pane - the active section. */}
      <div className="scroll-fade min-w-0 flex-1 overflow-y-auto pb-4 pl-2 pr-3 pt-3">
        <div key={tab} ref={page} className="screen-in flex flex-col gap-3">
          <div className="mb-1 pr-10">
            <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[var(--ink)]">{activeLabel}</h1>
            <p className="mt-0.5 text-[13px] text-[var(--mut)]">{SUB[tab]}</p>
          </div>

          {tab === "general" && (
            <>
              <Section title="Appearance">
                <Row title="Theme" hint={`Light, dark, or whichever ${SYSTEM_NAME} is in.`}>
                  <div className="seg" role="group" aria-label="Theme">
                    {([["light", Sun, "Light"], ["dark", Moon, "Dark"], ["system", Monitor, `Match ${SYSTEM_NAME}`]] as const).map(([m, Icon, label]) => (
                      <button key={m} aria-pressed={mode === m} onClick={(e) => pickMode(e.currentTarget, m)} className={mode === m ? "on" : ""}>
                        <Icon size={13} /> {label}
                      </button>
                    ))}
                  </div>
                </Row>
                <Row title="Accent colour" stack hint="Used for primary buttons, selection and progress.">
                  <AccentPicker theme={theme} value={accent} onPick={setAccent} />
                </Row>
                <Row title="Surfaces" hint="Menus, tooltips, notifications and this sidebar: plain, or glass.">
                  <div className="seg" role="group" aria-label="Surfaces">
                    {(["solid", "frosted"] as const).map((v) => (
                      <button key={v} className={surface === v ? "on" : ""} aria-pressed={surface === v} onClick={() => setSurface(v)}>{v === "solid" ? "Solid" : "Glass"}</button>
                    ))}
                  </div>
                </Row>
                {surface === "frosted" && (
                  <Row title="Glass" stack hint="Pick a material, or adjust it yourself.">
                    <GlassSettings />
                  </Row>
                )}
                <Row
                  title="High contrast"
                  hint={theme === "dark" ? "Pitch-black background with brighter accents." : "Applies in dark mode: pitch-black background with brighter accents."}
                >
                  <Switch on={highContrast} onChange={setHighContrast} label="High contrast" />
                </Row>
                <Row title="Smooth scrolling" hint="Lists and pages glide instead of jumping with the wheel.">
                  <Switch on={smoothScroll} onChange={setSmoothScroll} label="Smooth scrolling" />
                </Row>
                {smoothScroll && (
                  <Row title="Smoothness" hint="Further right glides for longer. Scroll this page to feel it.">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={scrollSmoothness}
                      onChange={(e) => setScrollSmoothness(Number(e.target.value))}
                      aria-label="Smoothness"
                      className="slim-range w-[180px]"
                      style={{ "--at": `${scrollSmoothness}%` } as React.CSSProperties}
                    />
                    <span className="tnum w-[38px] text-right text-[12.5px] text-[var(--mut)]">{scrollSmoothness}%</span>
                  </Row>
                )}
                <Row title="Show scrollbars" hint="While you scroll. Off, they stay hidden and everything still scrolls.">
                  <Switch on={showScrollbars} onChange={setShowScrollbars} label="Show scrollbars" />
                </Row>
                <Row title="Sidebar order" hint="Drag sidebar items to rearrange them.">
                  <Button variant="secondary" onClick={() => setSidebarOrder([])} disabled={sidebarOrder.length === 0}>
                    Reset order
                  </Button>
                </Row>
              </Section>
              <StartupSection />
            </>
          )}

          {tab === "transfers" && (
            <>
              <Section title="Saving">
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
              <Section title="Speed" hint="More connections are usually faster. 0 means no limit.">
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
            </>
          )}

          {tab === "files" && (
            <>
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
              <Section title="Search and folder sizes">
                <Row
                  title="Instant search"
                  hint={
                    liveIndex
                      ? "FDM keeps a list of everything on your drives, so results show as you type and folder sizes and file counts stay current."
                      : "Off - searches ask each drive, and folders are sized when you index them."
                  }
                >
                  <Switch on={liveIndex} onChange={setLiveIndex} label="Instant search" />
                </Row>
                <Row title="Read shared links too" hint="A shared link you open is read through once, for its folder sizes and file counts.">
                  <Switch on={autoIndex} onChange={setAutoIndex} label="Read shared links too" />
                </Row>
              </Section>
            </>
          )}

          {tab === "keyboard" && <KeyboardSection />}

          {tab === "about" && (
            <>
              <AppSection appVersion={appVersion} />
              <CreatorSection />
            </>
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

          {tab === "notion" && (
            <>
            <Section title="Notion connection" hint="Needs an integration with: Read, Update and Insert content, Read and Insert comments, Read user information without email.">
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

          {tab === "storage" && <StorageSection />}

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
