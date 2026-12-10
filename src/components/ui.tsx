import { ArrowLeft } from "lucide-react";
import type { ButtonHTMLAttributes, CSSProperties, InputHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "ghost" | "danger" | "download" | "secondary";

// v3: buttons are TimerOS's 34px r-ctl controls (see .btn in index.css).
const variants: Record<Variant, string> = {
  primary: "btn primary",
  download: "btn primary",
  secondary: "btn",
  ghost: "btn ghost text-[var(--mut)] hover:text-[var(--ink)]",
  danger: "btn ghost danger",
};

export function Button({
  variant = "ghost",
  className = "",
  children,
  ...rest
}: { variant?: Variant; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={`focus-accent ${variants[variant]} ${className}`} {...rest}>
      {children}
    </button>
  );
}

export function TextField({
  label,
  className = "",
  ...rest
}: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="group/field flex flex-col gap-1.5">
      <span className="text-[12.5px] text-[var(--mut)] transition-colors group-focus-within/field:text-[var(--ink)]">{label}</span>
      <input className={`field placeholder:text-[var(--faint)] ${className}`} {...rest} />
    </label>
  );
}

/** A TimerOS card: panel tone, 16px corners, soft depth, no border. */
export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`ui-card ${className}`}>{children}</div>;
}

/** Page heading: large title + muted subtitle, with optional right-side actions. */
export function PageHeader({
  title,
  sub,
  actions,
  back,
  backLabel = "Back",
}: {
  title: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  /** A back arrow left of the title (e.g. Connection → Home). */
  back?: () => void;
  backLabel?: string;
}) {
  return (
    <div className="flex items-end justify-between gap-4">
      {back && (
        <button onClick={back} aria-label={backLabel} data-tip={backLabel} className="page-back mb-[6px] grid h-9 w-9 shrink-0 place-items-center self-start rounded-full text-[var(--mut)] shadow-[inset_0_0_0_1px_var(--edge-strong)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]">
          <ArrowLeft size={16} />
        </button>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="page-h1 truncate">{title}</h1>
        {sub != null && <div className="page-sub mt-[3px]">{sub}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Card header: title + muted subtitle on the left, actions on the right. */
export function CardHead({ title, sub, actions, className = "" }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={`flex items-start justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        <div className="card-title truncate">{title}</div>
        {sub != null && <div className="card-sub mt-[3px]">{sub}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Stat tile: muted label, big number, caption. `accent` = the hero tile. */
export function Tile({
  label,
  value,
  sub,
  accent,
  icon,
  onClick,
  children,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  accent?: boolean;
  icon?: ReactNode;
  onClick?: () => void;
  children?: ReactNode;
}) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      onClick={onClick}
      className={`ui-tile text-left ${accent ? "accent" : ""} ${onClick ? "transition-transform duration-150 hover:-translate-y-px active:translate-y-0" : ""}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="t-k truncate">{label}</span>
        {icon && <span className={accent ? "opacity-70" : "text-[var(--faint)]"}>{icon}</span>}
      </div>
      <div className="t-v">{value}</div>
      {children}
      {sub != null && <div className="t-s truncate">{sub}</div>}
    </Tag>
  );
}

/**
 * A shimmering placeholder block shown while real content loads. Prefer this
 * over a bare spinner for list/row loading - it hints at the shape of what's
 * coming, which reads as faster. Pass width/height via className (e.g. `h-4 w-32`).
 */
export function Skeleton({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return <div aria-hidden className={`skeleton ${className}`} style={style} />;
}

/**
 * The "nothing here yet" state - one shape for every list/section that can be
 * empty.
 */
export function EmptyState({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  return (
    <div className="animate-rise flex flex-col items-center justify-center gap-3 py-16 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-[var(--r-inner)] bg-[var(--well)] text-[var(--mut)]">{icon}</div>
      <div className="text-[15px] font-medium text-[var(--ink)]">{title}</div>
      <p className="max-w-xs text-[13px] text-[var(--mut)]">{body}</p>
    </div>
  );
}
