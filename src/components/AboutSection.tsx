import type { ReactNode } from "react";
import { ArrowUpRight, Globe } from "lucide-react";
import { openWebLink } from "../lib/tauri/commands";
import { formatUiBuild, UI_BUILD } from "../lib/ui-build";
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

/** Settings › About & updates: which FDM this is (app and interface), and whether it's up to date. */
export function AppSection({ appVersion }: { appVersion: string }) {
  const built = formatUiBuild(UI_BUILD);
  return (
    <section className="ui-card px-5 pb-3 pt-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pb-4">
        <LogoMark size={48} />
        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink)]">FDM</h2>
          <p className="text-[12.5px] text-[var(--mut)]">Footage Download Manager</p>
        </div>
        <dl className="tnum grid select-text grid-cols-[auto_auto] gap-x-4 gap-y-1 text-[12.5px]">
          <dt className="text-[var(--mut)]">App</dt>
          <dd className="text-[var(--ink)]">{appVersion || "-"}</dd>
          {built && (
            <>
              <dt className="text-[var(--mut)]">Interface</dt>
              <dd className="text-[var(--ink)]">{built}</dd>
            </>
          )}
        </dl>
      </div>
      <div className="border-t border-[var(--line)] pt-2">
        <UpdateStatus appVersion={appVersion} />
      </div>
    </section>
  );
}

/** Settings › About & updates: who makes FDM, and where to find them. */
export function CreatorSection() {
  return (
      <section className="ui-card px-5 pb-2 pt-5">
        <h2 className="select-text text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink)]">Mustafa Kurd</h2>
        <p className="text-[12.5px] text-[var(--mut)]">Creator and developer of FDM</p>
        <div className="-mx-2.5 mt-3 grid grid-cols-1 gap-0.5 sm:grid-cols-2">
          {LINKS.map((l) => (
            <button
              key={l.name}
              onClick={() => void openWebLink(l.url)}
              className="group flex items-center gap-3 rounded-[var(--r-ctl)] px-2.5 py-2 text-left text-[var(--ink-soft)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]"
            >
              {l.icon}
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-medium text-[var(--ink)]">{l.name}</span>
                <span className="block truncate text-[12px] text-[var(--mut)]">{l.handle}</span>
              </span>
              <ArrowUpRight size={14} className="shrink-0 text-[var(--faint)] transition-colors group-hover:text-[var(--ink)]" />
            </button>
          ))}
        </div>
      </section>
  );
}
