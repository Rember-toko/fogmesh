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
  [0, [45, 212, 191]], [0.15, [163, 230, 53]], [0.35, [250, 204, 21]], [0.6, [251, 146, 60]], [0.8, [239, 68, 68]],
];
export function severityColor(s: number): [number, number, number] {
  let c = SEV_COLORS[0][1];
  for (const [t, col] of SEV_COLORS) if (s >= t) c = col;
  return c;
}
export const TYPE_COLORS: Record<HazardType, [number, number, number]> = {
  unknown: [71, 85, 105], clear: [45, 212, 191], haze: [148, 163, 184], fog: [226, 232, 240], smog: [245, 158, 11], mixed: [236, 72, 153],
};
export const TYPE_LABEL: Record<HazardType, string> = {
  unknown: "No data", clear: "Clear", haze: "Haze", fog: "Fog", smog: "Smog", mixed: "Fog + smog",
};
export const SOURCE_COLORS = { real: [56, 189, 248], sim: [192, 132, 252], env: [250, 204, 21] } as const;

export function fmtAgo(t: number) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}
