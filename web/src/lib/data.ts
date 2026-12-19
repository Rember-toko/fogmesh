import { ALL_ROUTES, ALL_SAMPLE_POINTS, REGIONS } from "./region";
import { api } from "./api";
export type { RouteDef } from "./region";

export type HazardType = "unknown" | "clear" | "haze" | "fog" | "smog" | "mixed";
export const TYPES: HazardType[] = ["unknown", "clear", "haze", "fog", "smog", "mixed"];

export const ROUTES = ALL_ROUTES;
export const SAMPLE_POINTS = ALL_SAMPLE_POINTS;
export const VIEW = REGIONS[0].view;

export interface HazardCell {
  cell: string; severity: number; confidence: number; type: HazardType;
  visibilityIdx: number | null; pm25: number | null; sources: ("real" | "sim" | "env")[]; envStale: boolean;
}

export function decodeCells(rows: any[][]): HazardCell[] {
  return rows.map((r) => ({
    cell: r[0], severity: r[1], confidence: r[2], type: TYPES[r[3]] ?? "unknown",
    visibilityIdx: r[4] < 0 ? null : r[4], pm25: r[5] < 0 ? null : r[5],
    sources: (["real", "sim", "env"] as const).filter((_, i) => (r[6] >> i) & 1),
    envStale: r[7] === 1,
  }));
}

export function severityLevel(s: number) {
  if (s < 0.15) return "none";
  if (s < 0.35) return "low";
  if (s < 0.6) return "moderate";
  if (s < 0.8) return "high";
  return "severe";
}

const SEV_COLORS: [number, [number, number, number]][] = [
  [0, [48, 176, 199]], [0.15, [52, 199, 89]], [0.35, [255, 204, 0]], [0.6, [255, 149, 0]], [0.8, [255, 59, 48]],
];
export function severityColor(s: number): [number, number, number] {
  let c = SEV_COLORS[0][1];
  for (const [t, col] of SEV_COLORS) if (s >= t) c = col;
  return c;
}
export const TYPE_COLORS: Record<HazardType, [number, number, number]> = {
  unknown: [142, 142, 147], clear: [48, 176, 199], haze: [142, 142, 147], fog: [94, 92, 230], smog: [255, 149, 0], mixed: [255, 45, 85],
};
export const TYPE_LABEL: Record<HazardType, string> = {
  unknown: "No data", clear: "Clear", haze: "Haze", fog: "Fog", smog: "Smog", mixed: "Fog + smog",
};
export const SOURCE_COLORS = { real: [10, 132, 255], sim: [191, 90, 242], env: [255, 179, 0] } as const;

export function fmtAgo(t: number) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

/** The hazard map for a region, fetched as two layers and merged: the base (weather/air prior for every hex, almost
 *  always answered "304 Not Modified" because it changes only when the feed runs) and the live layer (only hexes with
 *  crowd or camera evidence). Live cells replace base cells. `qs` adds source filters such as "real=1&sim=0". */
const lastMerge = new Map<string, { base: unknown; live: unknown; out: { cells: HazardCell[]; env: any[]; now: number } }>();
export async function fetchHazards(region: string, qs = "") {
  const extra = qs ? `&${qs}` : "";
  const [base, live] = await Promise.all([
    api<{ cells: any[]; env: any[] }>(`/hazards?region=${region}&layer=base${extra}`),
    api<{ cells: any[]; now: number; layer?: string }>(`/hazards?region=${region}&layer=live${extra}`),
  ]);
  // Both layers unchanged (304s return the same objects): return the same result, so callers can tell nothing changed.
  const key = `${region}?${qs}`, prev = lastMerge.get(key);
  if (prev && prev.base === base && prev.live === live) return prev.out;
  const m = new Map<string, HazardCell>();
  for (const c of decodeCells(base.cells)) m.set(c.cell, c);
  if (live.layer === "live") for (const c of decodeCells(live.cells)) m.set(c.cell, c); // older API: both are full maps
  const out = { cells: [...m.values()].filter((c) => c.type !== "unknown"), env: base.env, now: live.now };
  lastMerge.set(key, { base, live, out });
  return out;
}

/** One plain fog label for a route, used by Drive and Plan so they never disagree. */
export function fogLabel(riskKm: number, lowVisKm = 0) {
  if (lowVisKm >= 1) return `${lowVisKm.toFixed(0)} km`;
  if (riskKm >= 0.3) return `${riskKm.toFixed(1)} km`;
  return riskKm > 0.02 ? "patches" : "none";
}
