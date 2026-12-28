import { describe, it, expect } from "vitest";
import { bucketOf, applyDelta, needsFull, staleComments, isTemplateCard, emptyCache, finishedMatching, finishedRecent, type ProjectsCache } from "./cache";
import type { NotionProject } from "../tauri/projects";

const p = (id: string, progress: string, over: Partial<NotionProject> = {}): NotionProject => ({
  id, name: `Couple ${id}`, client: "C", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
  assigneeIds: [], progress, hardDrives: [], sizeGb: null, date: null, url: "u", ...over,
});
const H = 3600_000;

describe("bucketOf", () => {
  it("routes statuses case-insensitively", () => {
    expect(bucketOf(" Success ")).toBe("success");
    expect(bucketOf("delivered")).toBe("drop");
    expect(bucketOf("Archived")).toBe("drop");
    expect(bucketOf("lost")).toBe("drop");
    expect(bucketOf("Transfered")).toBe("drop");
    expect(bucketOf("Unsatifactory")).toBe("shown");
    expect(bucketOf("copying ")).toBe("shown");
    expect(bucketOf("")).toBe("shown");
  });
});

describe("applyDelta", () => {
  it("moves a card that became Success out of the shown list", () => {
    const cache: ProjectsCache = { ...emptyCache("db"), projects: [p("a", "Not Downloaded"), p("b", "In Progress")] };
    const { cache: next, changedCount } = applyDelta(cache, [p("a", "success")]);
    expect(next.projects.map((x) => x.id)).toEqual(["b"]);
    expect(next.success.map((x) => x.id)).toEqual(["a"]);
    expect(changedCount).toBe(1);
  });
  it("moves delivered cards to the hidden list and upserts shown ones in place", () => {
    const cache: ProjectsCache = { ...emptyCache("db"), projects: [p("a", "In Progress")], success: [p("s", "success")], hidden: [p("h", "Lost")] };
    const { cache: next } = applyDelta(cache, [p("s", "delivered"), p("a", "In Revision"), p("n", "Not Downloaded"), p("h", "In Progress")]);
    expect(next.success).toEqual([]);
    expect(next.hidden.map((x) => x.id)).toEqual(["s"]);
    expect(next.projects.map((x) => [x.id, x.progress])).toEqual([["a", "In Revision"], ["n", "Not Downloaded"], ["h", "In Progress"]]);
  });
  it("a card Notion returns again unchanged (the 2-minute overlap) isn't counted or re-checked", () => {
    const same = p("a", "In Progress", { lastEdited: "2026-12-04T10:00:00.000Z" });
    const cache: ProjectsCache = { ...emptyCache("db"), projects: [same], comments: { a: { links: [], fetchedAt: 5, pageEdited: "x" } } };
    const { cache: next, changedCount } = applyDelta(cache, [{ ...same }]);
    expect(changedCount).toBe(0);
    expect(next.comments.a.fetchedAt).toBe(5);
    expect(applyDelta(cache, [{ ...same, progress: "In Revision" }]).changedCount).toBe(1);
    expect(applyDelta(cache, [p("new", "Not Downloaded")]).changedCount).toBe(1);
  });
  it("marks changed cards' comments stale", () => {
    const cache: ProjectsCache = { ...emptyCache("db"), projects: [p("a", "In Progress")], comments: { a: { links: [], fetchedAt: 5, pageEdited: "x" } } };
    expect(applyDelta(cache, [p("a", "In Progress", { lastEdited: "2026-12-04T11:00:00.000Z" })]).cache.comments.a.fetchedAt).toBe(0);
  });
});

describe("needsFull", () => {
  it("is true without a cache, for another db, or after 24 h", () => {
    const now = 100 * H;
    expect(needsFull(null, "db", now)).toBe(true);
    const c = { ...emptyCache("db"), fullAt: new Date(now - H).toISOString() };
    expect(needsFull(c, "db", now)).toBe(false);
    expect(needsFull(c, "other", now)).toBe(true);
    expect(needsFull({ ...c, fullAt: new Date(now - 25 * H).toISOString() }, "db", now)).toBe(true);
    // A cache saved before the hidden list was cached gets one full listing.
    expect(needsFull({ ...c, hidden: undefined } as unknown as ProjectsCache, "db", now)).toBe(true);
  });
});

describe("staleComments", () => {
  it("lists shown ids whose comments are missing or older than 30 minutes", () => {
    const now = 10 * H;
    const cache: ProjectsCache = {
      ...emptyCache("db"),
      projects: [p("a", "x"), p("b", "x"), p("c", "x")],
      comments: { a: { links: [], fetchedAt: now - 60_000, pageEdited: "" }, b: { links: [], fetchedAt: now - 31 * 60_000, pageEdited: "" } },
    };
    expect(staleComments(cache, now)).toEqual(["b", "c"]);
  });
});

describe("isTemplateCard", () => {
  it("hides blank Couple Name templates", () => {
    expect(isTemplateCard(p("t", "Not Downloaded", { name: "Couple Name" }))).toBe(true);
    expect(isTemplateCard(p("t", "Not Downloaded", { name: "Couple Name", rawLinks: ["https://x"] }))).toBe(false);
    expect(isTemplateCard(p("t", "Not Downloaded", { name: "Wynne & Bram" }))).toBe(false);
  });
});

describe("finishedRecent", () => {
  const card = (id: string, progress: string, daysAgo: number): NotionProject => ({
    id, name: id, client: "C", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [], assigneeIds: [],
    progress, hardDrives: [], sizeGb: null, date: null, url: "", lastEdited: new Date(NOW - daysAgo * 86_400_000).toISOString(),
  });
  const NOW = Date.UTC(2026, 11, 18);
  it("keeps delivered and success cards edited in the last 30 days, newest first", () => {
    const cache = { ...emptyCache("db"), success: [card("s-old", "success", 40), card("s", "success", 3)], hidden: [card("d", "delivered", 10), card("l", "Lost", 1)] };
    expect(finishedRecent(cache, NOW).map((p) => p.id)).toEqual(["s", "d"]);
    expect(finishedRecent(cache, NOW, 90).map((p) => p.id)).toEqual(["s", "d", "s-old"]);
  });
  it("a search finds finished cards of any age, by name or client; an open one stays", () => {
    const all = [card("vada old", "success", 90), { ...card("x", "Delivered", 60), client: "Vada Films" }, card("vada lost", "Lost", 1), card("open", "success", 200)];
    expect(finishedMatching(all, "vada").map((p) => p.id)).toEqual(["x", "vada old"]);
    expect(finishedMatching(all, "", "open").map((p) => p.id)).toEqual(["open"]);
    expect(finishedMatching(all, "")).toEqual([]);
  });
});
