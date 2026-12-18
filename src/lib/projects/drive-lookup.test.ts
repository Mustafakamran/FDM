import { describe, it, expect } from "vitest";
import { lookupDriveFolder, type LookupDeps, type FolderHit } from "./drive-lookup";
import type { RcItem } from "../rc/browse";

const dir = (Path: string, ID = ""): RcItem => ({ Name: Path.split("/").pop()!, Path, Size: -1, IsDir: true, ModTime: "", MimeType: "", ID });
const ACCTS = [
  { id: "drive_a", label: "Photographybynorthgate" },
  { id: "drive_b", label: "Filmsbynorthgate" },
];
const LABELS: Record<string, string> = { drive_a: "Photographybynorthgate", drive_b: "Filmsbynorthgate", drivelink_drums: "Drums", dropbox_f: "Filmsbynorthgate" };

function deps(index: Record<string, RcItem[]>, live: FolderHit[] = []): LookupDeps & { asked: string[][] } {
  const asked: string[][] = [];
  return {
    asked,
    ensureLoaded: async () => {},
    findFolder: async (acct, id) => (index[acct] ?? []).find((e) => e.IsDir && (e.ID ?? "").split("\t").includes(id)) ?? null,
    searchAll: async (terms) => {
      asked.push(terms);
      return live.filter((h) => terms.every((t) => h.Name.toLowerCase().includes(t)));
    },
    labelOf: (id) => LABELS[id] ?? id,
  };
}
const live = (AccountId: string, Name: string, extra: Partial<FolderHit> = {}): FolderHit => ({ ...dir(Name, `id_${Name}`), AccountId, Provider: "drive", ...extra });

describe("lookupDriveFolder", () => {
  it("an exact Drive id in any account's index is a sure hit", async () => {
    const r = await lookupDriveFolder("F1", "Jude and Rowan Wedding", ACCTS, deps({ drive_b: [dir("Shared/Jude & Rowan", "F1")] }));
    expect(r.exact).toEqual({ accountId: "drive_b", accountLabel: "Filmsbynorthgate", path: "Shared/Jude & Rowan", name: "Jude & Rowan" });
    expect(r.byName).toEqual([]);
  });

  it("searches every connected account live for folders with both names, and keeps the same couple", async () => {
    const d = deps({}, [
      live("drive_a", "Jude + Silas"),
      live("drivelink_drums", "2025.10.25 Jude & Silas"),
      live("dropbox_f", "Jude and Silas RAW", { Provider: "dropbox", Path: "/Clients/Jude and Silas RAW" }),
      live("drive_b", "Jude & Seline"),
    ]);
    const r = await lookupDriveFolder("F1", "Jude & Silas HLF", ACCTS, d);
    expect(d.asked).toEqual([["jude", "silas"]]);
    expect(r.byName).toEqual([
      { accountId: "drive_a", accountLabel: "Photographybynorthgate", path: "Jude + Silas", name: "Jude + Silas", id: "id_Jude + Silas", provider: "drive" },
      { accountId: "drivelink_drums", accountLabel: "Drums", path: "2025.10.25 Jude & Silas", name: "2025.10.25 Jude & Silas", id: "id_2025.10.25 Jude & Silas", provider: "drive" },
      { accountId: "dropbox_f", accountLabel: "Filmsbynorthgate", path: "/Clients/Jude and Silas RAW", name: "Jude and Silas RAW", id: "id_Jude and Silas RAW", provider: "dropbox" },
    ]);
  });

  it("finds nothing for a project name with no couple in it", async () => {
    const r = await lookupDriveFolder("F1", "", ACCTS, deps({ drive_a: [dir("Anything", "X")] }));
    expect(r).toEqual({ exact: null, byName: [] });
  });
});
