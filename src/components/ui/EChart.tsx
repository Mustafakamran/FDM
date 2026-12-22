import { useEffect, useRef, useState } from "react";
import type { ECharts, EChartsCoreOption } from "echarts/core";

/**
 * A chart, drawn as SVG so it's sharp at any size. New data morphs into place instead of starting the
 * animation over. It follows its box once a frame without animating: otherwise the bars shimmer while
 * the sidebar slides. `ring` hears where the pointer is on a gauge (0 at the top, clockwise to 1).
 */
export function EChart({ option, label, className = "", onRing }: { option: EChartsCoreOption; label: string; className?: string; onRing?: (at: { share: number; x: number; y: number } | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [chart, setChart] = useState<ECharts | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let made: ECharts | null = null;
    let gone = false;
    let raf = 0;
    const size = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => made?.resize({ animation: { duration: 0 } }));
    });
    void import("../../lib/echarts").then(({ init }) => {
      if (gone) return;
      made = init(el, undefined, { renderer: "svg" });
      size.observe(el);
      setChart(made);
    }).catch(() => {});
    return () => {
      gone = true;
      size.disconnect();
      cancelAnimationFrame(raf);
      made?.dispose();
      setChart(null);
    };
  }, []);

  useEffect(() => {
    chart?.setOption(option, { notMerge: false, lazyUpdate: true });
  }, [chart, option]);

  return (
    <div
      ref={box}
      role="img"
      aria-label={label}
      className={`echart ${className}`}
      onMouseMove={onRing && ((e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const dx = e.clientX - r.left - r.width / 2;
        const dy = e.clientY - r.top - r.height / 2;
        const out = Math.hypot(dx, dy) / (Math.min(r.width, r.height) / 2);
        // The ring itself, not the hole in it.
        onRing(out > 0.72 && out < 1 ? { share: (Math.atan2(dx, -dy) / (2 * Math.PI) + 1) % 1, x: e.clientX, y: e.clientY } : null);
      })}
      onMouseLeave={onRing && (() => onRing(null))}
    />
  );
}
