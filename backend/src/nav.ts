// Weather-aware navigation for any trip in India.
//  1. Amazon Location Service (Routes v2) gives up to 3 live-traffic routes with turn-by-turn steps.
//  2. Each route is sampled every ~2 km; Open-Meteo weather + air quality is read for the hour you will actually pass
//     each sample (departure + live-traffic travel time), not "now at the start".
//  3. The FogMesh crowd map (driver taps, dashcams, simulated cars; DynamoDB) is overlaid cell by cell along the route.
//  4. Each route gets a weather-adjusted ETA (slower, safe speeds through fog / heavy rain) and a risk score; the
//     recommendation is the lowest cost for the driver's priority, with a plain reason.
// The rules are transparent heuristics, shown to the driver. They are not a measured accident model.
import { GeoRoutesClient, CalculateRoutesCommand } from "@aws-sdk/client-geo-routes";
import { GeoPlacesClient, SearchTextCommand, ReverseGeocodeCommand } from "@aws-sdk/client-geo-places";
import { latLngToCell } from "h3-js";
import { haversineKm } from "./corridor.js";
import { readCell, severityLevel, ALL_SOURCES, CellEvidence } from "./model.js";

const GEO_REGION = process.env.GEO_REGION ?? "ap-south-1";
let routesClient: GeoRoutesClient | null = null;
let placesClient: GeoPlacesClient | null = null;
const routes = () => (routesClient ??= new GeoRoutesClient({ region: GEO_REGION }));
const places = () => (placesClient ??= new GeoPlacesClient({ region: GEO_REGION }));

export type LngLat = [number, number];
export type Priority = "safety" | "time" | "health";
export type HazardKind = "fog" | "rain" | "storm" | "smog";
export type Level = "low" | "moderate" | "high" | "severe";

export interface NavStep {
  i: number; // index into coords where the manoeuvre happens
  type: string;
  icon: string; // depart | arrive | straight | left | right | slight-left | ... | uturn | roundabout
  text: string; // "Turn right onto Hosur Road"
  road: string | null;
  distanceM: number; // length of the stretch after this manoeuvre
  durationS: number;
}
export interface Stretch {
  kind: HazardKind;
  level: Level;
  fromKm: number;
  toKm: number;
  atMin: number; // minutes from departure when you reach it
  near: string | null; // road name
  source: "weather" | "crowd";
  detail: string; // "visibility 300 m" | "4 mm/h rain" | "PM2.5 160"
}
export interface ScoredRoute {
  id: string;
  label: string; // "via Outer Ring Road"
  distanceKm: number;
  trafficMin: number; // Amazon Location live-traffic duration
  weatherMin: number; // extra minutes at safe speeds through fog / heavy rain
  etaMin: number; // trafficMin + weatherMin
  riskScore: number; // fog / rain / storm risk, 0 = clear
  smogScore: number; // air-quality exposure
  cost: number; // what the priority minimises
  stretches: Stretch[];
  summary: string; // "Clear all the way" | "Fog for 2.1 km near Bellandur"
  coords: LngLat[];
  cumKm: number[];
  steps: NavStep[];
  tags: string[]; // "Recommended" | "Fastest" | "Least fog"
}
export interface NavResult {
  generatedAt: number;
  priority: Priority;
  recommended: string;
  why: string;
  routes: ScoredRoute[];
  current?: { riskScore: number; etaMin: number; stretches: Stretch[]; cost: number } | null;
  weather: { source: string; samples: number; fetchedAt: number };
  crowdCells: number;
}

// ---------- geometry ----------
function cumulative(coords: LngLat[]) {
  const out = [0];
  for (let i = 1; i < coords.length; i++) out.push(out[i - 1] + haversineKm(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]));
  return out;
}
const en = (names: any[] | undefined) => names?.find((n) => n.Language === "en")?.Value ?? names?.[0]?.Value ?? null;
function roadName(road: any): string | null {
  if (!road) return null;
  const n = en(road.RoadName);
  const num = road.RouteNumber?.[0]?.Value;
  if (n && num && !n.includes(num)) return `${n} (${num})`;
  return n ?? num ?? null;
}

