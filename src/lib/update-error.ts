export interface UpdateProblem {
  /** Nothing is wrong: the new version isn't published for this computer's system yet. */
  notReady: boolean;
  /** What to show. */
  text: string;
  /** The original message, for a tooltip and the console. */
  detail: string;
}

const KNOWN: [RegExp, string][] = [
  [/signature|minisign|untrusted|public key/i, "The download didn't pass its safety check, so it wasn't installed. Try again."],
  [/no space|os error 28|os error 112|disk full/i, "There isn't enough free space for the update. Free some up, then try again."],
  [/permission denied|access is denied|os error (5|13)\b|read-only/i, "FDM isn't allowed to replace itself where it's installed. On a Mac, move it to Applications and try again."],
  [/valid release json|status: 5\d\d|status: 404|bad gateway/i, "The update server didn't answer properly. Try again in a few minutes."],
  [/sending request|dns|connect|network|timed? ?out|offline|unreachable|decoding response|connection/i, "Couldn't reach the update server. Check your internet connection, then try again."],
];

/** The updater's own messages are for developers; this is what they mean. */
export function explainUpdateError(e: unknown): UpdateProblem {
  const detail = e instanceof Error ? e.message : String(e);
  // The release is out for one system while another is still being built.
  if (/platforms?\b.*(not found|were found|was found)|fallback platforms/i.test(detail))
    return { notReady: true, text: "A new version is being prepared for this computer. FDM will get it by itself when it's ready.", detail };
  return { notReady: false, text: KNOWN.find(([re]) => re.test(detail))?.[1] ?? "Something went wrong with the update. Try again in a few minutes.", detail };
}
