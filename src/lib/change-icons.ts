import {
  AlertCircle, AppWindow, ArrowDownUp, AtSign, AudioLines, BellRing, Bookmark, CalendarDays, CircleCheckBig, Clapperboard, Clock, Columns3, CornerDownLeft, Database, Dices, FileText,
  FolderOpen, Gauge, Globe, HardDrive, History, Image, Info, KanbanSquare, Keyboard, LayoutGrid, Link2, ListFilter, Loader, Lock, MessageSquare, Monitor, MousePointerClick, Moon, Move, NotebookText,
  Palette, PanelRight, Pencil, PieChart, PlayCircle, Puzzle, RefreshCw, Scale, Search, Send, Settings, Table2, Tag, Trash2, Type, Upload, User, Wrench, Download,
  type LucideIcon,
} from "lucide-react";

/** What a change is about, from its wording. The most telling words first: "folder size" before "folder". */
const ICONS: [RegExp, LucideIcon][] = [
  [/audio meter|\bmeter\b|sound|volume|chime/i, AudioLines],
  [/confirm size|folder'?s? size|how many files/i, Scale],
  [/drag a column|resize|move and|rearrange/i, Move],
  [/board\b|kanban/i, KanbanSquare],
  [/\bcolumns?\b/i, Columns3],
  [/\btable\b/i, Table2],
  [/filter/i, ListFilter],
  [/\btags?\b.*people|people.*\btag|@|mention/i, AtSign],
  [/comments?\b/i, MessageSquare],
  [/pictures?|images?|photos?/i, Image],
  [/approve|signed off/i, CircleCheckBig],
  [/send|sent\b|posts?\b/i, Send],
  [/render|footage|project files|film/i, Clapperboard],
  [/every two minutes|full (re)?sync|sync\b|in step/i, RefreshCw],
  [/notion card|card view|side panel|details/i, PanelRight],
  [/faster|speed|\bfast\b|lag|slow/i, Gauge],
  [/loading|indicator|progress/i, Loader],
  [/cache|data file|space\b|clear it/i, Database],
  [/shortcut|\bkeys?\b|keyboard/i, Keyboard],
  [/\benter\b|new line/i, CornerDownLeft],
  [/extension/i, Puzzle],
  [/browser|web links?|website/i, Globe],
  [/open folder|folders?\b/i, FolderOpen],
  [/\blinks?\b/i, Link2],
  [/remembers?/i, Bookmark],
  [/stage|status/i, Tag],
  [/history|timeline|earlier/i, History],
  [/started? date|\bdates?\b|calendar/i, CalendarDays],
  [/clock|minutes|later/i, Clock],
  [/home|widget/i, LayoutGrid],
  [/game|dice|snake|tic-tac/i, Dices],
  [/search/i, Search],
  [/storage ring|\bring\b|chart/i, PieChart],
  [/review|viewer|video|player/i, PlayCircle],
  [/selection|select|click/i, MousePointerClick],
  [/\bicons?\b|colou?rs?|accent|design|rounded/i, Palette],
  [/dark|light mode|theme/i, Moon],
  [/settings?/i, Settings],
  [/notifications?|pop-?up/i, BellRing],
  [/uploads?/i, Upload],
  [/no longer offer downloads|downloads?\b/i, Download],
  [/transfers?/i, ArrowDownUp],
  [/hard drives?|\bdrives?\b/i, HardDrive],
  [/delete|remove/i, Trash2],
  [/sign(ing)? in|password|private|keychain/i, Lock],
  [/error|failed|went wrong|problem|message/i, AlertCircle],
  [/fix(ed|es)?\b/i, Wrench],
  [/rename|edit\b|editor/i, Pencil],
  [/\bname\b|your name/i, User],
  [/\bpdf\b|documents?|notes?\b/i, FileText],
  [/notion|projects?/i, NotebookText],
  [/updates?|version/i, RefreshCw],
  [/label|words?\b|text/i, Type],
  [/mac\b|windows\b|screen|window/i, Monitor],
  [/about/i, Info],
];

/**
 * An icon for each change in a list, by what it's about. When several changes share a subject, each
 * takes the next most telling word of its own, so a list about Projects isn't one icon over and over.
 */
export function iconsFor(items: string[]): LucideIcon[] {
  const used = new Set<LucideIcon>();
  return items.map((text) => {
    const fits = ICONS.filter(([re]) => re.test(text)).map(([, icon]) => icon);
    const icon = fits.find((i) => !used.has(i)) ?? fits[0] ?? AppWindow;
    used.add(icon);
    return icon;
  });
}
