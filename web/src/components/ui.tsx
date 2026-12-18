import { ReactNode } from "react";

export function SourceTag({ s, title }: { s: "real" | "sim" | "env"; title?: string }) {
  const label = { real: "REAL", sim: "SIM", env: "ENV" }[s];
  return <span className={`tag tag-${s}`} title={title ?? { real: "Reported by a real device", sim: "Simulated vehicle", env: "Weather / air-quality feed (model)" }[s]}>{label}</span>;
}

export function ModeBanner({ mode }: { mode: "live" | "scenario" }) {
  return mode === "live" ? (
    <div className="mode mode-live"><span className="dot" /> LIVE · real feeds + reports · simulated vehicles tagged SIM</div>
  ) : (
    <div className="mode mode-scenario">SCENARIO MODE · everything on this screen is SIMULATED</div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return <div className="spinner" role="status"><span className="spin" />{label && <span>{label}</span>}</div>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><div className="empty-title">{title}</div>{children && <div className="muted">{children}</div>}</div>;
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="error" role="alert">
      <span>⚠ {error}</span>
      {onRetry && <button className="btn btn-ghost btn-sm" onClick={onRetry}>Retry</button>}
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
