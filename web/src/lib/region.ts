// Regions (Bengaluru, Delhi–Agra), their trips and routes, and the app-wide region choice.
// The choice is kept in localStorage and shared by every page through a tiny external store.
import { useSyncExternalStore } from "react";
import data from "../data/regions.json";

export interface Place { name: string; lng: number; lat: number }
export interface Trip { id: string; name: string; origin: Place; destination: Place; routeIds: string[] }
export interface Region {
  id: string; name: string; short: string; h3Res: number; view: { longitude: number; latitude: number; zoom: number };
  interpolate: boolean; lookaheadKm: number; bbox: [number, number, number, number]; samplePoints: number[]; cellCount: number;
  demo: { routeId: string; fogKm: number; halfWidthKm: number; startKm: number };
  trips: Trip[];
}
export interface RouteDef { id: string; region: string; trip: string; name: string; roadLabel: string; distanceKm: number; durationMin: number; coords: [number, number][]; cellIds: string[] }

export const REGIONS = data.regions as unknown as Region[];
export const ALL_ROUTES = data.routes as unknown as RouteDef[];
export const ALL_SAMPLE_POINTS = data.samplePoints as { lng: number; lat: number; region: string }[];
export const DEFAULT_REGION = "bangalore";

export const regionById = (id: string) => REGIONS.find((r) => r.id === id) ?? REGIONS.find((r) => r.id === DEFAULT_REGION)!;
export const routesOf = (region: string, trip?: string) => ALL_ROUTES.filter((r) => r.region === region && (!trip || r.trip === trip));
export const routeById = (id: string) => ALL_ROUTES.find((r) => r.id === id);
export const tripOf = (region: string, trip?: string) => { const r = regionById(region); return r.trips.find((t) => t.id === trip) ?? r.trips[0]; };

const KEY = "fogmesh.region";
const fromUrl = () => { try { const q = new URLSearchParams(location.search).get("region"); return q && REGIONS.some((r) => r.id === q) ? q : null; } catch { return null; } };
let current: string = fromUrl() ?? (typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null) ?? DEFAULT_REGION;
if (!REGIONS.some((r) => r.id === current)) current = DEFAULT_REGION;
const subs = new Set<() => void>();

export function setRegion(id: string) {
  if (id === current || !REGIONS.some((r) => r.id === id)) return;
  current = id;
  try { localStorage.setItem(KEY, id); } catch { /* private mode */ }
  subs.forEach((f) => f());
}
export const currentRegion = () => current;

/** The selected region; re-renders when the user switches city. */
export function useRegion(): Region {
  const id = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => current);
  return regionById(id);
}

/** A map view that frames the given routes (Web Mercator, assuming a map about `px` pixels across). */
export function viewFor(routes: RouteDef[], px = 900, padding = 0.18) {
  let w = 180, s = 90, e = -180, n = -90;
  for (const r of routes) for (const [x, y] of r.coords) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const spanX = (e - w) / 360, spanY = (merc(n) - merc(s)) / (2 * Math.PI);
  const zoom = Math.log2((px * (1 - 2 * padding)) / (512 * Math.max(spanX, spanY, 1e-4))); // MapLibre: 512 px tiles
  return { longitude: (w + e) / 2, latitude: (s + n) / 2, zoom: Math.min(14, Math.max(5, zoom)) };
}
