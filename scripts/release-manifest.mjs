/**
 * Writes latest.json for a release from the files that were actually published, and fails unless
 * every system is there. The build jobs each write their own latest.json and can overwrite one
 * another; this runs after both and is the one that counts.
 *
 *   node scripts/release-manifest.mjs <repo> <tag> <dir with the .sig files> <notes file> > latest.json
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [repo, tag, dir, notesFile] = process.argv.slice(2);
const version = tag.replace(/^v/, "");
const files = {
  "darwin-aarch64": "FDM_aarch64.app.tar.gz",
  "darwin-aarch64-app": "FDM_aarch64.app.tar.gz",
  // FDM's own installer, also for people who have the .msi: it moves them over.
  "windows-x86_64": `FDM_${version}_x64-setup.exe`,
  "windows-x86_64-msi": `FDM_${version}_x64-setup.exe`,
  "windows-x86_64-nsis": `FDM_${version}_x64-setup.exe`,
};
const missing = [...new Set(Object.values(files))].filter((f) => !existsSync(join(dir, `${f}.sig`)));
if (missing.length) {
  console.error(`Not publishing ${tag}: missing ${missing.join(", ")}`);
  process.exit(1);
}
const platforms = Object.fromEntries(
  Object.entries(files).map(([key, f]) => [key, { signature: readFileSync(join(dir, `${f}.sig`), "utf8").trim(), url: `https://github.com/${repo}/releases/download/${tag}/${f}` }]),
);
console.log(JSON.stringify({ version, notes: readFileSync(notesFile, "utf8").trim(), pub_date: new Date().toISOString(), platforms }, null, 2));
