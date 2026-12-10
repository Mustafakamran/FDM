/**
 * Playful "what FDM is doing" lines for loading states (BusyLine), picked by the kind of work so
 * they fit where they show up - a new folder is "building a nest", a search is "sniffing around".
 */
export const BUSY_PHRASES = {
  "new-folder": ["Building a nest…", "Hammering in shelves…", "Carving out a spot…", "Folding a fresh folder…", "Making room…"],
  "load-folder": ["Opening the drawer…", "Rummaging through…", "Peeking inside…", "Dusting off the shelves…", "Counting what's in here…"],
  delete: ["Sweeping up…", "Taking out the trash…", "Tidying the shelves…", "Clearing the desk…"],
  move: ["Packing boxes…", "Carrying it over…", "Rearranging shelves…", "Moving house…"],
  search: ["Sniffing around…", "Looking under the couch…", "Following the trail…", "Flipping through pages…", "Checking every drawer…"],
  size: ["Weighing it up…", "Tallying the bytes…", "Measuring…", "Stepping on the scale…"],
  share: ["Making a link…", "Writing the invitation…", "Cutting a key…"],
  preview: ["Developing the film…", "Warming up the projector…", "Unrolling it…", "Opening the box…"],
  index: ["Taking inventory…", "Mapping the drive…", "Counting every file…", "Drawing the map…"],
  working: ["Working…", "Chopping…", "Tinkering…", "Brewing…", "Whirring…"],
} as const;

export type BusyKind = keyof typeof BUSY_PHRASES;

export function phrasesFor(kind: BusyKind): readonly string[] {
  return BUSY_PHRASES[kind] ?? BUSY_PHRASES.working;
}

/** A different index than `current` (when there's more than one line). */
export function nextPhraseIndex(current: number, count: number, rand: () => number): number {
  if (count <= 1) return 0;
  const step = 1 + Math.floor(rand() * (count - 1));
  return (current + step) % count;
}
