// Static corridor geometry for every region (precomputed once from Amazon Location Service routes).
// Regions share one table: H3 cell ids are global and route ids / sample point numbers are unique across regions.
import data from "./data/corridor.json";
import { latLngToCell, getResolution } from "h3-js";
import { FusedCell, severityLevel, HazardType } from "./model.js";

export interface RouteDef {
  id: string;
  region: string;
  trip: string;
  name: string;
  roadLabel: string;
  distanceKm: number;
  durationMin: number;
  coords: [number, number][];
  cells: { cell: string; km: number }[];
}
export interface TripDef { id: string; name: string; origin: { name: string; lng: number; lat: number }; destination: { name: string; lng: number; lat: number }; routeIds: string[] }
export interface DemoDef { routeId: string; fogKm: number; halfWidthKm: number; startKm: number; spacingKm: number; wrapKm: number; kmPerTick: number }
export interface RegionDef {
  id: string; name: string; short: string; h3Res: number; view: { longitude: number; latitude: number; zoom: number };
  interpolate: boolean; lookaheadKm: number; bbox: [number, number, number, number]; demo: DemoDef; samplePoints: number[]; cellCount: number; trips: TripDef[];
}

export const REGIONS = data.regions as unknown as RegionDef[];
export const DEFAULT_REGION = REGIONS[0].id; // Delhi-Agra stays the default for API callers that don't say
export const ROUTES = data.routes as unknown as RouteDef[];
export const SAMPLE_POINTS: { lng: number; lat: number; region: string }[] = data.samplePoints;
export const CORRIDOR_CELLS: [string, number][] = data.cells as [string, number][];
export const CELL_TO_SP = new Map<string, number>(CORRIDOR_CELLS);
export const H3_RES: number = REGIONS[0].h3Res;
export const ORIGIN = data.origin;
export const DESTINATION = data.destination;

export const regionById = (id: string | undefined) => REGIONS.find((r) => r.id === id) ?? REGIONS[0];
export const isRegion = (id: unknown): id is string => typeof id === "string" && REGIONS.some((r) => r.id === id);
const inBox = (r: RegionDef, lat: number, lng: number) => lng >= r.bbox[0] && lat >= r.bbox[1] && lng <= r.bbox[2] && lat <= r.bbox[3];
/** The region a point falls in (first match), or the default region. */
export const regionAt = (lat: number, lng: number) => REGIONS.find((r) => inBox(r, lat, lng)) ?? REGIONS[0];
export const routeById = (id: unknown) => ROUTES.find((r) => r.id === id);
export const routesOf = (region: string, trip?: string) => ROUTES.filter((r) => r.region === region && (!trip || r.trip === trip));
/** The trip asked for, or the region's first trip. */
export function tripOf(region: string, trip?: string) {
  const reg = regionById(region);
  return reg.trips.find((t) => t.id === trip) ?? reg.trips[0];
}
const CELL_REGION = new Map<string, string>();
for (const [cell, sp] of CORRIDOR_CELLS) CELL_REGION.set(cell, SAMPLE_POINTS[sp].region);
/** Which region a cell belongs to (corridor cells by lookup, others by position and resolution). */
export function regionOfCell(cell: string, lat: number, lng: number): string {
  const known = CELL_REGION.get(cell);
  if (known) return known;
  const res = getResolution(cell);
  return (REGIONS.find((r) => r.h3Res === res && inBox(r, lat, lng)) ?? regionAt(lat, lng)).id;
}

/** H3 cell for a position, at the resolution of the region it falls in (res 8 Delhi-Agra, res 9 Bengaluru). */
export const cellOf = (lat: number, lng: number) => latLngToCell(lat, lng, regionAt(lat, lng).h3Res);

export function haversineKm(aLng: number, aLat: number, bLng: number, bLat: number) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (bLat - aLat) * r, dLon = (bLng - aLng) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Nearest sample point for an arbitrary cell (falls back to geometric search for off-corridor cells). */
export function samplePointFor(cell: string, lat?: number, lng?: number): number {
  const sp = CELL_TO_SP.get(cell);
  if (sp != null) return sp;
  if (lat == null || lng == null) return 0;
  const reg = regionAt(lat, lng);
  let best = reg.samplePoints[0] ?? 0, bd = Infinity;
  for (const i of reg.samplePoints) { const p = SAMPLE_POINTS[i]; const d = haversineKm(lng, lat, p.lng, p.lat); if (d < bd) { bd = d; best = i; } }
  return best;
}

const IDW_CACHE = new Map<string, [number, number][]>();
/**
 * Inverse-distance weights over the 3 nearest sample points, for regions that interpolate (Bengaluru), so the
 * small hexes show a smooth field instead of flat patches; a single [sp, 1] elsewhere.
 */
