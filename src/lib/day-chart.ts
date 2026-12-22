import type { EChartsCoreOption } from "echarts/core";
import { formatBytes } from "./format";
import type { ChartLook } from "./chart-look";

export interface ChartDay {
  /** Under the axis; "" leaves it out. */
  label: string;
  full: string;
  bytes: number;
  files: number;
  today: boolean;
}

/** The unit the tallest day reads best in, so the axis has round numbers. Pure. */
export function unitFor(max: number): { by: number; name: string } {
  const names = ["B", "KB", "MB", "GB", "TB"];
  const i = max > 0 ? Math.min(names.length - 1, Math.floor(Math.log(max) / Math.log(1024))) : 3;
  return { by: 1024 ** i, name: names[i] };
}

/** #abc as #aabbcc, so an alpha can go after it. */
const full = (hex: string) => (hex.length === 4 ? `#${[...hex.slice(1)].map((x) => x + x).join("")}` : hex);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** What pointing at a day says, as one of the app's own floating panels. */
export function dayTip(d: ChartDay, color: string): string {
  return `<div class="wk-tip chart-tip"><div class="chart-tip-h">${esc(d.full)}</div><div class="chart-tip-r"><i style="background:${color}"></i><span>Downloaded</span><b>${esc(formatBytes(d.bytes))}</b></div><div class="chart-tip-f">${d.files ? `${d.files} file${d.files === 1 ? "" : "s"}` : "Nothing downloaded"}</div></div>`;
}

/** Downloads per day as bars or a line. Pure. */
export function dayOption(days: ChartDay[], kind: "bars" | "line", c: ChartLook, still = false): EChartsCoreOption {
  const dense = days.length > 14;
  const line = kind === "line";
  const unit = unitFor(Math.max(0, ...days.map((d) => d.bytes)));
  const data = days.map((d) => +(d.bytes / unit.by).toFixed(3));
  const size = dense ? 10.5 : 12;
  const r = dense ? 4 : 7;
  return {
    animation: !still,
    animationDuration: 900,
    animationEasing: "cubicOut",
    animationDurationUpdate: 600,
    animationEasingUpdate: "cubicInOut",
    animationDelay: (i: number) => i * (dense ? 18 : 60),
    textStyle: { fontFamily: c.font },
    aria: { enabled: false },
    grid: { left: 2, right: 6, top: 10, bottom: 2, outerBoundsMode: "same", outerBoundsContain: "axisLabel" },
    tooltip: {
      trigger: "axis",
      confine: true,
      axisPointer: line ? { type: "line", lineStyle: { color: c.text, width: 1, type: [3, 3] } } : { type: "shadow", z: 0, shadowStyle: { color: c.grid, opacity: 0.55 } },
      backgroundColor: "transparent",
      borderWidth: 0,
      padding: 0,
      extraCssText: "box-shadow:none;",
      formatter: (at: { dataIndex: number }[]) => (days[at[0]?.dataIndex] ? dayTip(days[at[0].dataIndex], c.main) : ""),
    },
    xAxis: {
      type: "category",
      boundaryGap: !line,
      data: days.map((d) => d.label),
      axisTick: { show: false },
      axisLine: { show: false },
      axisLabel: {
        color: c.text, fontSize: size, margin: 10, interval: 0, hideOverlap: false,
        formatter: (v: string, i: number) => (days[i]?.today ? `{t|${v}}` : v),
        rich: { t: { color: c.ink, fontWeight: 600, fontSize: size } },
      },
    },
    yAxis: {
      type: "value",
      min: 0,
      splitNumber: 3,
      // Something to measure against when nothing was downloaded.
      max: (v: { max: number }) => (v.max > 0 ? null : 3),
      axisLabel: { color: c.text, fontSize: 11, formatter: (v: number) => (v ? `${+v.toFixed(2)} ${unit.name}` : "") },
      splitLine: { lineStyle: { color: c.grid, type: [4, 4] } },
    },
    series: [
      line
        ? {
            // Never dips under a day with nothing in it.
            type: "line", smooth: 0.35, smoothMonotone: "x", data, symbol: "circle", symbolSize: dense ? 5 : 7, showSymbol: !dense,
            lineStyle: { width: 2.6, color: c.edge }, itemStyle: { color: c.main, borderColor: c.edge, borderWidth: 2 },
            areaStyle: { color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: c.main }, { offset: 1, color: `${full(c.main)}00` }] }, opacity: 0.55 },
            emphasis: { disabled: true },
          }
        : { type: "bar", data, barMaxWidth: dense ? 16 : 34, itemStyle: { color: c.main, borderRadius: r }, emphasis: { disabled: true } },
    ],
  };
}

/** A ring of parts: each a share of the whole and its colour, one after another. Pure. */
export function ringOption(parts: { share: number; color: string }[], c: ChartLook, still = false): EChartsCoreOption {
  const ends: { value: number; color: string }[] = [];
  let at = 0;
  for (const p of parts) {
    // Whole tenths of a percent: small changes don't set it moving again.
    at = Math.min(1, at + p.share);
    ends.push({ value: Math.round(at * 1000) / 10, color: p.color });
  }
  return {
    animation: !still,
    animationDuration: 1200,
    animationEasing: "cubicOut",
    animationDurationUpdate: 700,
    series: [
      {
        type: "gauge",
        startAngle: 90,
        endAngle: -270,
        min: 0,
        max: 100,
        radius: "96%",
        pointer: { show: false },
        // Each runs from the top to where its part ends, the longest underneath.
        progress: { show: ends.length > 0, overlap: true, roundCap: true, width: 14 },
        axisLine: { lineStyle: { width: 14, color: [[1, c.grid]] } },
        splitLine: { show: false },
        axisTick: { show: false },
        axisLabel: { show: false },
        detail: { show: false },
        title: { show: false },
        data: ends.map((e, i) => ({ name: String(i), value: e.value, itemStyle: { color: e.color } })).reverse(),
        silent: true,
      },
    ],
  };
}

/** Which part a place on the ring belongs to, or null past the last. Pure. */
export function partAt(parts: { share: number }[], share: number): number | null {
  let at = 0;
  for (let i = 0; i < parts.length; i++) {
    at += parts[i].share;
    if (share < at) return i;
  }
  return null;
}
