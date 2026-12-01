import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Search, Settings as SettingsIcon, Bell, Minus, Square, X, FlaskConical, Database, AlertTriangle, Check, Sparkles } from "lucide-react";
import { SHOW_WHATS_NEW_EVENT } from "./WhatsNewDialog";
import { MorphPopover } from "./ui/MorphPopover";
import { useShallow } from "zustand/react/shallow";
import { showError } from "../store/error-dialog";
import { useApp, type View } from "../store/app";
import { useSearch } from "../store/search";
import { useNotifications, unreadCount } from "../store/notifications";
import { useUI } from "../store/ui";
import { useTheme } from "../store/theme";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { LogoMark } from "./ui/Logo";
import { GlobalSearchResults } from "./GlobalSearchResults";
import { UrlDownload } from "./UrlDownload";

const appWindow = getCurrentWindow();
const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);

/** The current screen's name for the "FDM / <page>" crumb. */
function pageName(view: View, _accountName?: string): string {
  switch (view.kind) {
    case "home":
      return "Home";
    case "browse":
      // The page title + breadcrumb already name the account/folder.
      return "Files";
    case "transfers":
      return "Transfers";
    case "new-folders":
      return "Recent Folders";
    case "shared":
      return "Shared Drives";
    case "links":
      return "Shared Links";
    case "review":
      return "Review";
    case "accounts":
      return "Accounts";
    default:
      return "FDM";
  }
}

/**
 * The app bar - TimerOS's layout: it is NOT a panel, it sits on the window
 * backdrop. Brand + "FDM / page" crumb on the left, FDM's big search in the
 * middle, then the primary action, the live status chip and the icon actions.
 */
