import { useMemo, useRef, useState } from "react";
import ReactGridLayout, { useContainerWidth, verticalCompactor } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { Check, GripHorizontal, Minus, Plus, RotateCcw } from "lucide-react";
import { useHome, WIDGET_SIZES, type HomeItem, type WidgetId } from "../../store/home";
import { MorphPopover } from "../ui/MorphPopover";
import { WIDGET_INFO } from "./HomeWidgets";

const ROW_H = 36;
const GAP = 14;
/** Below this width the grid becomes one column (no editing - there's no room to arrange). */
const STACK_BELOW = 900;

/**
 * Home's widget grid: a free 12-column grid you arrange in Edit mode - drag a card anywhere,
 * resize it from its corner, hide it, or add more from "Add widget". The layout is saved.
 * Narrow windows stack the widgets in one column in their grid order.
 */
export function HomeGrid({ render, editing }: { render: (id: WidgetId) => React.ReactNode; editing: boolean }) {
  const items = useHome((s) => s.items);
  const setLayout = useHome((s) => s.setLayout);
  const remove = useHome((s) => s.remove);
  const { width, containerRef, mounted } = useContainerWidth();

  const layout = useMemo(
    () =>
      items.map((it) => {
        const sz = WIDGET_SIZES[it.i as WidgetId];
        return { ...it, minW: sz?.minW ?? 2, minH: sz?.minH ?? 3 };
      }),
    [items],
  );

  const stacked = mounted && width < STACK_BELOW;
  return (
    <div ref={containerRef as React.RefObject<HTMLDivElement>} className={`home-grid ${editing ? "is-editing" : ""}`}>
      {mounted && stacked && (
        <div className="flex flex-col gap-[14px]">
          {[...items]
            .sort((a, b) => a.y - b.y || a.x - b.x)
            .map((it) => (
              <div key={it.i} className="home-cell" style={{ height: it.h * ROW_H + (it.h - 1) * GAP }}>
                {render(it.i as WidgetId)}
              </div>
            ))}
        </div>
      )}
      {mounted && !stacked && (
        <ReactGridLayout
          width={width}
          layout={layout}
          gridConfig={{ cols: 12, rowHeight: ROW_H, margin: [GAP, GAP], containerPadding: [0, 0] }}
          dragConfig={{ enabled: editing, handle: ".home-drag", cancel: ".home-nodrag" }}
          resizeConfig={{ enabled: editing, handles: ["se"] }}
          compactor={verticalCompactor}
          onLayoutChange={(l) => {
            if (editing) setLayout(l.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }) as HomeItem));
          }}
        >
          {items.map((it) => (
            <div key={it.i} className="home-cell">
              {render(it.i as WidgetId)}
              {editing && (
                <div className="home-drag" aria-label={`Move ${WIDGET_INFO[it.i]?.title ?? it.i}`}>
                  <span className="home-grip">
                    <GripHorizontal size={14} />
                  </span>
                  <button className="home-remove home-nodrag" onClick={() => remove(it.i)} aria-label={`Hide ${WIDGET_INFO[it.i]?.title ?? it.i}`} data-tip="Hide">
                    <Minus size={13} strokeWidth={2.6} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </ReactGridLayout>
      )}
    </div>
  );
}

/** Edit / Add widget / Reset / Done, for the Home header. */
export function HomeEditBar({ editing, setEditing, narrow }: { editing: boolean; setEditing: (v: boolean) => void; narrow: boolean }) {
  const items = useHome((s) => s.items);
  const add = useHome((s) => s.add);
  const reset = useHome((s) => s.reset);
  const addRef = useRef<HTMLButtonElement>(null);
  const [addOpen, setAddOpen] = useState(false);
  const hidden = (Object.keys(WIDGET_SIZES) as WidgetId[]).filter((id) => !items.some((i) => i.i === id));

  if (!editing)
    return (
      <button className="btn" onClick={() => setEditing(true)} disabled={narrow} data-tip={narrow ? "Make the window wider to arrange Home" : "Arrange, resize, add or hide widgets"}>
        Edit Home
      </button>
    );
  return (
    <div className="flex items-center gap-2">
      <div className="relative">
        <button ref={addRef} className="btn" onClick={() => setAddOpen((o) => !o)} disabled={hidden.length === 0}>
          <Plus size={15} /> Add widget
        </button>
        <MorphPopover anchorRef={addRef} open={addOpen} onClose={() => setAddOpen(false)} width={290} className="p-2">
          {hidden.map((id) => (
            <button
              key={id}
              className="widget-pick"
              onClick={() => {
                add(id);
                setAddOpen(false);
              }}
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[var(--r-sm)] bg-[var(--well)] text-[var(--acc)]">{WIDGET_INFO[id]?.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-[var(--ink)]">{WIDGET_INFO[id]?.title ?? id}</span>
                <span className="block truncate text-[11.5px] text-[var(--mut)]">{WIDGET_INFO[id]?.desc}</span>
              </span>
            </button>
          ))}
        </MorphPopover>
      </div>
      <button className="btn ghost" onClick={reset} data-tip="Back to the original Home layout">
        <RotateCcw size={14} /> Reset
      </button>
      <button className="btn primary" onClick={() => setEditing(false)}>
        <Check size={15} /> Done
      </button>
    </div>
  );
}
