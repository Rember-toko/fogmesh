import { ReactNode } from "react";
import { Icon } from "./Icon";

export function SourceTag({ s, title }: { s: "real" | "sim" | "env"; title?: string }) {
  const label = { real: "REAL", sim: "SIM", env: "ENV" }[s];
  return <span className={`tag tag-${s}`} title={title ?? { real: "Reported by a real device", sim: "Simulated vehicle", env: "Weather / air-quality feed (model)" }[s]}>{label}</span>;
}

/** Always-visible honesty label: live data vs simulation. */
export function ModeBadge({ mode }: { mode: "live" | "scenario" }) {
  return mode === "live" ? (
    <span className="mode mode-live" title="Real feeds and real reports. Simulated vehicles are labelled SIM.">
      <span className="dot" /> Live <span className="mode-sub">· SIM labelled</span>
    </span>
  ) : (
    <span className="mode mode-scenario" title="Everything on this screen is simulated">Simulation</span>
  );
}

export function Spinner({ label }: { label?: string }) {
  return <div className="spinner" role="status"><span className="spin" />{label && <span>{label}</span>}</div>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><div className="empty-title">{title}</div>{children && <div className="secondary">{children}</div>}</div>;
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="error" role="alert">
      <Icon name="warn" size={18} />
      <span className="error-text">{error}</span>
      {onRetry && <button className="btn btn-plain btn-sm" onClick={onRetry}>Retry</button>}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "ok" | "warn" | "bad" }) {
  return (
    <div className={`stat ${tone ? `stat-${tone}` : ""}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

/** iOS-style segmented control. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  const i = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className="seg" role="radiogroup" aria-label={label} style={{ ["--n" as any]: options.length, ["--i" as any]: i }}>
      <span className="seg-thumb" aria-hidden />
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={o.value === value} className={o.value === value ? "on" : ""} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

/** iOS-style switch. */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="switch-row">
      <span>{label}</span>
      <input type="checkbox" role="switch" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
