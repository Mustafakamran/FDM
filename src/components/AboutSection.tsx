import { useEffect, type ReactNode } from "react";
import { ChevronRight, ExternalLink, Globe } from "lucide-react";
import { openWebLink } from "../lib/tauri/commands";
import { useUpdater } from "../store/updater";
import { UI_BUILD } from "../lib/ui-build";
import { LogoMark } from "./ui/Logo";
import { UpdateStatus } from "./UpdateStatus";

export const GITHUB_REPO = "https://github.com/Mustafakamran/FDM";

/** Brand marks in FDM's line style (the icon set has none). */
const mark = (children: ReactNode) => (
  <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);
export const GitHubMark = () =>
  mark(
    <>
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </>,
  );

const LINKS: { name: string; handle: string; url: string; icon: ReactNode }[] = [
  { name: "GitHub", handle: "Mustafakamran", url: "https://github.com/Mustafakamran", icon: <GitHubMark /> },
  {
    name: "LinkedIn",
    handle: "mustafakurd",
    url: "https://www.linkedin.com/in/mustafakurd/",
    icon: mark(
      <>
        <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z" />
        <rect width="4" height="12" x="2" y="9" />
        <circle cx="4" cy="4" r="2" />
      </>,
    ),
  },
  {
    name: "Instagram",
    handle: "mustafak.kurd",
    url: "https://www.instagram.com/mustafak.kurd/",
    icon: mark(
      <>
        <rect width="20" height="20" x="2" y="2" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <path d="M17.5 6.5h.01" />
      </>,
    ),
  },
  {
    name: "YouTube",
    handle: "MustafaKKurd",
    url: "https://youtube.com/@MustafaKKurd",
    icon: mark(
      <>
        <rect width="20" height="14" x="2" y="5" rx="4" />
        <path d="m10 9 5 3-5 3z" />
      </>,
    ),
  },
  {
    name: "Behance",
    handle: "mustafakamran",
    url: "https://www.behance.net/mustafakamran",
    icon: mark(
      <>
        <path d="M2 6h5a3 3 0 0 1 0 6H2zM2 12h5.5a3 3 0 0 1 0 6H2z" />
        <path d="M14 14h8a4 4 0 1 0-1.2 2.9M15.5 7h5" />
      </>,
    ),
  },
  { name: "Website", handle: "mustafakurd.com", url: "https://mustafakurd.com", icon: <Globe size={18} strokeWidth={1.75} /> },
];

/** A line of the About card that opens something. */
function LinkRow({ title, onClick, out = true }: { title: string; onClick: () => void; out?: boolean }) {
  return (
    <button type="button" data-setting={title} onClick={onClick} className="about-row group w-full text-left">
      <span className="min-w-0 flex-1 text-[13.5px] text-[var(--ink)]">{title}</span>
      {out ? <ExternalLink size={15} className="about-go" aria-label="Opens in your browser" /> : <ChevronRight size={16} className="about-go" aria-hidden />}
    </button>
  );
}

const SITE = "https://fdm.mustafakurd.com";

/** Settings › About: which FDM this is, whether it's up to date, and where to go next. */
export function AppSection({ appVersion }: { appVersion: string }) {
  // Opening the page is asking whether there's something newer.
  useEffect(() => {
    void useUpdater.getState().check(true);
  }, []);
  return (
    <section className="ui-card overflow-hidden">
      <div className="flex items-center gap-4 px-6 py-5">
        <LogoMark size={46} />
        <div className="min-w-0">
          <h2 className="text-[21px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)]">FDM</h2>
          <p className="text-[13px] text-[var(--mut)]">Footage Download Manager</p>
        </div>
      </div>
      <div data-setting="Version and updates" className="border-t border-[var(--line)] px-6 py-4">
        <UpdateStatus appVersion={appVersion} />
      </div>
      <LinkRow title="What's new" out={false} onClick={() => window.dispatchEvent(new Event("fdm:show-whats-new"))} />
      <LinkRow title="Report a problem" onClick={() => void openWebLink(`${GITHUB_REPO}/issues/new`)} />
      <LinkRow title="Website" onClick={() => void openWebLink(SITE)} />
      <LinkRow title="Privacy Policy" onClick={() => void openWebLink(`${SITE}/privacy`)} />
    </section>
  );
}

/** Settings › About: who makes FDM, where to find them, and whose it is. */
export function CreatorSection() {
  return (
    <section data-setting="Creator" className="ui-card flex flex-wrap items-center gap-x-5 gap-y-3 px-6 py-5">
      <div className="min-w-0 flex-1">
        <h2 className="select-text text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--ink)]">Made by Mustafa Kurd</h2>
        <p className="mt-0.5 text-[12.5px] text-[var(--mut)]">Copyright © {new Date(UI_BUILD ? UI_BUILD * 1000 : Date.now()).getFullYear()} Mustafa Kurd. All rights reserved.</p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {LINKS.map((l) => (
          <button key={l.name} type="button" className="icon-btn h-[36px] w-[36px]" aria-label={`${l.name}: ${l.handle}`} data-tip={`${l.name} · ${l.handle}`} onClick={() => void openWebLink(l.url)}>
            {l.icon}
          </button>
        ))}
      </div>
    </section>
  );
}
