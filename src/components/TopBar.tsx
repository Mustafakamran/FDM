import { Button } from "./ui";
import { pickLocalFile } from "../lib/local-review";
import { MonitorPlay } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Search, Settings as SettingsIcon, Bell, X, FlaskConical, Database, AlertTriangle, Check, Sparkles, Download } from "lucide-react";
import { SHOW_WHATS_NEW_EVENT } from "./WhatsNewDialog";
import { useToasts } from "../store/toast";
import { useUpdater } from "../store/updater";
import { MorphPopover } from "./ui/MorphPopover";
import { ThemeMorphIcon } from "./ui/ThemeMorphIcon";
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
    case "local-reviews":
      return "Local reviews";
    case "connection":
      return "Connection";
    case "download-history":
      return "Download history";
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
  // Keep the results mounted until the panel has folded away, so closing
  // animates instead of snapping shut.
  const [resultsMounted, setResultsMounted] = useState(false);
  useEffect(() => {
    if (open) {
      setResultsMounted(true);
      return;
    }
    const t = window.setTimeout(() => setResultsMounted(false), 380);
    return () => window.clearTimeout(t);
  }, [open]);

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
        // Windows draws the frame itself (edge, shadow, resize borders - and on Windows 11 its
        // own rounded corners), so the app never adds corners or an edge line of its own there.
        else if (!isMac) root.dataset.frame = "native";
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
      // Menus opened from inside the search (its filters) are drawn outside it - they count as inside.
      if ((e.target as Element | null)?.closest?.("[data-popover]")) return;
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
        {/* Home's own screens (Connection, Download history) sit under it: FDM / Home / page. */}
        {(view.kind === "connection" || view.kind === "download-history") && (
          <>
            <button onClick={showHome} className="shrink-0 transition-colors hover:text-[var(--ink)]">
              Home
            </button>
            <span className="text-[var(--faint)]">/</span>
          </>
        )}
        <span className="truncate font-medium text-[var(--ink)]">{page}</span>
      </nav>

      {/* FDM's big search - a floating control on the backdrop */}
      <div data-tauri-drag-region className="flex min-w-0 flex-1 justify-center px-4">
        {/* width animates: 520 at rest → 660 open (see .search-wrap) */}
        <div ref={searchRef} className={`search-wrap relative h-[34px] w-full ${open ? "is-open" : ""}`}>
          {/* One surface: at rest a 34px field; open, the field and its results
              lift into a single raised card that widens and unfolds. */}
          <div className="search-shell absolute inset-x-0 top-0 z-50">
            <div className="flex h-[34px] items-center gap-2.5 px-3">
              <Search size={15} className={`shrink-0 transition-colors ${open ? "text-[var(--ink)]" : "text-[var(--mut)]"}`} />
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
                placeholder="Search files, folders or commands"
                className="w-full bg-transparent text-[13.5px] text-[var(--ink)] placeholder:text-[var(--mut)] focus:outline-none"
              />
              {q ? (
                <button onClick={() => setQ("")} aria-label="Clear search" className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]">
                  <X size={13} />
                </button>
              ) : null}
            </div>
            <div className="search-body">
              <div>{resultsMounted && <GlobalSearchResults onClose={() => setOpen(false)} attached />}</div>
            </div>
          </div>
        </div>
      </div>


      {/* Primary action - Add download, on Home and Transfers only (elsewhere the page's own
          actions lead). Live transfer status lives in the floating Transfers drawer. */}
      {(view.kind === "home" || view.kind === "transfers") && (
        <div className="flex shrink-0 items-center gap-2">
          {view.kind === "home" && (
            <Button
              variant="secondary"
              onClick={() => void pickLocalFile().catch((err) => useToasts.getState().push(`Couldn't open it: ${err instanceof Error ? err.message : String(err)}`, "error"))}
              data-tip="Review a render or file on this computer"
            >
              <MonitorPlay size={15} /> Review file
            </Button>
          )}
          <UrlDownload />
        </div>
      )}


      {/* Icon actions - gapped so an open dropdown's tab never butts into its neighbour. */}
      {/* On Windows they're spaced to the window buttons' 46px rhythm, so the whole row is even. */}
      <div className={`ml-1 flex shrink-0 items-center ${isMac ? "gap-1.5" : "gap-3"}`}>
        {import.meta.env.DEV && <DevMenu />}
        <button
          onClick={() => togglePanel()}
          data-notif-toggle
          aria-label="Activity"
          data-tip="Activity"
          aria-expanded={activityOpen}
          className={`icon-btn tb-icon relative h-[34px] w-[34px] rounded-[var(--r-ctl)] ${activityOpen ? "on" : ""}`}
        >
          <Bell size={18} />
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
          onClick={(e) => switchThemeWithReveal(e.currentTarget, theme === "dark" ? "light" : "dark", setTheme)}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          data-tip={theme === "dark" ? "Light theme" : "Dark theme"}
          className="icon-btn tb-icon h-[34px] w-[34px] rounded-[var(--r-ctl)]"
        >
          <ThemeGlyph dark={theme === "dark"} />
        </button>
        <button onClick={openSettings} aria-label="Settings" data-tip="Settings" className="icon-btn tb-icon h-[34px] w-[34px] rounded-[var(--r-ctl)]">
          <SettingsIcon size={18} />
        </button>
      </div>

      {!isMac && <WindowButtons maximized={maximized} />}
    </header>
  );
}

