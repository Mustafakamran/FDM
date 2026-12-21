import { pickLocalFile } from "../lib/local-review";
import { matches } from "../lib/shortcuts";
import { usePreview } from "../store/preview";
import { useUI } from "../store/ui";
import { useToasts } from "../store/toast";
import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { useApp } from "../store/app";
import { useSearch } from "../store/search";
import { TopBar } from "./TopBar";
import { Sidebar } from "./Sidebar";
import { BrowsePane } from "./BrowsePane";
import { TransfersView } from "./TransfersView";
import { Dashboard } from "./Dashboard";
import { ConnectView } from "./ConnectView";
import { IndexBanner } from "./IndexBanner";
import { CopyToDropboxHost } from "./projects/CopyToDropbox";
import { SavePrompt } from "./SavePrompt";
import { WhatsNewDialog } from "./WhatsNewDialog";
import { FilePickerHost } from "./FilePicker";
import { ToastHost } from "./ToastHost";
import { ErrorDialog } from "./ErrorDialog";
import { NotificationsPanel } from "./NotificationsPanel";
import { SettingsDialog } from "./SettingsDialog";
import { PreviewOverlay } from "./PreviewOverlay";
import { NewFoldersView } from "./NewFoldersView";
import { SharedDrivesView } from "./SharedDrivesView";
import { LinksView } from "./LinksView";
import { LocalReviewsView } from "./LocalReviewsView";
import { ConnectionView } from "./ConnectionView";
import { DownloadHistoryView } from "./DownloadHistoryView";
import { ProjectsView } from "./projects/ProjectsView";
import { DrivesView } from "./projects/DrivesView";
import { startDrivePolling, startProjectsPolling } from "../store/projects";
import { SyncPill } from "./projects/SyncStatus";
import { TooltipLayer } from "./ui/Tooltip";
import { CopyMenuHost } from "./ui/CopyText";
import { DownloadsDock } from "./DownloadsDock";

export function AppShell() {
  const { view, accounts } = useApp(useShallow((s) => ({ view: s.view, accounts: s.accounts })));
  const browseAccount = view.kind === "browse" ? accounts.find((a) => a.id === view.accountId) : undefined;
  const goBack = useApp((s) => s.goBack);
  const goForward = useApp((s) => s.goForward);

  // Projects: notice a target drive being plugged in (auto-copy) while the app runs.
  useEffect(() => startDrivePolling(), []);
  useEffect(() => startProjectsPolling(), []);

  // Global Back/Forward: Alt+←/→ and the mouse back/forward buttons (button 3/4),
  // so navigation history works everywhere - matching a native file browser.
  useEffect(() => {
    const isEditable = (el: EventTarget | null) =>
      el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
    // Back while a search is active dismisses the search overlay first (it sits
    // OVER the current view), so Back never silently changes a hidden view.
    const back = () => {
      if (useSearch.getState().q.trim()) {
        useSearch.getState().set("");
        return;
      }
      goBack();
    };
    const forward = () => {
      if (useSearch.getState().q.trim()) return; // Forward is meaningless while searching
      goForward();
    };
    const onKey = (e: KeyboardEvent) => {
      // Don't hijack Option/Alt+← word-navigation inside text fields, or keys meant for a dialog.
      if (isEditable(e.target)) return;
      const app = useApp.getState();
      const run: [string, () => void][] = [
        ["app.review", () => void pickLocalFile().catch((err) => useToasts.getState().push(`Couldn't open it: ${err instanceof Error ? err.message : String(err)}`, "error"))],
        ["app.settings", () => useUI.getState().openSettings()],
        ["app.back", back],
        ["app.forward", forward],
        ["app.home", app.showHome],
        ["app.localReviews", app.showLocalReviews],
        ["app.projects", app.showProjects],
        ["app.transfers", () => app.showTransfers()],
      ];
      const hit = run.find(([id]) => matches(e, id));
      if (!hit) return;
      // With the viewer open these would change the screen hidden behind it.
      if (usePreview.getState().current && hit[0] !== "app.review") return;
      e.preventDefault();
      hit[1]();
    };
    // Suppress the WebView's own history navigation on the mouse back/forward
    // buttons (some engines start it on mousedown) so it can't double up with
    // our handler; run our action on mouseup.
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) e.preventDefault();
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        back();
      } else if (e.button === 4) {
        e.preventDefault();
        forward();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [goBack, goForward]);

  return (
    <div
      className="app-frame flex h-screen flex-col overflow-hidden rounded-[var(--window-radius)] shadow-[inset_0_0_0_1px_var(--edge)]"
      style={{ background: "var(--outer)" }}
    >
      <SyncPill />
      <TopBar />
      <ToastHost />
      <SavePrompt />
      <WhatsNewDialog />
      <FilePickerHost />
      <ErrorDialog />
      <NotificationsPanel />
      <SettingsDialog />
      <PreviewOverlay />
      <TooltipLayer />
      <CopyMenuHost />
      {/* Transfers: a floating pill in the bottom-right corner that grows into the card (not on the
          Transfers screen, which shows its own table). */}
      {view.kind !== "transfers" && <DownloadsDock />}

      {/* v3 shell (TimerOS): the sidebar is the only framed panel; screens draw
          their own cards straight on the window backdrop. */}
      <div className="flex min-h-0 flex-1 gap-4 pb-4 pl-4">
        <Sidebar />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <main className="relative min-h-0 flex-1">
            {/* Keyed by screen so each one enters with TimerOS's fade + rise. */}
            <div key={view.kind} className="screen-in h-full">
              {/* Search is an anchored dropdown in the TopBar (not a full-page
                  takeover), so the normal view always renders underneath it. */}
              {view.kind === "home" && <Dashboard />}
              {view.kind === "new-folders" && <NewFoldersView />}
              {view.kind === "shared" && <SharedDrivesView />}
              {view.kind === "links" && <LinksView />}
              {view.kind === "local-reviews" && <LocalReviewsView />}
              {view.kind === "connection" && <ConnectionView />}
              {view.kind === "download-history" && <DownloadHistoryView />}
              {view.kind === "projects" && <ProjectsView />}
              {view.kind === "drives" && <DrivesView />}
              {view.kind === "accounts" && <ConnectView />}
              {view.kind === "transfers" && <TransfersView filter={view.filter} />}
              {view.kind === "browse" &&
                (browseAccount ? (
                  <BrowsePane account={browseAccount} section={view.section} path={view.path} />
                ) : (
                  <ConnectView />
                ))}
            </div>
            {/* App-wide Shared Drive dock (tab rail + slide-over) - outside the
                keyed screen so its tabs persist across navigation. */}
          </main>
          {/* Indexing status floats at the top centre, everywhere. */}
          <IndexBanner />
          <CopyToDropboxHost />
        </div>
      </div>
    </div>
  );
}
