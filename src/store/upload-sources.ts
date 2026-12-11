import { loadJson, saveJson } from "../lib/persisted";

/**
 * The file on this computer each upload came from, so a finished upload can be opened, shown in
 * Finder / Explorer or uploaded again - like a download's local copy. Keyed by account, cloud
 * folder and name (what upload history keeps), remembered across restarts.
 */
const KEY = "upload_sources_v1";
const MAX = 2000;

const key = (accountId: string, dest: string, name: string) => `${accountId}|${dest}|${name}`;

export function rememberUploadSources(accountId: string, dest: string, jobs: { name: string }[], paths: string[]): void {
  const map = loadJson<Record<string, string>>(KEY, {});
  for (const j of jobs) {
    const p = paths.find((x) => (x.split(/[\\/]/).filter(Boolean).pop() ?? x) === j.name);
    if (p) map[key(accountId, dest, j.name)] = p;
  }
  const entries = Object.entries(map);
  saveJson(KEY, Object.fromEntries(entries.slice(Math.max(0, entries.length - MAX))));
}

export function uploadSource(accountId: string, dest: string, name: string): string | undefined {
  return loadJson<Record<string, string>>(KEY, {})[key(accountId, dest, name)];
}
