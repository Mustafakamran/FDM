/** Whether the stylesheet counts yet: every theme sets the accent. */
export const stylesIn = () => getComputedStyle(document.documentElement).getPropertyValue("--acc").trim() !== "";

/**
 * Resolves once the stylesheet counts. The script can run before it does, and what reads its colours then
 * (the charts) gets none. After `giveUpMs` the app goes on without it.
 */
export function stylesReady(giveUpMs = 3000): Promise<void> {
  return new Promise((done) => {
    const until = Date.now() + giveUpMs;
    const look = () => {
      if (stylesIn() || Date.now() >= until) done();
      else setTimeout(look, 16); // not a frame: a hidden window has none
    };
    look();
  });
}

/** The mono typeface for sizes and codes. Fetched beside the app and never waited for: without it the system's shows. */
export function loadMonoFont() {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&display=swap";
  document.head.append(link);
}
