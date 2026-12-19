// Client side of navigation: types from POST /api/navigate, snapping a position onto the route, formatting.
export type LngLat = [number, number];
export type Priority = "safety" | "time" | "health";
export interface NavStep { i: number; type: string; icon: string; text: string; road: string | null; distanceM: number; durationS: number }
export interface Stretch { kind: "fog" | "rain" | "storm" | "smog"; level: "low" | "moderate" | "high" | "severe"; fromKm: number; toKm: number; atMin: number; near: string | null; source: "weather" | "crowd"; detail: string }
export interface ScoredRoute {
  id: string; label: string; distanceKm: number; trafficMin: number; weatherMin: number; etaMin: number; riskScore: number; smogScore: number; cost: number;
  stretches: Stretch[]; summary: string; coords: LngLat[]; cumKm: number[]; steps: NavStep[]; tags: string[];
}
export interface NavResult {
  generatedAt: number; priority: Priority; recommended: string; why: string; routes: ScoredRoute[];
  current?: { riskScore: number; etaMin: number; stretches: Stretch[]; cost: number } | null;
  weather: { source: string; samples: number; fetchedAt: number }; crowdCells: number;
}
export interface Place { id?: string; title: string; address?: string; lng: number; lat: number }

const R = 6371000, rad = Math.PI / 180;
export function distM(a: LngLat, b: LngLat) {
  const dLat = (b[1] - a[1]) * rad, dLng = (b[0] - a[0]) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Nearest point on the route to `p`, searching a window from the last known index (so loops and parallel roads don't jump). */
export function snap(route: ScoredRoute, p: LngLat, lastIdx: number) {
  const c = route.coords;
  const lo = Math.max(0, lastIdx - 5), hi = Math.min(c.length - 2, lastIdx + 400);
  let best = { idx: lastIdx, km: route.cumKm[lastIdx] ?? 0, offM: Infinity };
  for (let i = lo; i <= hi; i++) {
    const a = c[i], b = c[i + 1];
    // project onto segment a-b in a local flat frame
    const kx = Math.cos(a[1] * rad) * R * rad, ky = R * rad;
    const ax = 0, ay = 0, bx = (b[0] - a[0]) * kx, by = (b[1] - a[1]) * ky, px = (p[0] - a[0]) * kx, py = (p[1] - a[1]) * ky;
    const L2 = bx * bx + by * by;
    const t = L2 ? Math.max(0, Math.min(1, (px * bx + py * by) / L2)) : 0;
    const dx = px - (ax + t * bx), dy = py - (ay + t * by);
    const off = Math.hypot(dx, dy);
    if (off < best.offM) best = { idx: i, km: route.cumKm[i] + t * (route.cumKm[i + 1] - route.cumKm[i]), offM: off };
  }
  return best;
}

/** Point `km` along the route (for the simulated drive). */
export function pointAtKm(route: ScoredRoute, km: number): { p: LngLat; idx: number; bearing: number } {
  const ck = route.cumKm, c = route.coords;
  if (km <= 0) return { p: c[0], idx: 0, bearing: bearing(c[0], c[1] ?? c[0]) };
  let i = ck.findIndex((x) => x > km);
  if (i < 0) return { p: c[c.length - 1], idx: c.length - 1, bearing: 0 };
  i = Math.max(1, i);
  const f = (km - ck[i - 1]) / Math.max(1e-9, ck[i] - ck[i - 1]);
  const a = c[i - 1], b = c[i];
  return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], idx: i - 1, bearing: bearing(a, b) };
}
export function bearing(a: LngLat, b: LngLat) {
  const y = Math.sin((b[0] - a[0]) * rad) * Math.cos(b[1] * rad);
  const x = Math.cos(a[1] * rad) * Math.sin(b[1] * rad) - Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos((b[0] - a[0]) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

/** The rest of the route from `idx`, thinned to about one point per 150 m (sent back for re-scoring). */
export function remaining(route: ScoredRoute, idx: number, here: LngLat): LngLat[] {
  const out: LngLat[] = [here];
  let lastKm = route.cumKm[idx];
  for (let i = idx + 1; i < route.coords.length; i++) {
    if (route.cumKm[i] - lastKm >= 0.15 || i === route.coords.length - 1) { out.push(route.coords[i]); lastKm = route.cumKm[i]; }
  }
  return out.length > 1500 ? out.filter((_, k) => k % Math.ceil(out.length / 1500) === 0 || k === out.length - 1) : out;
}

/** Share of `a`'s points that lie within `tolM` of polyline `b` (sampled). Used to tell if two routes are the same road. */
export function overlap(a: LngLat[], b: LngLat[], tolM = 60) {
  if (!a.length || !b.length) return 0;
  const step = Math.max(1, Math.floor(a.length / 60));
  const bs = b.filter((_, k) => k % Math.max(1, Math.floor(b.length / 400)) === 0);
  let hit = 0, n = 0;
  for (let i = 0; i < a.length; i += step) { n++; if (bs.some((q) => distM(a[i], q) < tolM * 3)) hit++; }
  return hit / n;
}

export function fmtDist(m: number) {
  if (m < 950) return `${m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50} m`;
  return `${(m / 1000).toFixed(m < 9500 ? 1 : 0)} km`;
}
export function spokenDist(m: number) {
  if (m < 950) return `${m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50} metres`;
  const km = m / 1000;
  return km < 1.5 ? "1 kilometre" : `${km < 9.5 ? km.toFixed(1).replace(/\.0$/, "") : Math.round(km)} kilometres`;
}
export function fmtMin(min: number) {
  const m = Math.max(1, Math.round(min));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}
export const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export const KIND_LABEL: Record<Stretch["kind"], string> = { fog: "Fog", rain: "Heavy rain", storm: "Thunderstorm", smog: "Smog" };
export const KIND_COLOR: Record<Stretch["kind"], [number, number, number]> = { fog: [91, 91, 214], rain: [14, 116, 220], storm: [220, 38, 38], smog: [239, 108, 0] };
export function stretchTitle(s: Stretch) {
  if (s.kind === "fog") return s.level === "high" || s.level === "severe" ? "Dense fog" : s.level === "low" ? "Possible fog" : "Fog";
  return KIND_LABEL[s.kind];
}
export const ADVICE: Record<Stretch["kind"], string> = {
  fog: "Slow down, use low beams and fog lamps, and keep a much larger gap.",
  rain: "Slow down and keep a larger gap; watch for waterlogging.",
  storm: "Thunderstorm on the way. Slow down; consider waiting it out.",
  smog: "Keep windows up and set the air to recirculate.",
};
/** Stretches worth warning about while driving (smog only when the air is really bad). */
export const warnable = (s: Stretch) => (s.kind !== "smog" || s.level === "high" || s.level === "severe") && !(s.kind === "fog" && s.level === "low");
