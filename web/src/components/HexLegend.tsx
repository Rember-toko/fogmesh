import { PLAIN_RGB } from "./layers";

/** Legend for the hazard overlay, shared by every map. */
export function HexLegend({ h3Res, className = "" }: { h3Res: number; className?: string }) {
  const item = (k: string, label: string, faint = false) => <span key={k}><i style={{ background: `rgb(${PLAIN_RGB[k]})`, opacity: faint ? 0.5 : 1 }} /> {label}</span>;
  return (
    <div className={`dash-legend glass ${className}`}>
      {item("fog", "Fog")}{item("smog", "Smog")}{item("mixed", "Both")}{item("clear", "Clear", true)}
      <span className="dash-legend-note">Stronger colour = worse · each hex ≈ {h3Res >= 9 ? "0.1" : "0.7"} km²</span>
    </div>
  );
}
