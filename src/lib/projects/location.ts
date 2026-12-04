import { safeFolderName } from "./match";

/** A place projects are downloaded to: which PC, and the folder on it. */
export interface SaveLocation {
  id: string;
  /** The PC's name as the team knows it, e.g. "PC1". */
  pc: string;
  /** Folder on this machine; projects go in <path>/<client>/<couple>. */
  path: string;
}

/** A folder as people say it: from the home folder, steps joined with " > " ("Desktop > Footage"). */
export function friendlyPath(path: string): string {
  const rest = path
    .replace(/^\/(Users|home)\/[^/]+\/?/, "")
    .replace(/^[A-Za-z]:\\Users\\[^\\]+\\?/, "");
  return rest
    .split(/[\\/]+/)
    .filter(Boolean)
    .join(" > ");
}

export function locationLabel(loc: SaveLocation): string {
  const where = friendlyPath(loc.path);
  return where ? `${loc.pc} > ${where}` : loc.pc;
}

/** The project's own folder inside a chosen location. */
export function projectDirIn(root: string, client: string, couple: string): string {
  return `${root.replace(/[\\/]+$/, "")}/${safeFolderName(client || "No client")}/${safeFolderName(couple)}`;
}

/** The line FDM adds to the Notion card when a download starts. */
export function locationNote(pc: string, projectDir: string): string {
  return `Downloading to ${pc} > ${friendlyPath(projectDir)}`;
}
