// Weather-aware route optimiser (pure). Scores every route alternative for departures now .. +6 h by "driving"
// it through the hourly forecast: each cell is looked up at the time the car would actually reach it.
// Inputs: Open-Meteo hourly forecast per sample point, the live fused crowd map, and reported road hazards.
// Everything here is a transparent heuristic, not a validated model; the UI says so.
import { PROFILES, Profile, CELL_TO_SP, RouteDef, routesOf, DEFAULT_REGION } from "./corridor.js";
import { FusedCell, visMetersToIdx, clamp01 } from "./model.js";

export interface ForecastPoint {
  sp: number;
  time: number[]; // epoch ms, hourly
  visM: (number | null)[];
  rh: (number | null)[];
  dewC: (number | null)[];
  tempC: (number | null)[];
  windKmh: (number | null)[];
  pm25: (number | null)[];
}
export interface Forecast { fetchedAt: number; points: ForecastPoint[] }

export interface RoadHazard { id: string; kind: "pothole" | "obstacle" | "animal" | "vehicle"; cell: string; lat: number; lng: number; confidence: number; source: "real" | "sim"; t: number }

export const DEPARTURES_H = [0, 1, 2, 3, 4, 5, 6];
const CROWD_TAU_MIN = 20; // same e-folding time as fog evidence in the fusion model
const MODEL_WEIGHT = 0.6; // model visibility is coarse (≈ 10 km grid); trust it less than confirmed reports
const ROAD_HAZARD_MIN = 2; // penalty minutes per reported pothole/obstacle on the route
const FOG_SPEED_FACTOR = 0.5; // in dense fog drivers go about half their normal speed (highway 90 -> 45, city 30 -> 15)

export interface Hour { visM: number | null; rh: number | null; dewC: number | null; tempC: number | null; windKmh: number | null; pm25: number | null }

const EDGE_MS = 60 * 60_000; // tolerate up to 1 h beyond either end of the forecast window, no further

/** Linear interpolation of one forecast point at time t; null outside the forecast window (± 1 h). */
export function sampleAt(p: ForecastPoint | undefined, t: number): Hour | null {
  if (!p || !p.time.length) return null;
  if (t < p.time[0] - EDGE_MS || t > p.time[p.time.length - 1] + EDGE_MS) return null; // no stale or extrapolated data
  let i = p.time.findIndex((x) => x > t);
  if (i === -1) i = p.time.length - 1;
  const j = Math.max(0, i - 1);
  const span = p.time[i] - p.time[j];
  const f = span > 0 ? clamp01((t - p.time[j]) / span) : 0;
  const lerp = (a: (number | null)[]) => {
    const x = a[j], y = a[i];
    if (x == null) return y ?? null;
    if (y == null) return x;
    return x + (y - x) * f;
  };
  return { visM: lerp(p.visM), rh: lerp(p.rh), dewC: lerp(p.dewC), tempC: lerp(p.tempC), windKmh: lerp(p.windKmh), pm25: lerp(p.pm25) };
}

/**
 * Radiation-fog formation index 0..1 from the classic ingredients: near-saturated air (small dew-point spread,
 * high humidity), light wind, and night. A heuristic for "fog likely to form", not a forecast probability.
 */
export function fogFormation(h: Hour | null, t: number): number {
  if (!h || h.tempC == null || h.dewC == null) return 0;
  const spread = h.tempC - h.dewC;
  const sat = clamp01((3 - spread) / 3);
  const humid = h.rh == null ? 1 : clamp01((h.rh - 80) / 15);
  const calm = h.windKmh == null ? 1 : clamp01((12 - h.windKmh) / 10);
  const hourIst = (new Date(t).getUTCHours() + 5.5) % 24;
  const night = hourIst >= 19 || hourIst < 9 ? 1 : 0.5;
  return +(sat * humid * calm * night).toFixed(3);
}

/** Visibility risk 0..1 from forecast visibility (same curve as the hazard classifier). */
export const visRisk = (visM: number | null) => (visM == null ? 0 : clamp01((0.75 - visMetersToIdx(visM)) / 0.65));

export type Cause = "crowd fog" | "forecast fog" | "fog forming";

export interface RouteMetrics {
  routeId: string;
  name: string;
  departInH: number;
  distanceKm: number;
  baseMin: number;
  expectedMin: number; // base travel + slowdown in low visibility
  riskKm: number; // Σ risk·km
  lowVisKm: number; // km with risk ≥ 0.5
  worstVisM: number | null;
  fogFormationMax: number;
  crowdRiskKm: number; // part of riskKm coming from live reports
  exposure: number; // Σ PM2.5·minutes / 1000 (relative index, not a health outcome)
  peakPm25: number | null;
  veryPoorAirKm: number; // km at PM2.5 ≥ 121 (India AQI "Very Poor")
  roadHazards: number;
  worstStretch: { fromKm: number; toKm: number; cause: Cause } | null;
  confidence: number; // 0..1, how much of the score rests on data (forecast coverage + report confidence)
  cost: number;
}

