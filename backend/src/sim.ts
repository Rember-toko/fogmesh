// Scenario engine: synthetic fog/smog truth + simulated vehicles, run through the SAME fusion code as production.
// Everything here is SIMULATED. Metrics are only meaningful inside the simulation.
import { CellEvidence, EnvReading, FusedCell, Observation, emptyEvidence, fuse, readCell } from "./model.js";
import { ROUTES, RouteDef, pointAtKm } from "./corridor.js";
import { WARN_CONFIDENCE, WARN_SEVERITY } from "./warnings.js";

export interface ScenarioParams {
  seed: number;
  vehicles: number; // vehicles entering over the run
  durationMin: number;
  fogBanks: number;
  smogBase: number; // regional PM2.5 baseline (µg/m³) in the synthetic world
  reportRate: number; // probability a vehicle sends a camera/probe reading per tick
  routeId?: string;
}

export const DEFAULT_PARAMS: ScenarioParams = {
  seed: 1, vehicles: 40, durationMin: 120, fogBanks: 3, smogBase: 140, reportRate: 0.5, routeId: "r0",
};

export function rng(seed: number) {
  let a = seed >>> 0 || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    uni: (lo: number, hi: number) => lo + (hi - lo) * next(),
    normal: (sd = 1) => {
      const u = Math.max(1e-9, next()), v = next();
      return sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
  };
}

interface FogBank { center: number; halfWidth: number; density: number; start: number; grow: number; hold: number; fade: number }

export function makeWorld(p: ScenarioParams, route: RouteDef) {
  const r = rng(p.seed * 7919 + 17);
  const L = route.cells[route.cells.length - 1].km;
  const banks: FogBank[] = Array.from({ length: p.fogBanks }, () => ({
    center: r.uni(15, L - 15),
    halfWidth: r.uni(1.5, 4.5),
    density: r.uni(0.75, 0.95),
    start: r.uni(0, p.durationMin * 0.45),
    grow: r.uni(8, 20),
    hold: r.uni(25, 60),
    fade: r.uni(10, 20),
  }));
  const phase = r.uni(0, Math.PI * 2);
  const intensity = (b: FogBank, tMin: number) => {
    const x = tMin - b.start;
    if (x < 0) return 0;
    if (x < b.grow) return x / b.grow;
    if (x < b.grow + b.hold) return 1;
    if (x < b.grow + b.hold + b.fade) return 1 - (x - b.grow - b.hold) / b.fade;
    return 0;
  };
  const visTruth = (km: number, tMin: number) => {
    let v = 0.85;
    for (const b of banks) {
      const k = Math.exp(-(((km - b.center) / b.halfWidth) ** 2));
      v *= 1 - b.density * intensity(b, tMin) * k;
    }
    return v;
  };
  const pmTruth = (km: number, tMin: number) =>
    p.smogBase * (1 + 0.3 * Math.sin((2 * Math.PI * km) / 80 + phase)) * (1 + 0.1 * Math.sin((2 * Math.PI * tMin) / 240));
  /** When does the bank centre first drop below the low-visibility threshold (truth)? */
  const onset = (b: FogBank) => {
    for (let t = 0; t <= p.durationMin; t += 0.5) if (visTruth(b.center, t) < 0.45) return t;
    return null;
  };
  return { L, banks, visTruth, pmTruth, onset };
}

const idxToMeters = (idx: number) => 50 * Math.pow(10, idx * Math.log10(10000 / 50));

export interface ArmResult {
  banksFormed: number;
  banksDetected: number;
  timeToDetectMin: number[]; // per detected bank
  mapMae: number; // mean |fused visibility - truth| over all route cells and time
  mapMaeFog: number; // same, restricted to cells where truth visibility < 0.6 (fog-affected)
  unwarnedLowVisMin: number; // vehicle-minutes inside truth low-visibility at > 60 km/h
  lowVisMin: number; // all vehicle-minutes inside truth low-visibility
}

export interface Frame {
  t: number;
  cells: [number, number, number, number][]; // [routeCellIndex, severity(with), confidence(with), truthVis]
  veh: [number, number, number][]; // [lng, lat, warned(0/1)]
}

export interface RunResult {
  params: ScenarioParams;
  with: ArmResult;
  without: ArmResult;
  frames?: Frame[];
  cellIds?: string[];
}

const TICK_MIN = 0.5;