// ---------- turn-by-turn text ----------
function dirOf(d: any): { word: string; icon: string } {
  const side = (d?.SteeringDirection ?? "Straight").toLowerCase(); // left | right | straight
  const intensity = d?.TurnIntensity; // Slight | Typical | Sharp
  if (side === "straight") return { word: "straight", icon: "straight" };
  if (intensity === "Slight") return { word: `slight ${side}`, icon: `slight-${side}` };
  if (intensity === "Sharp") return { word: `sharp ${side}`, icon: `sharp-${side}` };
  return { word: side, icon: side };
}
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

export function instruction(s: any): { text: string; icon: string; road: string | null } {
  const next = roadName(s.NextRoad) ?? roadName(s.CurrentRoad);
  const onto = next ? ` onto ${next}` : "";
  switch (s.Type) {
    case "Depart": return { text: next ? `Head out on ${next}` : "Start your trip", icon: "depart", road: next };
    case "Arrive": return { text: "You have arrived", icon: "arrive", road: null };
    case "Turn": { const d = dirOf(s.TurnStepDetails); return { text: `Turn ${d.word}${onto}`, icon: d.icon, road: next }; }
    case "Keep": { const d = dirOf(s.KeepStepDetails); return { text: `Keep ${d.word === "straight" ? "straight" : d.word.replace(/^(slight|sharp) /, "")}${onto}`, icon: d.word.includes("left") ? "slight-left" : d.word.includes("right") ? "slight-right" : "straight", road: next }; }
    case "Ramp": { const d = dirOf(s.RampStepDetails); return { text: `Take the ramp on the ${d.word.includes("left") ? "left" : "right"}${onto}`, icon: d.word.includes("left") ? "slight-left" : "slight-right", road: next }; }
    case "Exit": { const d = dirOf(s.ExitStepDetails); const n = s.ExitNumber?.[0]?.Value; return { text: `Take ${n ? `exit ${n}` : "the exit"}${onto}`, icon: d.word.includes("left") ? "slight-left" : "slight-right", road: next }; }
    case "EnterHighway": return { text: `Join ${next ?? "the highway"}`, icon: "straight", road: next };
    case "ContinueHighway": case "Continue": return { text: `Continue${next ? ` on ${next}` : " straight"}`, icon: "straight", road: next };
    case "UTurn": return { text: `Make a U-turn${onto}`, icon: "uturn", road: next };
    case "RoundaboutEnter": return { text: "Enter the roundabout", icon: "roundabout", road: next };
    case "RoundaboutExit": { const n = s.RoundaboutExitStepDetails?.RelativeExit; return { text: `At the roundabout, take the ${n ? ordinal(n) + " " : ""}exit${onto}`, icon: "roundabout", road: next }; }
    case "RoundaboutPass": return { text: `Go through the roundabout${onto}`, icon: "roundabout", road: next };
    default: return { text: next ? `Continue on ${next}` : "Continue", icon: "straight", road: next };
  }
}

// ---------- Amazon Location ----------
interface RawRoute { coords: LngLat[]; steps: NavStep[]; distanceKm: number; trafficMin: number; label: string; stepAtCoord: (i: number) => string | null }

async function calculate(from: LngLat, to: LngLat): Promise<RawRoute[]> {
  const res: any = await routes().send(new CalculateRoutesCommand({
    Origin: from, Destination: to, TravelMode: "Car", MaxAlternatives: 2,
    TravelStepType: "TurnByTurn", InstructionsMeasurementSystem: "Metric", LegGeometryFormat: "Simple",
    LegAdditionalFeatures: ["Summary"], DepartureTime: new Date().toISOString(), Languages: ["en"],
  } as any));
  return (res.Routes ?? []).map((r: any, k: number) => {
    const coords: LngLat[] = [];
    const steps: NavStep[] = [];
    for (const leg of r.Legs ?? []) {
      const base = coords.length ? coords.length - 1 : 0;
      const line: LngLat[] = leg.Geometry?.LineString ?? [];
      coords.push(...(coords.length ? line.slice(1) : line));
      for (const s of leg.VehicleLegDetails?.TravelSteps ?? []) {
        const t = instruction(s);
        steps.push({ i: base + (s.GeometryOffset ?? 0), type: s.Type, icon: t.icon, text: t.text, road: t.road, distanceM: s.Distance ?? 0, durationS: s.Duration ?? 0 });
      }
    }
    const labels = (r.MajorRoadLabels ?? []).map((l: any) => en(l.RoadName ? [l.RoadName] : undefined) ?? l.RouteNumber?.Value).filter(Boolean);
    const stepAtCoord = (i: number) => { let road: string | null = null; for (const s of steps) { if (s.i > i) break; road = s.road ?? road; } return road; };
    return {
      coords, steps, stepAtCoord,
      distanceKm: (r.Summary?.Distance ?? 0) / 1000, trafficMin: (r.Summary?.Duration ?? 0) / 60,
      label: labels.length ? `via ${labels.slice(0, 2).join(" and ")}` : `Route ${k + 1}`,
    };
  });
}