const ANIMAL_VALID_MIN = 30; // an animal on the road is gone soon; potholes and obstacles last until their TTL

function routeMetrics(r: RouteDef, departInH: number, now: number, profile: Profile, fc: Forecast | null,
  crowd: (cell: string) => FusedCell | undefined, hazardsByCell: Map<string, RoadHazard[]>): RouteMetrics {
  const p = PROFILES[profile];
  const minPerKm = r.durationMin / r.distanceKm;
  // Each sample stands for the road halfway to its neighbours (samples are not evenly spaced).
  const n = r.cells.length;
  const seg = r.cells.map((c, i) => {
    const lo = i > 0 ? (r.cells[i - 1].km + c.km) / 2 : 0;
    const hi = i < n - 1 ? (c.km + r.cells[i + 1].km) / 2 : r.distanceKm;
    return Math.max(0, hi - lo);
  });
  const byPoint = new Map(fc?.points.map((x) => [x.sp, x]) ?? []);
  let risk = 0, crowdRisk = 0, lowVis = 0, expo = 0, veryPoor = 0, extraMin = 0, ffMax = 0, roadH = 0, conf = 0;
  let worstVis: number | null = null, peakPm: number | null = null;
  let run: { from: number; to: number; cause: Cause; sum: number } | null = null;
  let best: RouteMetrics["worstStretch"] = null, bestSum = 0;

  for (let ci = 0; ci < r.cells.length; ci++) {
    const { cell, km } = r.cells[ci];
    const kmPerCell = seg[ci];
    const arriveMin = departInH * 60 + km * minPerKm + extraMin; // fog slowdowns so far push later cells later
    const t = now + arriveMin * 60_000;
    const h = sampleAt(byPoint.get(CELL_TO_SP.get(cell) ?? 0), t);
    const ff = fogFormation(h, t);
    const modelRisk = MODEL_WEIGHT * Math.max(visRisk(h?.visM ?? null), 0.8 * ff);
    const f = crowd(cell);
    const live = f && (f.hazardType === "fog" || f.hazardType === "mixed" || (f.visibilityIdx != null && f.visibilityIdx < 0.45))
      ? f.severity * f.visConfidence * Math.exp(-arriveMin / CROWD_TAU_MIN) : 0;
    const cr = Math.max(modelRisk, live);
    risk += cr * kmPerCell;
    if (live >= modelRisk) crowdRisk += live * kmPerCell;
    if (cr >= 0.5) lowVis += kmPerCell;
    const slow = minPerKm * (1 / FOG_SPEED_FACTOR - 1); // extra minutes per km at full fog risk
    const segMin = kmPerCell * (minPerKm + cr * slow);
    extraMin += cr * kmPerCell * slow;
    ffMax = Math.max(ffMax, ff);
    if (h?.visM != null) worstVis = worstVis == null ? h.visM : Math.min(worstVis, h.visM);
    const pm = h?.pm25 ?? f?.pm25 ?? null;
    if (pm != null) {
      expo += (pm * segMin) / 1000; // µg/m³ × minutes spent in the segment
      peakPm = peakPm == null ? pm : Math.max(peakPm, pm);
      if (pm >= 121) veryPoor += kmPerCell;
    }
    for (const hz of hazardsByCell.get(cell) ?? []) {
      if (hz.kind === "animal" && t - hz.t > ANIMAL_VALID_MIN * 60_000) continue;
      roadH++;
    }
    conf += (h ? 0.6 : 0) + (f ? 0.4 * f.confidence : 0);

    // longest/most severe contiguous risky stretch, for the "why" text
    if (cr >= 0.35) {
      const cause: Cause = live >= modelRisk ? "crowd fog" : visRisk(h?.visM ?? null) >= 0.8 * ff ? "forecast fog" : "fog forming";
      if (!run) run = { from: km, to: km, cause, sum: 0 };
      run.to = km; run.sum += cr;
    } else if (run) {
      if (run.sum > bestSum) { bestSum = run.sum; best = { fromKm: Math.round(run.from), toKm: Math.round(run.to), cause: run.cause }; }
      run = null;
    }
  }
  if (run && run.sum > bestSum) best = { fromKm: Math.round(run.from), toKm: Math.round(run.to), cause: run.cause };

  const expectedMin = r.durationMin + extraMin;
  const cost = expectedMin + p.l1 * risk + p.l2 * expo + ROAD_HAZARD_MIN * roadH;
  return {
    routeId: r.id, name: r.name, departInH, distanceKm: r.distanceKm, baseMin: r.durationMin,
    expectedMin: Math.round(expectedMin), riskKm: +risk.toFixed(2), lowVisKm: +lowVis.toFixed(1),
    worstVisM: worstVis == null ? null : Math.round(worstVis), fogFormationMax: +ffMax.toFixed(2),
    crowdRiskKm: +crowdRisk.toFixed(2), exposure: +expo.toFixed(2), peakPm25: peakPm == null ? null : Math.round(peakPm),
    veryPoorAirKm: +veryPoor.toFixed(1), roadHazards: roadH, worstStretch: best,
    confidence: +clamp01(conf / Math.max(1, r.cells.length)).toFixed(2), cost: +cost.toFixed(1),
  };
}

