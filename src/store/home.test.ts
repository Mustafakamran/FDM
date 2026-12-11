import { describe, it, expect, beforeEach, vi } from "vitest";
import { useHome, DEFAULT_LAYOUT, WIDGET_SIZES } from "./home";

beforeEach(() => {
  localStorage.clear();
  useHome.getState().reset();
  useHome.getState().setUserName("");
});

describe("Home customisation", () => {
  it("starts with today's Home", () => {
    expect(useHome.getState().items.map((i) => i.i)).toEqual(DEFAULT_LAYOUT.map((i) => i.i));
  });

  it("adds a widget once, at its usual size, in the first gap it fits", () => {
    useHome.getState().add("snake");
    useHome.getState().add("snake");
    const it = useHome.getState().items.filter((i) => i.i === "snake");
    expect(it).toHaveLength(1);
    expect(it[0]).toMatchObject({ w: WIDGET_SIZES.snake.w, h: WIDGET_SIZES.snake.h });
    // Today's Home fills every row to y=21, so it goes right below.
    expect(it[0].y).toBe(21);
  });

  it("fills a gap beside an existing widget before going lower", () => {
    useHome.getState().setLayout([{ i: "week", x: 0, y: 0, w: 8, h: 8 }]);
    useHome.getState().add("clock"); // 4 wide - fits beside it at x=8
    expect(useHome.getState().items.find((i) => i.i === "clock")).toMatchObject({ x: 8, y: 0 });
    useHome.getState().add("dice"); // 3 wide, 5 tall - below the clock, still beside the chart
    expect(useHome.getState().items.find((i) => i.i === "dice")).toMatchObject({ x: 8, y: 5 });
  });

  it("removes, saves the layout, and resets", () => {
    useHome.getState().remove("connection");
    expect(useHome.getState().items.some((i) => i.i === "connection")).toBe(false);
    const moved = useHome.getState().items.map((i) => (i.i === "week" ? { ...i, x: 4, w: 8 } : i));
    useHome.getState().setLayout(moved);
    expect(JSON.parse(localStorage.getItem("home_v1") || "{}").items.find((i: { i: string }) => i.i === "week").x).toBe(4);
    useHome.getState().reset();
    expect(useHome.getState().items.map((i) => i.i)).toEqual(DEFAULT_LAYOUT.map((i) => i.i));
  });

  it("remembers your name, trimmed", () => {
    useHome.getState().setUserName("  Mustafa ");
    expect(useHome.getState().userName).toBe("Mustafa");
  });

  it("ignores unknown widget ids from an older/newer saved layout", () => {
    useHome.getState().setLayout([...DEFAULT_LAYOUT, { i: "nope", x: 0, y: 99, w: 2, h: 2 }]);
    expect(useHome.getState().items.some((i) => i.i === "nope")).toBe(false);
  });
});

describe("applying a choice of widgets", () => {
  it("keeps what stays where it was, drops what's unticked, places new ones", () => {
    useHome.getState().setLayout(DEFAULT_LAYOUT.map((i) => (i.i === "week" ? { ...i, x: 4 } : i)));
    useHome.getState().applyWidgets(["week", "accounts", "dice"], false);
    const items = useHome.getState().items;
    expect(items.map((i) => i.i).sort()).toEqual(["accounts", "dice", "week"]);
    expect(items.find((i) => i.i === "week")!.x).toBe(4); // untouched
  });
  it("can start over from the default layout", () => {
    useHome.getState().setLayout(DEFAULT_LAYOUT.map((i) => (i.i === "week" ? { ...i, x: 4 } : i)));
    useHome.getState().applyWidgets(DEFAULT_LAYOUT.map((i) => i.i as never), true);
    expect(useHome.getState().items).toEqual(DEFAULT_LAYOUT);
  });
});

describe("remove closes the gap", () => {
  it("moves the cards below a removed one up into its space", () => {
    useHome.setState({
      items: [
        { i: "week", x: 0, y: 0, w: 6, h: 4 },
        { i: "accounts", x: 6, y: 0, w: 6, h: 6 },
        { i: "dice", x: 0, y: 4, w: 6, h: 3 },
      ],
    });
    useHome.getState().remove("week");
    const items = useHome.getState().items;
    expect(items.map((i) => i.i)).toEqual(["accounts", "dice"]);
    expect(items.find((i) => i.i === "dice")).toMatchObject({ x: 0, y: 0 });
  });
});

describe("remove fills the row", () => {
  it("spreads the cards left in the same row across the freed width", () => {
    useHome.setState({
      items: [
        { i: "tile-active", x: 0, y: 0, w: 3, h: 2 },
        { i: "tile-storage", x: 3, y: 0, w: 3, h: 2 },
        { i: "tile-recent", x: 6, y: 0, w: 3, h: 2 },
        { i: "tile-today", x: 9, y: 0, w: 3, h: 2 },
        { i: "week", x: 0, y: 2, w: 12, h: 4 },
      ],
    });
    useHome.getState().remove("tile-storage");
    const by = Object.fromEntries(useHome.getState().items.map((i) => [i.i, i]));
    expect(by["tile-active"]).toMatchObject({ x: 0, w: 4 });
    expect(by["tile-recent"]).toMatchObject({ x: 4, w: 4 });
    expect(by["tile-today"]).toMatchObject({ x: 8, w: 4 });
    expect(by.week).toMatchObject({ y: 2, w: 12 });
  });
});

describe("saved Home layouts", () => {
  it("bring a widget saved below its minimum size up to it", async () => {
    localStorage.setItem("home_v1", JSON.stringify({ items: [{ i: "connection", x: 0, y: 0, w: 4, h: 5 }] }));
    vi.resetModules();
    const fresh = await import("./home");
    expect(fresh.useHome.getState().items[0]).toMatchObject({ i: "connection", h: fresh.WIDGET_SIZES.connection.minH });
    expect(fresh.WIDGET_SIZES.connection.minH).toBe(6);
  });
});
