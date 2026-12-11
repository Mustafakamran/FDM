import { useMemo, useState } from "react";
import ReactGridLayout, { useContainerWidth, verticalCompactor } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { Check, GripHorizontal, LayoutGrid, Minus, Pencil, RotateCcw, X } from "lucide-react";
import { DEFAULT_LAYOUT, useHome, WIDGET_SIZES, type HomeItem, type WidgetId } from "../../store/home";
import { Dialog } from "../ui/Dialog";
import { ContextMenu, type MenuItem } from "../ui/ContextMenu";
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
export function HomeGrid({
  render,
  editing,
  setEditing,
}: {
  render: (id: WidgetId) => React.ReactNode;
  editing: boolean;
  setEditing: (v: boolean) => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  // Right-click a card: Edit Home (or Done) and Remove. Text fields keep their own menu.
  const onMenu = (id: string) => (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, [contenteditable]")) return;
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, id });
  };
  const menuItems = (id: string): MenuItem[] => [
    editing
      ? { label: "Done editing", icon: Check, onClick: () => setEditing(false) }
      : { label: "Edit Home", icon: Pencil, onClick: () => setEditing(true), disabled: stacked },
    { label: `Remove ${WIDGET_INFO[id]?.title ?? "card"}`, icon: X, danger: true, separator: true, onClick: () => remove(id) },
  ];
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
              <div key={it.i} className="home-cell" style={{ height: it.h * ROW_H + (it.h - 1) * GAP }} onContextMenu={onMenu(it.i)}>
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
            <div key={it.i} className="home-cell" onContextMenu={onMenu(it.i)}>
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
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.id)} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** Edit Home → (Widgets, Done), for the Home header. */
export function HomeEditBar({ editing, setEditing, narrow }: { editing: boolean; setEditing: (v: boolean) => void; narrow: boolean }) {
  const [pickerOpen, setPickerOpen] = useState(false);

  if (!editing)
    return (
      <button className="btn" onClick={() => setEditing(true)} disabled={narrow} data-tip={narrow ? "Make the window wider to arrange Home" : "Arrange, resize, add or hide widgets"}>
        Edit Home
      </button>
    );
  return (
    <div className="flex items-center gap-2">
      <button className="btn" onClick={() => setPickerOpen(true)}>
        <LayoutGrid size={15} /> Widgets
      </button>
      <button className="btn primary" onClick={() => setEditing(false)}>
        <Check size={15} /> Done
      </button>
      {pickerOpen && <WidgetsDialog onClose={() => setPickerOpen(false)} />}
    </div>
  );
}

const GROUPS: { title: string; ids: WidgetId[] }[] = [
  { title: "Overview", ids: ["tile-active", "tile-storage", "tile-recent", "tile-today"] },
  { title: "Activity", ids: ["transfers", "week", "recent-downloads", "streak", "milestones"] },
  { title: "Files", ids: ["pinned", "review"] },
  { title: "Tools", ids: ["storage", "accounts", "connection", "clock"] },
  { title: "Fun", ids: ["dice", "snake", "tictactoe"] },
];

/**
 * Choose what Home shows: every widget as a card you tick or untick, grouped. Nothing changes
 * until Apply; Reset to default ticks today's Home and puts everything back where it started.
 */
function WidgetsDialog({ onClose }: { onClose: () => void }) {
  const items = useHome((s) => s.items);
  const applyWidgets = useHome((s) => s.applyWidgets);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(items.map((i) => i.i)));
  const [fromDefault, setFromDefault] = useState(false);
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const all = Object.keys(WIDGET_SIZES) as WidgetId[];
  const apply = () => {
    applyWidgets(all.filter((id) => picked.has(id)), fromDefault);
    onClose();
  };
  return (
    <Dialog
      onClose={onClose}
      title="Widgets"
      subtitle={`${picked.size} on your Home · tick what you want, then Apply`}
      icon={<LayoutGrid size={18} />}
      width={820}
      footer={
        <div className="flex w-full items-center gap-2">
          <button
            className="btn ghost mr-auto"
            onClick={() => {
              setPicked(new Set(DEFAULT_LAYOUT.map((i) => i.i)));
              setFromDefault(true);
            }}
            data-tip="Today's Home, in its original layout"
          >
            <RotateCcw size={14} /> Reset to default
          </button>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={apply}>
            <Check size={15} /> Apply
          </button>
        </div>
      }
    >
      <div className="max-h-[62vh] overflow-y-auto pr-1">
        {GROUPS.map((g) => (
          <div key={g.title} className="mb-4 last:mb-0">
            <div className="widget-sec">{g.title}</div>
            <div className="grid grid-cols-4 gap-2">
              {g.ids.map((id) => {
                const on = picked.has(id);
                return (
                  <button key={id} className={`widget-card ${on ? "is-on" : ""}`} onClick={() => toggle(id)} aria-pressed={on}>
                    <span className="widget-card-icon">{WIDGET_INFO[id]?.icon}</span>
                    <span className="widget-card-check">{on && <Check size={12} strokeWidth={3} />}</span>
                    <span className="mt-2.5 block text-[13px] font-semibold text-[var(--ink)]">{WIDGET_INFO[id]?.title ?? id}</span>
                    <span className="mt-0.5 block text-[11.5px] leading-snug text-[var(--mut)]">{WIDGET_INFO[id]?.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