export interface Optimisation {
  profile: Profile;
  generatedAt: number;
  forecastAt: number | null;
  now: RouteMetrics[]; // departing now, best first
  byDeparture: { departInH: number; best: string; costs: Record<string, number>; riskKm: Record<string, number> }[];
  bestNow: string;
  bestDeparture: { departInH: number; routeId: string; cost: number; savesMin: number; riskKmSaved: number };
  why: string;
}

export function optimise(profile: Profile, now: number, fc: Forecast | null, crowd: (cell: string) => FusedCell | undefined, hazards: RoadHazard[] = [], routes: RouteDef[] = routesOf(DEFAULT_REGION)): Optimisation {
  const hazardsByCell = new Map<string, RoadHazard[]>();
  for (const h of hazards) {
    if (h.confidence < 0.5 || h.kind === "vehicle") continue; // vehicles move on; they are not a road hazard
    hazardsByCell.set(h.cell, [...(hazardsByCell.get(h.cell) ?? []), h]);
  }
  const grid = DEPARTURES_H.map((d) => routes.map((r) => routeMetrics(r, d, now, profile, fc, crowd, hazardsByCell)));
  const nowList = [...grid[0]].sort((a, b) => a.cost - b.cost);
  const byDeparture = grid.map((list, i) => {
    const b = [...list].sort((a, c) => a.cost - c.cost)[0];
    return {
      departInH: DEPARTURES_H[i], best: b.routeId,
      costs: Object.fromEntries(list.map((m) => [m.routeId, m.cost])),
      riskKm: Object.fromEntries(list.map((m) => [m.routeId, m.riskKm])),
    };
  });
  const all = grid.flat();
  const bestAll = all.reduce((a, b) => (b.cost + b.departInH * 0.01 < a.cost + a.departInH * 0.01 ? b : a));
  const top = nowList[0];
  return {
    profile, generatedAt: now, forecastAt: fc?.fetchedAt ?? null, now: nowList,
    byDeparture, bestNow: top.routeId,
    bestDeparture: {
      departInH: bestAll.departInH, routeId: bestAll.routeId, cost: bestAll.cost,
      savesMin: +(top.cost - bestAll.cost).toFixed(1), riskKmSaved: +(top.riskKm - bestAll.riskKm).toFixed(2),
    },
    why: explain(nowList),
  };
}

const causeText = { "crowd fog": "drivers report fog", "forecast fog": "forecast low visibility", "fog forming": "fog likely to form" };

/** One-line reason for the recommendation, comparing the winner with the runner-up. */
export function explain(list: RouteMetrics[]): string {
  const [a, b] = list;
  if (!b) return `${a.name} is the only route.`;
  const parts: string[] = [];
  const at = (w: { fromKm: number; toKm: number }) => (w.fromKm === w.toKm ? `near km ${w.fromKm}` : `km ${w.fromKm}–${w.toKm}`);
  if (b.worstStretch && b.riskKm - a.riskKm > 0.3) parts.push(`${causeText[b.worstStretch.cause]} on ${b.name} ${at(b.worstStretch)}`);
  else if (b.riskKm - a.riskKm > 0.05) parts.push(`less fog than ${b.name} (${a.riskKm.toFixed(1)} vs ${b.riskKm.toFixed(1)} km at risk)`);
  if (b.exposure - a.exposure > 0.5) parts.push(`${Math.round((1 - a.exposure / b.exposure) * 100)}% less smog exposure`);
  if (b.roadHazards > a.roadHazards) parts.push(`${b.roadHazards - a.roadHazards} more road hazard${b.roadHazards - a.roadHazards > 1 ? "s" : ""} reported on ${b.name}`);
  if (a.expectedMin < b.expectedMin - 2) parts.push(`${b.expectedMin - a.expectedMin} min faster`);
  else if (parts.length && a.expectedMin > b.expectedMin + 1) parts.push(`worth ${a.expectedMin - b.expectedMin} extra min`);
  if (!parts.length) return `${a.name}: the best balance of time, fog and smog right now.`;
  return `${a.name}: ${parts.join("; ")}.`;
}