export function envWeights(cell: string, lat: number, lng: number): [number, number][] {
  let w = IDW_CACHE.get(cell);
  if (w) return w;
  const reg = regionById(regionOfCell(cell, lat, lng));
  if (!reg.interpolate) w = [[samplePointFor(cell, lat, lng), 1]];
  else {
    const near = reg.samplePoints.map((i) => [i, haversineKm(lng, lat, SAMPLE_POINTS[i].lng, SAMPLE_POINTS[i].lat)] as [number, number])
      .sort((a, b) => a[1] - b[1]).slice(0, 3);
    const inv = near.map(([i, d]) => [i, 1 / Math.max(0.3, d) ** 2] as [number, number]);
    const tot = inv.reduce((a, [, v]) => a + v, 0);
    w = inv.map(([i, v]) => [i, v / tot]);
  }
  IDW_CACHE.set(cell, w);
  return w;
}

/** Position along a route: nearest resampled vertex index and its cumulative km. */
export function locateOnRoute(route: RouteDef, lat: number, lng: number) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < route.coords.length; i++) {
    const [x, y] = route.coords[i];
    const d = (x - lng) ** 2 + ((y - lat) * 1.0) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  const offKm = haversineKm(lng, lat, route.coords[best][0], route.coords[best][1]);
  return { index: best, km: cumKm(route)[best], offRouteKm: offKm };
}

const cumCache = new Map<string, number[]>();
export function cumKm(route: RouteDef): number[] {
  let c = cumCache.get(route.id);
  if (!c) {
    c = [0];
    for (let i = 1; i < route.coords.length; i++) {
      const [ax, ay] = route.coords[i - 1], [bx, by] = route.coords[i];
      c.push(c[i - 1] + haversineKm(ax, ay, bx, by));
    }
    cumCache.set(route.id, c);
  }
  return c;
}

/** Point at a given km along a route (linear interpolation over resampled coords). */
export function pointAtKm(route: RouteDef, km: number): [number, number] {
  let acc = 0;
  for (let i = 1; i < route.coords.length; i++) {
    const [ax, ay] = route.coords[i - 1], [bx, by] = route.coords[i];
    const seg = haversineKm(ax, ay, bx, by);
    if (acc + seg >= km) {
      const f = seg > 0 ? (km - acc) / seg : 0;
      return [ax + (bx - ax) * f, ay + (by - ay) * f];
    }
    acc += seg;
  }
  return route.coords[route.coords.length - 1];
}

export function routeLengthKm(route: RouteDef) {
  return route.cells.length ? route.cells[route.cells.length - 1].km : route.distanceKm;
}

// ---------------- Routing: score precomputed alternatives against the live hazard map ----------------

export type Profile = "safety" | "health";
export const PROFILES: Record<Profile, { label: string; l1: number; l2: number }> = {
  // l1: minutes of penalty per km driven at full visibility risk (weighted by confidence)
  // l2: minutes of penalty per unit of pollution exposure index
  safety: { label: "Safety first", l1: 10.0, l2: 0.5 },
  health: { label: "Health first", l1: 3.0, l2: 3.0 },
};

export interface RouteScore {
  id: string;
  name: string;
  distanceKm: number;
  travelMin: number;
  visibilityRisk: number; // risk-km (sum of severity*confidence*km over low-vis cells)
  exposureIndex: number; // relative: sum(pm25 * minutes) / 1000 — NOT a health outcome
  cost: number;
  worst: { hazardType: HazardType; level: string; km: number } | null;
}

export function scoreRoutes(fused: (cell: string) => FusedCell | undefined, profile: Profile, routes: RouteDef[] = routesOf(DEFAULT_REGION)): RouteScore[] {
  const p = PROFILES[profile];
  return routes.map((r) => {
    const kmPerCell = r.distanceKm / Math.max(1, r.cells.length);
    const minPerKm = r.durationMin / r.distanceKm;
    let risk = 0, expo = 0;
    let worst: RouteScore["worst"] = null, worstSev = 0;
    for (const { cell, km } of r.cells) {
      const f = fused(cell);
      if (!f) continue;
      if (f.hazardType === "fog" || f.hazardType === "mixed" || (f.visibilityIdx != null && f.visibilityIdx < 0.45)) {
        risk += f.severity * f.visConfidence * kmPerCell;
      }
      if (f.pm25 != null) expo += (f.pm25 * kmPerCell * minPerKm) / 1000;
      if (f.severity > worstSev && f.hazardType !== "clear") {
        worstSev = f.severity;
        worst = { hazardType: f.hazardType, level: severityLevel(f.severity), km };
      }
    }
    const cost = r.durationMin + p.l1 * risk + p.l2 * expo;
    return {
      id: r.id, name: r.name, distanceKm: r.distanceKm, travelMin: r.durationMin,
      visibilityRisk: +risk.toFixed(2), exposureIndex: +expo.toFixed(2), cost: +cost.toFixed(1), worst,
    };
  }).sort((a, b) => a.cost - b.cost);
}