function runArm(p: ScenarioParams, route: RouteDef, useVehicles: boolean, record: boolean): { res: ArmResult; frames: Frame[] } {
  const world = makeWorld(p, route);
  const r = rng(p.seed * 104729 + 3); // same vehicle randomness in both arms
  const cells = route.cells;
  const evidence = new Map<string, CellEvidence>();
  const spacing = 15; // env sample spacing km
  const envAt = new Map<number, EnvReading>();
  const frames: Frame[] = [];
  const nowMs = (tMin: number) => tMin * 60_000;

  // Vehicles: a third already on the road, the rest enter over time
  type Veh = { km: number; speed: number; v0: number; enterAt: number; warned: boolean; id: string };
  const vehs: Veh[] = Array.from({ length: p.vehicles }, (_, i) => {
    const v0 = r.uni(75, 100);
    const already = i < p.vehicles / 3;
    return { km: already ? r.uni(0, world.L) : 0, speed: v0, v0, enterAt: already ? 0 : r.uni(0, p.durationMin * 0.8), warned: false, id: `sim-${i}` };
  });

  const bankDetected = new Map<number, number>();
  let maeSum = 0, maeN = 0, fogSum = 0, fogN = 0, unwarned = 0, lowVis = 0;

  const fusedCache = new Map<string, FusedCell>();
  const fusedAt = (cellIdx: number, tMin: number) => {
    const c = cells[cellIdx].cell;
    const key = `${c}`;
    let f = fusedCache.get(key);
    if (!f) {
      const sp = Math.round(cells[cellIdx].km / spacing);
      f = readCell(c, evidence.get(c), envAt.get(sp), nowMs(tMin));
      fusedCache.set(key, f);
    }
    return f;
  };
  const cellIndexAtKm = (km: number) => {
    let lo = 0, hi = cells.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cells[mid].km <= km) lo = mid; else hi = mid - 1; }
    return lo;
  };

  for (let t = 0; t <= p.durationMin; t += TICK_MIN) {
    fusedCache.clear();
    // Env feed every 15 sim-minutes: regional PM2.5 (good) + coarse visibility (misses patchy fog)
    if (t % 15 === 0) {
      for (let sp = 0; sp * spacing <= world.L + spacing; sp++) {
        const km = Math.min(world.L, sp * spacing);
        let visSum = 0, n = 0;
        for (let d = -15; d <= 15; d += 1) { visSum += world.visTruth(Math.min(world.L, Math.max(0, km + d)), t); n++; }
        const coarse = 0.85 - (0.85 - visSum / n) * 0.5;
        envAt.set(sp, {
          sp, pm25: Math.max(5, world.pmTruth(km, t) * (1 + r.normal(0.08))), rh: 88, visM: idxToMeters(coarse), tempC: 9,
          t: nowMs(t), fetchedAt: nowMs(t),
        });
      }
    }
    // Move vehicles, collect reports
    for (const v of vehs) {
      if (t < v.enterAt || v.km >= world.L) continue;
      const ci = cellIndexAtKm(v.km);
      const truth = world.visTruth(v.km, t);
      // Warning logic: look 5 km ahead on the shared map
      let warned = false;
      for (let j = ci; j < cells.length && cells[j].km - v.km <= 5; j++) {
        const f = fusedAt(j, t);
        if ((f.hazardType === "fog" || f.hazardType === "mixed") && f.severity >= WARN_SEVERITY && f.confidence >= WARN_CONFIDENCE) { warned = true; break; }
      }
      v.warned = warned;
      const inFog = truth < 0.45;
      if (inFog) {
        lowVis += TICK_MIN;
        if (v.speed > 60) unwarned += TICK_MIN;
      }
      // Driver behaviour: warned drivers slow before the bank; everyone slows once inside fog
      const target = warned ? 45 : inFog ? 55 : v.v0;
      v.speed += (target - v.speed) * (warned ? 0.8 : 0.5);
      v.km += (v.speed * TICK_MIN) / 60;

      if (useVehicles) {
        const reports: Observation["kind"][] = [];
        if (r.next() < p.reportRate) reports.push("sim_probe");
        if (inFog && r.next() < 0.15) reports.push("tap_fog");
        for (const kind of reports) {
          const cell = cells[ci].cell;
          const o: Observation = {
            id: `${v.id}-${t}-${kind}`, source: "sim", kind, lat: 0, lng: 0, cell,
            visibilityIdx: Math.min(1, Math.max(0, truth + r.normal(0.08))),
            ts: nowMs(t), receivedAt: nowMs(t), vehicleId: v.id, night: true,
          };
          evidence.set(cell, fuse(evidence.get(cell) ?? emptyEvidence(cell), o));
        }
      }
    }
    fusedCache.clear();
    // Detection + error metrics
    world.banks.forEach((b, i) => {
      if (bankDetected.has(i)) return;
      const ci = cellIndexAtKm(b.center);
      const f = fusedAt(ci, t);
      if ((f.hazardType === "fog" || f.hazardType === "mixed") && f.severity >= WARN_SEVERITY && f.confidence >= WARN_CONFIDENCE) bankDetected.set(i, t);
    });
    if (t % 5 === 0) {
      for (let i = 0; i < cells.length; i++) {
        const f = fusedAt(i, t);
        if (f.visibilityIdx == null) continue;
        const tv = world.visTruth(cells[i].km, t);
        const e = Math.abs(f.visibilityIdx - tv);
        maeSum += e; maeN++;
        if (tv < 0.6) { fogSum += e; fogN++; }
      }
    }
    if (record && t % 1 === 0) {
      const fc: Frame["cells"] = [];
      for (let i = 0; i < cells.length; i++) {
        const f = fusedAt(i, t);
        fc.push([i, +f.severity.toFixed(2), +f.confidence.toFixed(2), +world.visTruth(cells[i].km, t).toFixed(2)]);
      }
      const veh: Frame["veh"] = vehs.filter((v) => t >= v.enterAt && v.km < world.L).map((v) => {
        const [lng, lat] = pointAtKm(route, v.km);
        return [+lng.toFixed(5), +lat.toFixed(5), v.warned ? 1 : 0];
      });
      frames.push({ t, cells: fc, veh });
    }
  }

  const ttd: number[] = [];
  let formed = 0;
  world.banks.forEach((b, i) => {
    const on = world.onset(b);
    if (on == null) return;
    formed++;
    const d = bankDetected.get(i);
    if (d != null) ttd.push(Math.max(0, +(d - on).toFixed(1)));
  });
  return {
    res: {
      banksFormed: formed, banksDetected: ttd.length, timeToDetectMin: ttd,
      mapMae: +(maeSum / Math.max(1, maeN)).toFixed(4), mapMaeFog: +(fogSum / Math.max(1, fogN)).toFixed(4), unwarnedLowVisMin: +unwarned.toFixed(1), lowVisMin: +lowVis.toFixed(1),
    },
    frames,
  };
}

