import corridor from "../../../backend/src/data/corridor.json";

export type HazardType = "unknown" | "clear" | "haze" | "fog" | "smog" | "mixed";
export const TYPES: HazardType[] = ["unknown", "clear", "haze", "fog", "smog", "mixed"];

export interface RouteDef { id: string; name: string; roadLabel: string; distanceKm: number; durationMin: number; coords: [number, number][]; cells: { cell: string; km: number }[] }
export const ROUTES = corridor.routes as unknown as RouteDef[];
export const SAMPLE_POINTS = corridor.samplePoints as { lng: number; lat: number }[];
export const ORIGIN = corridor.origin;
export const DESTINATION = corridor.destination;

export const VIEW = { longitude: 77.62, latitude: 27.92, zoom: 7.6 };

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