export async function searchPlaces(q: string, near: LngLat | null) {
  const res: any = await places().send(new SearchTextCommand({
    QueryText: q, MaxResults: 6, Language: "en",
    // SearchText needs a bias point; without the driver's position, bias to the middle of India and keep results in India.
    BiasPosition: near ?? [78.96, 22.59], ...(near ? {} : { Filter: { IncludeCountries: ["IND"] } }),
  } as any));
  return (res.ResultItems ?? []).filter((p: any) => p.Position).map((p: any) => ({
    id: p.PlaceId as string, title: p.Title as string, address: (p.Address?.Label as string | undefined)?.replace(`${p.Title}, `, "") ?? "",
    lng: +p.Position[0].toFixed(6), lat: +p.Position[1].toFixed(6),
  }));
}

export async function reverse(at: LngLat) {
  const res: any = await places().send(new ReverseGeocodeCommand({ QueryPosition: at, MaxResults: 1, Language: "en" } as any));
  const p = res.ResultItems?.[0];
  return p ? { title: p.Title as string, address: p.Address?.Label as string } : null;
}

// ---------- weather (Open-Meteo, CC BY 4.0) ----------
export interface Hourly { time: number[]; visM: (number | null)[]; rainMm: (number | null)[]; code: (number | null)[]; rh: (number | null)[]; spreadC: (number | null)[]; pm25: (number | null)[] }
const wxCache = new Map<string, { at: number; h: Hourly }>();
const WX_TTL = 10 * 60_000;
const keyOf = (p: LngLat) => `${p[1].toFixed(2)},${p[0].toFixed(2)}`; // ~1 km grid
const parseT = (s: string) => Date.parse(s.endsWith("Z") ? s : s + "Z");

async function getJson(url: string) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { "user-agent": "fogmesh-hackathon/1.0" } });
    if (!r.ok) throw new Error(`HTTP ${r.status} from ${new URL(url).host}`);
    const j = await r.json();
    return Array.isArray(j) ? j : [j];
  } finally { clearTimeout(t); }
}

async function weatherFor(points: LngLat[]): Promise<Map<string, Hourly>> {
  const now = Date.now();
  const out = new Map<string, Hourly>();
  const need: LngLat[] = [];
  for (const p of points) {
    const k = keyOf(p);
    const c = wxCache.get(k);
    if (c && now - c.at < WX_TTL) out.set(k, c.h);
    else if (!need.some((q) => keyOf(q) === k)) need.push(p);
  }
  for (let i = 0; i < need.length; i += 50) {
    const chunk = need.slice(i, i + 50);
    const lat = chunk.map((p) => p[1].toFixed(3)).join(","), lng = chunk.map((p) => p[0].toFixed(3)).join(",");
    const [wx, aq] = await Promise.all([
      getJson(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&hourly=visibility,precipitation,weather_code,relative_humidity_2m,temperature_2m,dew_point_2m&past_hours=1&forecast_hours=12&timezone=GMT`),
      getJson(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lng}&hourly=pm2_5&past_hours=1&forecast_hours=12&timezone=GMT`).catch(() => [] as any[]),
    ]);
    chunk.forEach((p, j) => {
      const h = wx[j]?.hourly ?? {}, q = aq[j]?.hourly ?? {};
      const time: number[] = (h.time ?? []).map(parseT);
      const qt: number[] = (q.time ?? []).map(parseT);
      const v = (a: any, n: number) => (typeof a?.[n] === "number" ? a[n] : null);
      const hourly: Hourly = {
        time, visM: time.map((_, n) => v(h.visibility, n)), rainMm: time.map((_, n) => v(h.precipitation, n)),
        code: time.map((_, n) => v(h.weather_code, n)), rh: time.map((_, n) => v(h.relative_humidity_2m, n)),
        spreadC: time.map((_, n) => (v(h.temperature_2m, n) != null && v(h.dew_point_2m, n) != null ? (h.temperature_2m[n] - h.dew_point_2m[n]) : null)),
        pm25: time.map((t) => { const k = qt.indexOf(t); return k >= 0 ? v(q.pm2_5, k) : null; }),
      };
      wxCache.set(keyOf(p), { at: now, h: hourly });
      out.set(keyOf(p), hourly);
    });
  }
  if (wxCache.size > 3000) for (const [k, c] of wxCache) if (now - c.at > WX_TTL) wxCache.delete(k);
  return out;
}