export function runScenario(params: Partial<ScenarioParams>, record = false): RunResult {
  const p = { ...DEFAULT_PARAMS, ...params };
  const route = ROUTES.find((x) => x.id === p.routeId) ?? ROUTES[0];
  const w = runArm(p, route, true, record);
  const wo = runArm(p, route, false, false);
  return {
    params: p, with: w.res, without: wo.res,
    ...(record ? { frames: w.frames, cellIds: route.cells.map((c) => c.cell) } : {}),
  };
}

// ---------------- Aggregation across seeds ----------------
const stats = (xs: number[]) => {
  if (!xs.length) return { mean: null, sd: null, p10: null, p90: null, n: 0 };
  const s = [...xs].sort((a, b) => a - b);
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, xs.length - 1));
  const q = (f: number) => s[Math.min(s.length - 1, Math.floor(f * (s.length - 1)))];
  return { mean: +mean.toFixed(3), sd: +sd.toFixed(3), p10: q(0.1), p90: q(0.9), n: xs.length };
};

export function aggregate(runs: RunResult[]) {
  const byFleet = new Map<number, RunResult[]>();
  for (const r of runs) byFleet.set(r.params.vehicles, [...(byFleet.get(r.params.vehicles) ?? []), r]);
  const arm = (rs: RunResult[], k: "with" | "without") => ({
    detectionRate: stats(rs.map((r) => (r[k].banksFormed ? r[k].banksDetected / r[k].banksFormed : 0))),
    timeToDetectMin: stats(rs.flatMap((r) => r[k].timeToDetectMin)),
    mapMae: stats(rs.map((r) => r[k].mapMae)),
    mapMaeFog: stats(rs.map((r) => r[k].mapMaeFog)),
    unwarnedLowVisMin: stats(rs.map((r) => r[k].unwarnedLowVisMin)),
  });
  return {
    label: "SIMULATED",
    seeds: [...new Set(runs.map((r) => r.params.seed))].length,
    fleets: [...byFleet.entries()].sort((a, b) => a[0] - b[0]).map(([vehicles, rs]) => ({
      vehicles, runs: rs.length, with: arm(rs, "with"), without: arm(rs, "without"),
    })),
  };
}
