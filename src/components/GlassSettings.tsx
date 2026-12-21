import { useState } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { useSettings } from "../store/settings";
import { GLASS_RANGE, materialOf, MATERIALS, type Material } from "../lib/glass";
import { loadJson, saveJson } from "../lib/persisted";
import { Reveal } from "./ui/Reveal";
import { Switch } from "./ui/Switch";

const MATERIAL_LABEL: Record<Material, string> = { clear: "Clear", regular: "Regular", frosted: "Frosted", tinted: "Tinted" };
const CONTROLS = [
  { key: "blur", label: "Blur", hint: "How soft things behind get", unit: " px" },
  { key: "tint", label: "Body", hint: "Less lets more show through", unit: "%" },
  { key: "colour", label: "Colour", hint: "How vivid colours behind are", unit: "%" },
  { key: "edge", label: "Edge light", hint: "The highlight around it", unit: "%" },
  { key: "depth", label: "Thickness", hint: "Shade just inside the edge", unit: "%" },
] as const;

/** Whether the sliders show (per machine). */
const OPEN_KEY = "glass_controls_open";

/** Glass, adjusted: a ready-made material, or each part by hand, on a sample that shows it as you drag. */
export function GlassSettings() {
  const glass = useSettings((s) => s.glass);
  const setGlass = useSettings((s) => s.setGlass);
  const material = materialOf(glass);
  const [open, setOpen] = useState(() => loadJson<boolean>(OPEN_KEY, false));
  const toggle = () => { setOpen(!open); saveJson(OPEN_KEY, !open); };
  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="seg" role="group" aria-label="Glass material">
          {(Object.keys(MATERIALS) as Material[]).map((m) => (
            <button key={m} className={material === m ? "on" : ""} aria-pressed={material === m} onClick={() => setGlass(MATERIALS[m])}>{MATERIAL_LABEL[m]}</button>
          ))}
        </div>
        {!material && (
          <button className="btn" onClick={() => setGlass(MATERIALS.regular)}><RotateCcw size={13} /> Reset</button>
        )}
        <button className="btn ml-auto" aria-expanded={open} onClick={toggle}>
          {open ? "Hide controls" : "Show controls"} <ChevronDown size={14} className={`transition-transform duration-300 ${open ? "rotate-180" : ""}`} />
        </button>
      </div>
      <Reveal open={open} gap={16}>
      <div className="grid grid-cols-[minmax(0,1fr)_230px] items-stretch gap-5 max-[820px]:grid-cols-1">
        <div className="flex flex-col gap-2.5">
          {CONTROLS.map(({ key, label, hint, unit }) => {
            const [min, max] = GLASS_RANGE[key];
            return (
              <label key={key} className="grid grid-cols-[84px_minmax(0,1fr)_48px] items-center gap-3 text-[13px] text-[var(--ink)]" title={hint}>
                {label}
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={key === "blur" ? 1 : key === "colour" ? 10 : 5}
                  value={glass[key]}
                  onChange={(e) => setGlass({ ...glass, [key]: Number(e.target.value) })}
                  aria-label={label}
                  className="slim-range w-full"
                  style={{ "--at": `${((glass[key] - min) / (max - min)) * 100}%` } as React.CSSProperties}
                />
                <span className="tnum text-right text-[12.5px] text-[var(--mut)]">{glass[key]}{unit}</span>
              </label>
            );
          })}
          <div className="flex items-center justify-between gap-3 pt-0.5 text-[13px] text-[var(--ink)]">
            Tint with the accent colour
            <Switch on={glass.accent} onChange={(accent) => setGlass({ ...glass, accent })} label="Tint with the accent colour" />
          </div>
        </div>
        <div className="glass-demo" aria-hidden>
          <div className="glass-demo-back">
            <span>Wedding_film_v4.mov</span>
            <i /><i /><i />
            <span>1.82 TB</span>
          </div>
          <div className="glass-demo-menu">
            <span>Open</span>
            <span>Copy link</span>
            <span>Rename</span>
          </div>
        </div>
      </div>
      </Reveal>
    </div>
  );
}