/** Value at time t, linearly interpolated between the two hours around it. */
function at(h: Hourly, field: keyof Omit<Hourly, "time">, t: number): number | null {
  const ts = h.time;
  if (!ts.length) return null;
  let i = ts.findIndex((x) => x > t);
  if (i <= 0) return (h[field] as (number | null)[])[i === 0 ? 0 : ts.length - 1];
  const a = (h[field] as (number | null)[])[i - 1], b = (h[field] as (number | null)[])[i];
  if (a == null || b == null) return a ?? b;
  const f = (t - ts[i - 1]) / (ts[i] - ts[i - 1]);
  return a + (b - a) * f;
}

// ---------- hazard rules (transparent heuristics) ----------
const LEVEL_RANK: Record<Level, number> = { low: 1, moderate: 2, high: 3, severe: 4 };
interface SampleHazard { kind: HazardKind; level: Level; detail: string; source: "weather" | "crowd"; safeKmh: number | null }

function weatherHazards(h: Hourly, t: number): SampleHazard[] {
  const out: SampleHazard[] = [];
  const vis = at(h, "visM", t), rain = at(h, "rainMm", t), code = at(h, "code", t), rh = at(h, "rh", t), spread = at(h, "spreadC", t), pm = at(h, "pm25", t);
  const fogCode = code != null && (Math.round(code) === 45 || Math.round(code) === 48);
  if (vis != null && vis < 1000) {
    const level: Level = vis < 150 ? "severe" : vis < 400 ? "high" : vis < 700 ? "moderate" : "low";
    out.push({ kind: "fog", level, detail: `visibility about ${Math.round(vis / 50) * 50} m`, source: "weather", safeKmh: vis < 150 ? 25 : vis < 400 ? 40 : vis < 700 ? 60 : null });
  } else if (fogCode || (rh != null && spread != null && rh >= 96 && spread <= 1)) {
    out.push({ kind: "fog", level: "low", detail: fogCode ? "fog in the forecast" : "air near saturation, fog likely", source: "weather", safeKmh: null });
  }
  if (code != null && code >= 95) out.push({ kind: "storm", level: "high", detail: "thunderstorm", source: "weather", safeKmh: 40 });
  else if (rain != null && rain >= 2.5) out.push({ kind: "rain", level: rain >= 7.5 ? "high" : "moderate", detail: `${rain.toFixed(1)} mm/h rain`, source: "weather", safeKmh: rain >= 7.5 ? 40 : 60 });
  if (pm != null && pm >= 90) out.push({ kind: "smog", level: pm >= 250 ? "severe" : pm >= 150 ? "high" : "moderate", detail: `PM2.5 about ${Math.round(pm)} µg/m³`, source: "weather", safeKmh: null });
  return out;
}

function crowdHazard(ev: CellEvidence, now: number): SampleHazard | null {
  const f = readCell(ev.cell, ev, undefined, now, ALL_SOURCES);
  if (!(f.hazardType === "fog" || f.hazardType === "mixed" || f.hazardType === "smog") || f.severity < 0.35 || f.confidence < 0.3) return null;
  const lv = severityLevel(f.severity);
  const level: Level = lv === "none" ? "low" : lv;
  const kind: HazardKind = f.hazardType === "smog" ? "smog" : "fog";
  const who = f.sources.includes("real") ? "drivers reported" : "simulated cars reported";
  return { kind, level, detail: `${who} ${kind} (${Math.round(f.confidence * 100)}% confidence)`, source: "crowd", safeKmh: kind === "fog" ? (LEVEL_RANK[level] >= 3 ? 30 : 50) : null };
}