/**
 * Window controls on Windows / Linux (macOS uses its native traffic lights). Our own set: the full
 * height of the top bar and flush to the window's top and right edges, so the corner closes the
 * app; icons on the same centre line and line weight as the app icons beside them, with a divider
 * between the two groups. (Windows 11 rounds the window's corner, and Close with it.)
 */
function WindowButtons({ maximized }: { maximized: boolean }) {
  const glyph = { width: 12, height: 12, viewBox: "0 0 12 12", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
  return (
    <div className="win-caption">
      <span className="win-sep" aria-hidden />
      <button onClick={() => appWindow.minimize()} aria-label="Minimize" className="win-cap">
        <svg {...glyph}>
          <path d="M1.25 6h9.5" />
        </svg>
      </button>
      <button onClick={() => appWindow.toggleMaximize()} aria-label={maximized ? "Restore" : "Maximize"} className="win-cap">
        <svg {...glyph}>
          {maximized ? (
            <>
              <rect x="1.25" y="3.75" width="7" height="7" rx="1" />
              <path d="M3.75 3.5V2.25c0-.55.45-1 1-1h5c.55 0 1 .45 1 1v5c0 .55-.45 1-1 1H8.5" />
            </>
          ) : (
            <rect x="1.25" y="1.25" width="9.5" height="9.5" rx="1" />
          )}
        </svg>
      </button>
      <button onClick={() => appWindow.close()} aria-label="Close" className="win-cap is-close">
        <svg {...glyph}>
          <path d="M1.5 1.5l9 9M10.5 1.5l-9 9" />
        </svg>
      </button>
    </div>
  );
}

/**
 * Switch theme with a circular reveal: the new theme grows out of the toggle
 * button over the old one (View Transitions API - WebView2 and WKWebView on
 * macOS 15+). Falls back to an instant switch where unsupported or when the
 * user prefers reduced motion.
 */
function switchThemeWithReveal(btn: HTMLElement, next: "light" | "dark", apply: (t: "light" | "dark") => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
  if (!doc.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    apply(next);
    return;
  }
  const r = btn.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const end = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const vt = doc.startViewTransition(() => flushSync(() => apply(next)));
  vt.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
        { duration: 800, easing: "cubic-bezier(0.32, 0.72, 0, 1)", pseudoElement: "::view-transition-new(root)" },
      );
    })
    .catch(() => {});
}

/** Theme toggle glyph: sun in dark mode ("switch to light"), moon in light. */
function ThemeGlyph({ dark }: { dark: boolean }) {
  return <ThemeMorphIcon moon={!dark} />;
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
        className={`icon-btn tb-icon h-[34px] w-[34px] rounded-[var(--r-ctl)] ${mockOn ? "on" : ""}`}
      >
        <FlaskConical size={18} />
      </button>
      <MorphPopover anchorRef={btnRef} open={open} onClose={() => setOpen(false)} width={220} className="p-2.5">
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
          <Sparkles size={14} /> Show What's new
        </button>
        <button
          onClick={() => {
            setOpen(false);
            const { push } = useToasts.getState();
            const samples: [string, "success" | "info" | "error"][] = [
              ["Indexed File requests", "success"],
              ["Indexed Deliverables", "success"],
              ["Moved 3 items to Backup", "info"],
              ["Couldn't reach Dropbox - retrying", "error"],
            ];
            samples.forEach(([m, t], i) => window.setTimeout(() => push(m, t, 6000 + i * 600), i * 450));
          }}
          className="menu-item"
        >
          <Bell size={14} /> Show sample notifications
        </button>
        <button
          onClick={() => {
            setOpen(false);
            useUpdater.getState().simulate();
          }}
          className="menu-item"
        >
          <Download size={14} /> Preview update flow
        </button>
      </MorphPopover>
    </>
  );
}
