import { describe, it, expect } from "vitest";
import { lookupDriveFolder, type LookupDeps } from "./drive-lookup";
import type { RcItem } from "../rc/browse";

const dir = (Path: string, ID = ""): RcItem => ({ Name: Path.split("/").pop()!, Path, Size: -1, IsDir: true, ModTime: "", MimeType: "", ID });
const file = (Path: string): RcItem => ({ ...dir(Path), IsDir: false, Size: 5 });
const ACCTS = [
  { id: "drive_a", label: "Photographybyrafay" },
  { id: "drive_b", label: "Filmsbyrafay" },
];

function deps(byAccount: Record<string, RcItem[]>): LookupDeps {
  return {
    ensureLoaded: async () => {},
    findFolder: async (acct, id) => (byAccount[acct] ?? []).find((e) => e.IsDir && (e.ID ?? "").split("\t").includes(id)) ?? null,
    search: async (acct, q) => (byAccount[acct] ?? []).filter((e) => e.Name.toLowerCase().includes(q.toLowerCase())),
  };
}

describe("lookupDriveFolder", () => {
  it("an exact Drive id in any account's index is a sure hit", async () => {
    const r = await lookupDriveFolder("F1", "Alex and Steve Wedding", ACCTS, deps({ drive_b: [dir("Shared/Alex & Steve", "F1")] }));
    expect(r.exact).toEqual({ accountId: "drive_b", accountLabel: "Filmsbyrafay", path: "Shared/Alex & Steve", name: "Alex & Steve" });
    expect(r.byName).toEqual([]);
  });

  it("same couple under another id is only a suggestion, folders only, any account", async () => {
    const r = await lookupDriveFolder("F1", "Alex and Steve Wedding", ACCTS, deps({
      drive_a: [dir("Clients/Alex + Steve RAW", "X"), file("Clients/Alex and Steve.mov"), dir("Alex & Maria", "Y")],
    }));
    expect(r.exact).toBeNull();
    expect(r.byName.map((h) => h.path)).toEqual(["Clients/Alex + Steve RAW"]);
  });

  it("finds nothing for a project name with no couple in it", async () => {
    const r = await lookupDriveFolder("F1", "", ACCTS, deps({ drive_a: [dir("Anything", "X")] }));
    expect(r).toEqual({ exact: null, byName: [] });
  });
});
