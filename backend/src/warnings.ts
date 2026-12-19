// Hazard-specific warnings for the cells ahead of a driver on a route.
import { FusedCell, HazardType, severityLevel } from "./model.js";
import { RouteDef, locateOnRoute, regionById } from "./corridor.js";

export const lookaheadFor = (route: RouteDef) => regionById(route.region).lookaheadKm ?? LOOKAHEAD_KM;
export const LOOKAHEAD_KM = 12; // highway default; each region sets its own (Bengaluru city roads: 5 km)
export const WARN_SEVERITY = 0.35;
export const WARN_CONFIDENCE = 0.25;

export interface Warning {
  hazardType: Exclude<HazardType, "clear" | "unknown">;
  level: string;
  severity: number;
  confidence: number;
  distanceKm: number;
  cell: string;
  title: string;
  advice: string[];
  speak: string;
  pm25: number | null;
  sources: string[];
}

const ADVICE: Record<Warning["hazardType"], string[]> = {
  fog: [
    "Slow down well before you reach it",
    "Low-beam headlights and fog lamps on, never high beam",
    "Keep a much larger gap to the vehicle ahead",
    "Follow road markings, avoid sudden braking",
  ],
  smog: [
    "Air quality ahead is very poor (model estimate)",
    "Close windows and set AC to recirculate",
    "Avoid stopping outside the vehicle for long",
  ],
  mixed: [
    "Fog and very poor air together",
    "Slow down, low beams and fog lamps on, larger gap",
    "Close windows and set AC to recirculate",
  ],
  haze: ["Reduced visibility possible, stay alert"],
};

const TITLE: Record<Warning["hazardType"], string> = {
  fog: "Dense fog ahead",
  smog: "Smog ahead",
  mixed: "Fog + smog ahead",
  haze: "Haze ahead",
};

export function warningsAhead(route: RouteDef, lat: number, lng: number, fused: (cell: string) => FusedCell | undefined, lookahead = lookaheadFor(route)) {
  const pos = locateOnRoute(route, lat, lng);
  const out: Warning[] = [];
  const seenType = new Set<string>();
  for (const { cell, km } of route.cells) {
    const d = km - pos.km;
    if (d < -0.5) continue;
    if (d > lookahead) break;
    const f = fused(cell);
    if (!f || f.hazardType === "clear" || f.hazardType === "unknown" || f.hazardType === "haze") continue;
    if (f.severity < WARN_SEVERITY || f.confidence < WARN_CONFIDENCE) continue;
    if (seenType.has(f.hazardType)) continue;
    seenType.add(f.hazardType);
    const dist = Math.max(0, +d.toFixed(1));
    const type = f.hazardType as Warning["hazardType"];
    const where = dist < 0.6 ? "here" : `in ${dist.toFixed(1)} kilometres`;
    const level = severityLevel(f.severity);
    // "Dense" only when it is: high or severe fog. Moderate fog is just "Fog ahead".
    const title = type === "fog" && level !== "high" && level !== "severe" ? "Fog ahead" : TITLE[type];
    out.push({
      hazardType: type,
      level,
      severity: f.severity,
      confidence: +f.confidence.toFixed(2),
      distanceKm: dist,
      cell,
      title,
      advice: ADVICE[type],
      speak: `${title} ${where}. ${ADVICE[type][type === "smog" ? 1 : 0]}.`,
      pm25: f.pm25,
      sources: f.sources,
    });
  }
  out.sort((a, b) => a.distanceKm - b.distanceKm);
  return { position: pos, warnings: out };
}