const PENALTY: Record<HazardKind, Record<Level, number>> = { // risk points per km
  fog: { low: 0.3, moderate: 1.5, high: 3, severe: 5 },
  storm: { low: 1, moderate: 1.5, high: 2.5, severe: 4 },
  rain: { low: 0.2, moderate: 0.5, high: 1.2, severe: 2 },
  smog: { low: 0, moderate: 0.1, high: 0.25, severe: 0.5 },
};

// ---------- scoring ----------
export interface Track { coords: LngLat[]; cumKm: number[]; trafficMin: number; roadAt: (i: number) => string | null }

/** Samples along a track: ~every 2 km (more spacing on long trips), with the time you reach each one. */
function samplesOf(t: Track) {
  const total = t.cumKm[t.cumKm.length - 1] || 0.001;
  const step = Math.max(1.5, total / 40);
  const out: { i: number; km: number; p: LngLat; min: number }[] = [];
  let next = 0;
  for (let i = 0; i < t.coords.length; i++) {
    if (t.cumKm[i] + 1e-9 >= next || i === t.coords.length - 1) {
      out.push({ i, km: t.cumKm[i], p: t.coords[i], min: (t.cumKm[i] / total) * t.trafficMin });
      next = t.cumKm[i] + step;
    }
  }
  return out;
}

/** Cells along the track at both FogMesh resolutions (8: highway, 9: city), every ~150 m. */
function cellsAlong(t: Track): { cell: string; i: number }[] {
  const out: { cell: string; i: number }[] = [];
  const seen = new Set<string>();
  let next = 0;
  for (let i = 0; i < t.coords.length; i++) {
    if (t.cumKm[i] < next && i !== t.coords.length - 1) continue;
    next = t.cumKm[i] + 0.15;
    for (const res of [8, 9]) {
      const c = latLngToCell(t.coords[i][1], t.coords[i][0], res);
      if (!seen.has(c)) { seen.add(c); out.push({ cell: c, i }); }
    }
  }
  return out;
}

