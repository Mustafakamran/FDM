import { describe, expect, it } from "vitest";
import { dayOption, dayTip, partAt, ringOption, unitFor, type ChartDay } from "./day-chart";
import { chartLook, mix } from "./chart-look";

const GB = 1024 ** 3;
const look = chartLook("#2563eb", false);
const day = (label: string, bytes: number, files: number, today = false): ChartDay => ({ label, full: `${label} 10 <Dec>`, bytes, files, today });
const week = [day("Mon", 0, 0), day("Tue", 6 * GB, 2), day("Today", 0.5 * GB, 1, true)];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const opt = (...a: Parameters<typeof dayOption>) => dayOption(...a) as any;

describe("downloads per day", () => {
  it("measures in the unit the tallest day reads best in", () => {
    expect(unitFor(6 * GB)).toEqual({ by: GB, name: "GB" });
    expect(unitFor(900 * 1024 ** 2).name).toBe("MB");
    expect(unitFor(0).name).toBe("GB");
    const o = opt(week, "bars", look);
    expect(o.series[0].data).toEqual([0, 6, 0.5]);
    expect(o.yAxis.axisLabel.formatter(2)).toBe("2 GB");
  });

  it("bars rise left to right, closer together when there are many", () => {
    expect(opt(week, "bars", look).animationDelay(2)).toBe(120);
    const many = opt(Array.from({ length: 30 }, () => week[1]), "bars", look);
    expect(many.animationDelay(2)).toBe(36);
    expect(many.series[0]).toMatchObject({ barMaxWidth: 16, itemStyle: { borderRadius: 4 } });
  });

  it("stands still for someone who asked for less motion", () => {
    expect(opt(week, "line", look, true).animation).toBe(false);
  });

  it("pointing at a day says its date, size and files, with nothing in it read as code", () => {
    const html = opt(week, "line", look).tooltip.formatter([{ dataIndex: 1 }]);
    expect(html).toMatch(/6.00 GB/);
    expect(html).toMatch(/2 files/);
    expect(html).not.toContain("<Dec>");
    expect(dayTip(week[0], "#000")).toMatch(/Nothing downloaded/);
  });
});

describe("the storage ring", () => {
  const parts = [{ share: 0.4, color: "#111111" }, { share: 0.25, color: "#222222" }];
  it("lays the parts end to end, the longest underneath", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = (ringOption(parts, look) as any).series[0];
    expect(s.data.map((d: { value: number; itemStyle: { color: string } }) => [d.value, d.itemStyle.color])).toEqual([[65, "#222222"], [40, "#111111"]]);
  });
  it("knows which part a place on it is", () => {
    expect([0.1, 0.5, 0.9].map((x) => partAt(parts, x))).toEqual([0, 1, null]);
  });
});

describe("chart colours", () => {
  it("come from the accent: the second is the same hue, calmer; the third is grey", () => {
    expect(look.main).toBe("#2563eb");
    expect(look.third).toBe("#cccccc");
    expect(chartLook("#5b9cf6", true).grid).toBe("#303030");
    // Not a colour it can read: the plain ink.
    expect(chartLook("", true).main).toBe("#f3f3f3");
    expect(mix("#ffffff", "#000000", 0.5)).toBe("#808080");
  });
});