export function TopBar() {
  const { view, accounts, showHome } = useApp(
    useShallow((s) => ({ view: s.view, accounts: s.accounts, showHome: s.showHome })),
  );
  const meta = useAccountMeta((s) => s.byId);
  const browseAccount = view.kind === "browse" ? accounts.find((a) => a.id === view.accountId) : undefined;
  const page = pageName(view, browseAccount ? accountLabel(meta[browseAccount.id]?.label, browseAccount) : undefined);
  const openSettings = useUI((s) => s.openSettings);
  const theme = useTheme((s) => s.theme);
  const setTheme = useTheme((s) => s.setTheme);
  const q = useSearch((s) => s.q);
  const setQ = useSearch((s) => s.set);
  const notifications = useNotifications((s) => s.items);
  const togglePanel = useNotifications((s) => s.togglePanel);
  const activityOpen = useNotifications((s) => s.panelOpen);
  const unread = unreadCount(notifications);
  const focusSeq = useSearch((s) => s.focusSeq);
  const requestFocus = useSearch((s) => s.focus);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const [maximized, setMaximized] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  // The unified search dropdown (files + commands) opens on focus, Slack-style.
  const [open, setOpen] = useState(false);

  // Track maximized / fullscreen. Either one squares the window off (no rounded
  // corners - see [data-frame] in index.css), and macOS fullscreen hides the
  // traffic lights, so the header drops their reserved space.
  useEffect(() => {
    const sync = () => {
      void Promise.all([appWindow.isMaximized().catch(() => false), appWindow.isFullscreen().catch(() => false)]).then(([max, full]) => {
        setMaximized(max);
        setFullscreen(full);
        const root = document.documentElement;
        if (full) root.dataset.frame = "fullscreen";
        else if (max && !isMac) root.dataset.frame = "maximized";
        else delete root.dataset.frame;
      });
    };
    sync();
    const un = appWindow.onResized(sync);
    return () => {
      un.then((f) => f()).catch(() => {});
    };
  }, []);

  // Cmd/Ctrl+K focuses the one search box - it IS the command palette now
  // (files + commands live in the results). Works from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        requestFocus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [requestFocus]);

  // Focus + select the input whenever focus is requested (Cmd+K bumps focusSeq).
  useEffect(() => {
    if (focusSeq === 0) return;
    inputRef.current?.focus();
    inputRef.current?.select();
    setOpen(true);
  }, [focusSeq]);

  // Close the dropdown on an outside click.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <header
      data-tauri-drag-region
      className={`relative z-30 flex h-[58px] shrink-0 select-none items-center gap-2 bg-transparent pr-3 ${isMac ? (fullscreen ? "pl-5" : "pl-[96px]") : "pl-4 !pr-0"} transition-[padding] duration-300 ease-[var(--side-ease)]`}
    >
      {/* Brand + crumb: "FDM / page" */}
      <button onClick={showHome} aria-label="Home" className="flex shrink-0 items-center gap-2">
        <LogoMark size={24} radius={7} />
        <span className="text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--ink)]">FDM</span>
      </button>
      <nav data-tauri-drag-region className="flex min-w-0 shrink items-center gap-2 text-[13.5px] text-[var(--mut)]">
        <span className="text-[var(--faint)]">/</span>
        <span className="truncate font-medium text-[var(--ink)]">{page}</span>
      </nav>

      {/* FDM's big search - a floating control on the backdrop */}
      <div data-tauri-drag-region className="flex min-w-0 flex-1 justify-center px-4">
        <div ref={searchRef} className="relative w-full max-w-[560px]">
          <div
            className={`flex h-[34px] items-center gap-2 bg-[var(--panel)] px-3 shadow-[var(--shadow-panel)] transition-[border-radius] duration-150 ${
              open ? "rounded-t-[var(--r-ctl)] rounded-b-none" : "rounded-[var(--r-ctl)]"
            }`}
          >
            <Search size={15} className="shrink-0 text-[var(--faint)]" />
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onFocus={() => setOpen(true)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setOpen(false);
                  setQ("");
                  inputRef.current?.blur();
                }
              }}
              placeholder="Search files, folders, or jump to anything…"
              className="w-full bg-transparent text-[13.5px] text-[var(--ink)] placeholder:text-[var(--faint)] focus:outline-none"
            />
            {q ? (
              <button onClick={() => setQ("")} aria-label="Clear search" className="text-[var(--faint)] hover:text-[var(--ink)]">
                <X size={14} />
              </button>
            ) : (
              <button
                onClick={() => requestFocus()}
                aria-label="Focus search"
                className="shrink-0 rounded-[5px] bg-[var(--well)] px-1.5 py-px text-[11px] font-medium text-[var(--faint)] hover:text-[var(--mut)]"
              >
                {isMac ? "⌘K" : "Ctrl K"}
              </button>
            )}
          </div>
          {/* Results panel - merged with the search box: no gap, square top
              corners meeting the box's squared bottom, one continuous surface. */}
          {open && (
            <div className="animate-dropdown absolute left-0 right-0 top-full z-50">
              <GlobalSearchResults onClose={() => setOpen(false)} attached />
            </div>
          )}
        </div>
      </div>

      {/* Primary action. (Live transfer status lives in the floating Transfers drawer.) */}
      <div className="flex shrink-0 items-center gap-2">
        <UrlDownload />
      </div>

      {/* Icon actions - gapped so an open dropdown's tab never butts into its neighbour. */}
      <div className="ml-1 flex shrink-0 items-center gap-1.5">
        {import.meta.env.DEV && <DevMenu />}
        <button
          onClick={() => togglePanel()}
          data-notif-toggle
          aria-label="Activity"
          data-tip="Activity"
          aria-expanded={activityOpen}
          className={`icon-btn relative h-[34px] w-[34px] rounded-[var(--r-ctl)] ${activityOpen ? "on" : ""}`}
        >
          <Bell size={17} />
          {unread > 0 && (
            <span
              key={unread}
              className="animate-badge absolute right-[3px] top-[3px] flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--acc)] px-1 text-[10px] font-semibold text-[var(--onacc)]"
            >
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </button>
        <button
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          data-tip={theme === "dark" ? "Light theme" : "Dark theme"}
          className="icon-btn h-[34px] w-[34px] rounded-[var(--r-ctl)]"
        >
          <ThemeGlyph dark={theme === "dark"} />
        </button>
        <button onClick={openSettings} aria-label="Settings" data-tip="Settings" className="icon-btn h-[34px] w-[34px] rounded-[var(--r-ctl)]">
          <SettingsIcon size={17} />
        </button>

        {/* Custom window controls on Windows/Linux; macOS uses its native
            traffic lights (top-left) instead. */}
        {/* Windows 11-style caption buttons: 46px wide, flush to the top-right
            edge, thin glyphs, red close. (macOS uses its native traffic lights.) */}
        {!isMac && (
          <div className="ml-2 flex self-start">
            <button onClick={() => appWindow.minimize()} aria-label="Minimize" className="grid h-[34px] w-[46px] place-items-center text-[var(--ink)] transition-colors hover:bg-[var(--hover)]">
              <Minus size={16} strokeWidth={1.25} />
            </button>
            <button onClick={() => appWindow.toggleMaximize()} aria-label={maximized ? "Restore" : "Maximize"} className="grid h-[34px] w-[46px] place-items-center text-[var(--ink)] transition-colors hover:bg-[var(--hover)]">
              {maximized ? (
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.1" aria-hidden>
                  <rect x="0.55" y="2.55" width="8.9" height="8.9" rx="1.2" />
                  <path d="M3 2.5V1.8c0-.7.5-1.2 1.2-1.2h5.9c.7 0 1.3.6 1.3 1.3v5.9c0 .7-.5 1.2-1.2 1.2h-.7" />
                </svg>
              ) : (
                <Square size={12} strokeWidth={1.25} />
              )}
            </button>
            <button onClick={() => appWindow.close()} aria-label="Close" className="grid h-[34px] w-[46px] place-items-center rounded-tr-[var(--window-radius)] text-[var(--ink)] transition-colors hover:bg-[#c42b1c] hover:text-white">
              <X size={17} strokeWidth={1.25} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

/**
 * Theme toggle glyph: a solid sun (shown in dark mode - "switch to light") and
 * a solid crescent (light mode - "switch to dark"), cross-faded with a small
 * turn. Filled shapes instead of hairline rays so it reads at 17px.
 */
function ThemeGlyph({ dark }: { dark: boolean }) {
  const t = "transition-[opacity,transform] duration-300 ease-[var(--ease-out)]";
  return (
    <span className="relative grid h-[18px] w-[18px] place-items-center">
      <svg viewBox="0 0 24 24" width="18" height="18" className={`absolute ${t} ${dark ? "rotate-0 opacity-100" : "-rotate-90 scale-75 opacity-0"}`} aria-hidden>
        <circle cx="12" cy="12" r="4.6" fill="currentColor" />
        <g stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
          <path d="M12 2.6v1.6M12 19.8v1.6M2.6 12h1.6M19.8 12h1.6M5.35 5.35l1.13 1.13M17.52 17.52l1.13 1.13M5.35 18.65l1.13-1.13M17.52 6.48l1.13-1.13" />
        </g>
      </svg>
      <svg viewBox="0 0 24 24" width="18" height="18" className={`absolute ${t} ${dark ? "rotate-90 scale-75 opacity-0" : "rotate-0 opacity-100"}`} aria-hidden>
        <path d="M20.2 14.6A8.4 8.4 0 0 1 9.4 3.8a.6.6 0 0 0-.8-.7A9.2 9.2 0 1 0 20.9 15.4a.6.6 0 0 0-.7-.8Z" fill="currentColor" />
      </svg>
    </span>
  );
}

/**
 * DEV-only (npm run tauri dev / vite): flask button with a small dev menu -
 * toggle mock data (persists, reloads the app) and preview the error dialog.
 * Shows a "Mock data" chip while mock data is on.
 */
function DevMenu() {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const tauri = "__TAURI_INTERNALS__" in window;
  // In a plain browser the mock is always on (there's no backend).
  const mockOn = !tauri || localStorage.getItem("fdm_dev_mock") === "1";
  const toggleMock = async () => {
    // Mock data must never leak into real app data: snapshot on, restore off.
    const mock = await import("../dev/preview-mock");
    if (mockOn) {
      localStorage.removeItem("fdm_dev_mock");
      mock.restoreRealData();
    } else {
      mock.snapshotRealData();
      localStorage.setItem("fdm_dev_mock", "1");
    }
    location.reload();
  };
  const sampleError = () =>
    showError(
      "Could not open this folder",
      "This folder is not where FDM expected it. It may have been unshared, renamed, or moved on the cloud. Try Retry, or reach it from search or a Drive link.",
      'rc operations/list failed: 404 Not Found { "error": "error in ListJSON: directory not found", "input": { "fs": "drive_photographybyrafay,shared_with_me=true:", "opt": { "recurse": false }, "remote": "General Production" }, "path": "operations/list", "status": 404 }',
      () => {},
    );
  return (
    <>
      {mockOn && (
        <span className="chip h-[24px] px-2 text-[11.5px] font-medium" data-tip="Dev: showing mock data">
          Mock data
        </span>
      )}
      <button
        ref={btnRef}
        onClick={() => setOpen((o) => !o)}
        aria-label="Dev menu"
        data-tip="Dev"
        className={`icon-btn h-[34px] w-[34px] rounded-[var(--r-ctl)] ${mockOn ? "on" : ""}`}
      >
        <FlaskConical size={16} />
      </button>
      <MorphPopover anchorRef={btnRef} open={open} onClose={() => setOpen(false)} width={220} className="p-1">
        <button
          disabled={!tauri}
          onClick={() => {
            setOpen(false);
            void toggleMock();
          }}
          className="menu-item disabled:opacity-40"
        >
          <Database size={14} /> {tauri ? "Use mock data" : "Mock data (browser preview)"}
          {mockOn && <Check size={13} className="ml-auto text-[var(--acc)]" />}
        </button>
        <button
          onClick={() => {
            setOpen(false);
            sampleError();
          }}
          className="menu-item"
        >
          <AlertTriangle size={14} /> Show sample error
        </button>
        <button
          onClick={() => {
            setOpen(false);
            window.dispatchEvent(new Event(SHOW_WHATS_NEW_EVENT));
          }}
          className="menu-item"
        >
          <Sparkles size={14} /> Show welcome dialog
        </button>
      </MorphPopover>
    </>
  );
}
