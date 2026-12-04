import { describe, it, expect } from "vitest";
import { lookupDriveFolder, type LookupDeps, type FolderHit } from "./drive-lookup";
import type { RcItem } from "../rc/browse";

const dir = (Path: string, ID = ""): RcItem => ({ Name: Path.split("/").pop()!, Path, Size: -1, IsDir: true, ModTime: "", MimeType: "", ID });
const ACCTS = [
  { id: "drive_a", label: "Photographybyrafay" },
  { id: "drive_b", label: "Filmsbyrafay" },
];
const LABELS: Record<string, string> = { drive_a: "Photographybyrafay", drive_b: "Filmsbyrafay", drivelink_drums: "Drums", dropbox_f: "Filmsbyrafay" };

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
    const r = await lookupDriveFolder("F1", "Alex and Steve Wedding", ACCTS, deps({ drive_b: [dir("Shared/Alex & Steve", "F1")] }));
    expect(r.exact).toEqual({ accountId: "drive_b", accountLabel: "Filmsbyrafay", path: "Shared/Alex & Steve", name: "Alex & Steve" });
    expect(r.byName).toEqual([]);
  });

  it("searches every connected account live for folders with both names, and keeps the same couple", async () => {
    const d = deps({}, [
      live("drive_a", "Alex + Daniel"),
      live("drivelink_drums", "2025.10.25 Alex & Daniel"),
      live("dropbox_f", "Alex and Daniel RAW", { Provider: "dropbox", Path: "/Clients/Alex and Daniel RAW" }),
      live("drive_b", "Alex & Danielle"),
    ]);
    const r = await lookupDriveFolder("F1", "Alex & Daniel HLF", ACCTS, d);
    expect(d.asked).toEqual([["alex", "daniel"]]);
    expect(r.byName).toEqual([
      { accountId: "drive_a", accountLabel: "Photographybyrafay", path: "Alex + Daniel", name: "Alex + Daniel", id: "id_Alex + Daniel", provider: "drive" },
      { accountId: "drivelink_drums", accountLabel: "Drums", path: "2025.10.25 Alex & Daniel", name: "2025.10.25 Alex & Daniel", id: "id_2025.10.25 Alex & Daniel", provider: "drive" },
      { accountId: "dropbox_f", accountLabel: "Filmsbyrafay", path: "/Clients/Alex and Daniel RAW", name: "Alex and Daniel RAW", id: "id_Alex and Daniel RAW", provider: "dropbox" },
    ]);
  });

  it("finds nothing for a project name with no couple in it", async () => {
    const r = await lookupDriveFolder("F1", "", ACCTS, deps({ drive_a: [dir("Anything", "X")] }));
    expect(r).toEqual({ exact: null, byName: [] });
  });
});