function score(t: Track, wx: Map<string, Hourly>, crowd: Map<string, CellEvidence>, departAt: number, priority: Priority, now: number) {
  const samples = samplesOf(t);
  const total = t.cumKm[t.cumKm.length - 1] || 0;
  const avgKmh = total / Math.max(1 / 60, t.trafficMin / 60);
  // per-sample hazards, each covering the km between its neighbours' midpoints
  type Cover = { from: number; to: number; min: number; i: number; hz: SampleHazard[] };
  const covers: Cover[] = samples.map((s, k) => {
    const from = k === 0 ? 0 : (samples[k - 1].km + s.km) / 2;
    const to = k === samples.length - 1 ? total : (s.km + samples[k + 1].km) / 2;
    const h = wx.get(keyOf(s.p));
    return { from, to, min: s.min, i: s.i, hz: h ? weatherHazards(h, departAt + s.min * 60_000) : [] };
  });
  // crowd evidence overrides the weather model where drivers have actually seen something
  for (const { cell, i } of cellsAlong(t)) {
    const ev = crowd.get(cell);
    if (!ev) continue;
    const hz = crowdHazard(ev, now);
    if (!hz) continue;
    const km = t.cumKm[i];
    const half = cell.length && cell[1] === "9" ? 0.2 : 0.45; // res 9 ≈ 0.35 km across, res 8 ≈ 0.9 km
    covers.push({ from: Math.max(0, km - half), to: Math.min(total, km + half), min: (km / (total || 1)) * t.trafficMin, i, hz: [hz] });
  }
  // merge into stretches per kind
  const stretches: Stretch[] = [];
  const kinds: HazardKind[] = ["fog", "storm", "rain", "smog"];
  for (const kind of kinds) {
    const segs = covers.flatMap((c) => c.hz.filter((h) => h.kind === kind).map((h) => ({ ...c, h }))).sort((a, b) => a.from - b.from);
    let cur: (Stretch & { rank: number }) | null = null;
    for (const s of segs) {
      if (cur && s.from <= cur.toKm + 0.3) {
        cur.toKm = Math.max(cur.toKm, s.to);
        if (LEVEL_RANK[s.h.level] > cur.rank || (s.h.source === "crowd" && cur.source !== "crowd")) {
          cur.rank = Math.max(cur.rank, LEVEL_RANK[s.h.level]); cur.level = s.h.level; cur.detail = s.h.detail; cur.source = s.h.source;
        }
      } else {
        if (cur) stretches.push(cur);
        cur = { kind, level: s.h.level, rank: LEVEL_RANK[s.h.level], fromKm: s.from, toKm: s.to, atMin: s.min, near: t.roadAt(s.i), source: s.h.source, detail: s.h.detail };
      }
    }
    if (cur) stretches.push(cur);
  }
  stretches.sort((a, b) => a.fromKm - b.fromKm);
  // weather-adjusted time: drive the hazard km at a safe speed if that is slower than the route's average
  let weatherMin = 0, risk = 0, smog = 0;
  for (const s of stretches) {
    const km = s.toKm - s.fromKm;
    if (s.kind === "smog") smog += km * PENALTY.smog[s.level]; else risk += km * PENALTY[s.kind][s.level];
    const hz = covers.find((c) => c.hz.some((h) => h.kind === s.kind && h.level === s.level))?.hz.find((h) => h.kind === s.kind);
    const safe = hz?.safeKmh;
    if (safe && safe < avgKmh) weatherMin += km * (60 / safe - 60 / avgKmh);
  }
  const etaMin = t.trafficMin + weatherMin;
  const cost = priority === "time" ? etaMin : priority === "safety" ? etaMin + 2 * risk + 0.2 * smog : etaMin + 1.5 * risk + 2 * smog;
  return {
    stretches: stretches.map(({ rank, ...s }: any) => ({ ...s, fromKm: +s.fromKm.toFixed(2), toKm: +s.toKm.toFixed(2), atMin: Math.round(s.atMin) })) as Stretch[],
    weatherMin: +weatherMin.toFixed(1), etaMin: +etaMin.toFixed(1), riskScore: +risk.toFixed(2), smogScore: +smog.toFixed(2), cost: +cost.toFixed(2),
  };
}

