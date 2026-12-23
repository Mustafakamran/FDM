import { ACTIONS } from "./shortcuts";

export type SettingsTab = "general" | "transfers" | "files" | "keyboard" | "storage" | "extension" | "apis" | "notion" | "advanced" | "about";
/** One thing to find in Settings. `title` is how it's named on its page (that's also how it's scrolled to). */
export interface SettingEntry { tab: SettingsTab; title: string; words: string }

const on = (tab: SettingsTab, list: [title: string, words: string][]): SettingEntry[] => list.map(([title, words]) => ({ tab, title, words }));

export const SETTINGS: SettingEntry[] = [
  ...on("general", [
    ["Theme", "light dark mode appearance look night"],
    ["Accent colour", "color mono blue purple rose orange teal appearance"],
    ["Surfaces", "glass frosted clear tinted material blur body tint colour saturation edge light thickness transparent style appearance solid"],
    ["High contrast", "black dark accessibility appearance"],
    ["Smooth scrolling", "scroll wheel smoothness glide inertia momentum mouse trackpad motion"],
    ["Show scrollbars", "scroll bar hide appearance"],
    ["Sidebar order", "rearrange menu reset"],
    ["Launch at login", "startup start boot open automatically background"],
    ["Quit FDM", "close exit tray menu bar"],
  ]),
  ...on("transfers", [
    ["Default download folder", "save location path destination"],
    ["Ask where to save", "choose folder location browser"],
    ["Simultaneous downloads", "speed parallel how many at once concurrent"],
    ["Connections per file", "speed streams threads faster"],
    ["Bandwidth limit", "speed cap throttle slow internet"],
    ["Desktop notification", "alert system finished"],
    ["Pop-up in FDM", "notification toast alert finished failed"],
    ["Completion chime", "sound audio ring noise finished"],
    ["Transfers drawer", "floating panel button progress"],
  ]),
  ...on("files", [
    ["Open with a single click", "double click select browser"],
    ["Instant search", "index folders automatically sizes file counts background scan cache fast"],
    ["Read shared links too", "index folder sizes counts opened link"],
  ]),
  ...on("storage", [
    ["Your drives", "caching indexing progress reading search list again"],
    ["Clear all", "cache free up space disk clean delete"],
    ["Video previews", "cache clear space"],
    ["Account file lists", "cache clear index search"],
    ["Recent folders", "cache clear"],
    ["Notion projects", "cache clear cards"],
  ]),
  ...on("apis", [
    ["Google Drive", "oauth client id secret credentials api key"],
    ["Dropbox", "oauth app key secret credentials api"],
  ]),
  ...on("notion", [
    ["Notion connection", "token database integration api url test"],
    ["Update Notion status", "write back downloaded copied progress"],
    ["Project staging folder", "projects location path download"],
    ["Auto-copy to drives", "hard drive copy automatically projects"],
  ]),
  ...on("extension", [
    ["Pairing token", "chrome edge browser connect copy"],
    ["Set up the Chrome extension", "install browser edge"],
  ]),
  ...on("about", [
    ["Version and updates", "version check for updates upgrade release up to date"],
    ["What's new", "changes changelog release notes history updates"],
    ["Report a problem", "bug issue feedback help support"],
    ["Website", "help homepage"],
    ["Privacy Policy", "data legal"],
    ["Creator", "mustafa kurd developer contact github linkedin instagram youtube behance copyright"],
  ]),
  ...on("advanced", [
    ["Developer tools", "inspect console debug troubleshooting"],
    ["Error log", "bug report logs troubleshooting"],
    ["Preview update flow", "test update"],
    ["Reload window", "refresh restart interface troubleshooting"],
  ]),
  ...ACTIONS.map((a) => ({ tab: "keyboard" as const, title: a.label, words: "shortcut key keyboard" })),
];

/**
 * Settings that match every word typed, best first: in the name at the start of a word, then anywhere
 * in the name, then in what people call it. Shortcuts come after the settings themselves. Pure.
 */
export function searchSettings(query: string, max = 12): SettingEntry[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const score = (e: SettingEntry) => {
    const title = e.title.toLowerCase();
    const starts = (text: string, w: string) => text.startsWith(w) || text.includes(` ${w}`);
    let s = e.tab === "keyboard" ? 2 : 0;
    for (const w of words) {
      if (starts(title, w)) s += 0;
      else if (title.includes(w)) s += 3;
      else if (starts(e.words, w)) s += 5;
      else return Infinity;
    }
    return s;
  };
  return SETTINGS.map((e, i) => ({ e, i, s: score(e) }))
    .filter((x) => x.s < Infinity)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .slice(0, max)
    .map((x) => x.e);
}