const KIND_WORD: Record<HazardKind, string> = { fog: "fog", rain: "heavy rain", storm: "a thunderstorm", smog: "smog" };
function summaryOf(stretches: Stretch[], totalKm: number) {
  const serious = stretches.filter((s) => s.kind !== "smog" || LEVEL_RANK[s.level] >= 3);
  if (!serious.length) return stretches.length ? `Clear roads · ${stretches[0].detail}` : "Clear all the way";
  const worst = [...serious].sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || (b.toKm - b.fromKm) - (a.toKm - a.fromKm))[0];
  const km = worst.toKm - worst.fromKm;
  const what = worst.kind === "fog" && LEVEL_RANK[worst.level] >= 3 ? "Dense fog" : KIND_WORD[worst.kind][0].toUpperCase() + KIND_WORD[worst.kind].slice(1);
  if (km >= 0.7 * totalKm) return `${what} most of the way`;
  // a long stretch spans many roads: naming the one it starts on would mislead
  return `${what} for ${km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(km < 10 ? 1 : 0)} km`}${worst.near && km < 15 ? ` on ${worst.near}` : ""}`;
}

export async function navigate(opts: {
  from: LngLat; to: LngLat; priority: Priority;
  current?: { coords: LngLat[]; remainingMin: number } | null;
  crowd: (cells: string[]) => Promise<Map<string, CellEvidence>>;
}): Promise<NavResult> {
  const now = Date.now();
  const raw = await calculate(opts.from, opts.to);
  if (!raw.length) throw Object.assign(new Error("No route found between these places"), { status: 404 });
  const tracks: Track[] = raw.map((r) => ({ coords: r.coords, cumKm: cumulative(r.coords), trafficMin: r.trafficMin, roadAt: r.stepAtCoord }));
  let cur: Track | null = null;
  if (opts.current && opts.current.coords.length >= 2) cur = { coords: opts.current.coords, cumKm: cumulative(opts.current.coords), trafficMin: opts.current.remainingMin, roadAt: () => null };
  const all = cur ? [...tracks, cur] : tracks;
  const pts = all.flatMap((t) => samplesOf(t).map((s) => s.p));
  const cellList = [...new Set(all.flatMap((t) => cellsAlong(t).map((c) => c.cell)))];
  const [wx, crowd] = await Promise.all([weatherFor(pts), opts.crowd(cellList).catch(() => new Map<string, CellEvidence>())]);
  const scored: ScoredRoute[] = raw.map((r, k) => {
    const s = score(tracks[k], wx, crowd, now, opts.priority, now);
    return {
      id: `r${k}`, label: r.label, distanceKm: +r.distanceKm.toFixed(1), trafficMin: +r.trafficMin.toFixed(1), ...s,
      summary: summaryOf(s.stretches, r.distanceKm), coords: r.coords.map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)] as LngLat),
      cumKm: tracks[k].cumKm.map((x) => +x.toFixed(3)), steps: r.steps, tags: [],
    };
  });
  // make labels unique ("via X" twice -> add the distance)
  for (const r of scored) if (scored.filter((o) => o.label === r.label).length > 1) r.label = `${r.label} · ${r.distanceKm} km`;
  const best = [...scored].sort((a, b) => a.cost - b.cost)[0];
  const fastest = [...scored].sort((a, b) => a.etaMin - b.etaMin)[0];
  const calmest = [...scored].sort((a, b) => a.riskScore - b.riskScore)[0];
  const cleanest = [...scored].sort((a, b) => a.smogScore - b.smogScore)[0];
  best.tags.push("Recommended");
  if (fastest.id !== best.id) fastest.tags.push("Fastest");
  if (calmest.id !== best.id && calmest.riskScore < best.riskScore - 0.5) calmest.tags.push("Least fog and rain");
  if (opts.priority === "health" && cleanest.id !== best.id && cleanest.smogScore < best.smogScore - 1) cleanest.tags.push("Cleanest air");
  scored.sort((a, b) => (a.id === best.id ? -1 : b.id === best.id ? 1 : a.cost - b.cost));
  const current = cur ? (() => { const s = score(cur, wx, crowd, now, opts.priority, now); return { riskScore: s.riskScore, etaMin: s.etaMin, stretches: s.stretches, cost: s.cost }; })() : null;
  return {
    generatedAt: now, priority: opts.priority, recommended: best.id, why: whyOf(best, fastest, opts.priority), routes: scored, current,
    weather: { source: "Open-Meteo forecast + air quality (CC BY 4.0), read for the time you pass each point", samples: pts.length, fetchedAt: now },
    crowdCells: crowd.size,
  };
}

function whyOf(best: ScoredRoute, fastest: ScoredRoute, priority: Priority) {
  const mins = (m: number) => `${Math.max(1, Math.round(m))} min`;
  const smog = best.stretches.filter((s) => s.kind === "smog").sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level])[0];
  const air = smog && LEVEL_RANK[smog.level] >= 3 ? ` Air is poor on the way (${smog.detail}): keep the windows up and air on recirculate.` : "";
  if (best.id === fastest.id) {
    if (!best.stretches.some((s) => s.kind !== "smog")) return `${best.label} is the quickest, with no fog or heavy rain expected when you'll be on it.${air}`;
    return `${best.label} is still the best choice: ${best.summary.toLowerCase()}, but the other routes are slower or worse. ${best.weatherMin >= 1 ? `Allow about ${mins(best.weatherMin)} extra for safe speeds.` : "Slow down in that stretch."}${air}`;
  }
  const extra = best.etaMin - fastest.etaMin;
  const what = priority === "health" ? "worse air" : fastest.summary.toLowerCase();
  return `${fastest.label} is quicker in traffic but has ${what}. ${best.label} avoids it${extra >= 0.5 ? `, for about ${mins(extra)} more` : " at no extra time"} once safe speeds through it are counted.${air}`;
}

/** Pure pieces exported for unit tests (backend/test/nav.test.ts). */
export const internals = { weatherHazards, score, cumulative, keyOf };
