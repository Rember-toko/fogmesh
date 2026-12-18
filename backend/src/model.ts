// Core domain model and the fusion / decay / confidence algorithm.
// Pure functions only: the same code runs in the live pipeline (Lambda) and in the scenario engine.

export type Source = "real" | "sim" | "env";
export type HazardType = "fog" | "smog" | "mixed" | "haze" | "clear" | "unknown";

/** Observation kinds a vehicle can contribute. Vehicles only observe visibility, never PM2.5. */
export type ObsKind = "tap_fog" | "tap_smog" | "tap_clear" | "camera" | "sim_probe";

export interface Observation {
  id: string;
  source: "real" | "sim";
  kind: ObsKind;
  lat: number;
  lng: number;
  cell: string;
  /** 0 = nothing visible, 1 = clear. Required for camera / sim_probe, derived for taps. */
  visibilityIdx?: number;
  /** ms epoch when the observation was made on the device */
  ts: number;
  /** ms epoch when the API accepted it */
  receivedAt: number;
  vehicleId: string;
  night?: boolean;
  /** real device tap made while the app was in demo-position mode (position simulated, report is real) */
  demoPosition?: boolean;
  scenario?: string;
}

/** Exponentially-decayed accumulator: estimate = s / w, evidence = w. Stored at reference time t. */
export interface Acc { s: number; w: number; t: number }

/** Per-cell vehicle evidence, split by source so the UI can filter real/sim at read time. */
export interface CellEvidence {
  cell: string;
  vis: Partial<Record<"real" | "sim", Acc>>;
  /** votes that the obstruction looks like smoke/smog rather than fog (from one-tap reports) */
  smogVote: Partial<Record<"real" | "sim", Acc>>;
  lastObsAt: number;
  ver: number;
}

/** Regional environmental reading for a sample point (Open-Meteo weather + air quality). */
export interface EnvReading {
  sp: number;
  pm25: number | null;
  rh: number | null;
  visM: number | null;
  tempC: number | null;
  t: number; // ms epoch of the feed's "current" time
  fetchedAt: number;
  stale?: boolean;
}

export const TAU_FOG_MS = 20 * 60_000; // vehicle visibility evidence half-life-ish (e-folding) ~20 min
export const TAU_SMOG_MS = 3 * 3600_000; // environmental PM2.5 stays relevant for hours
export const ENV_VIS_WEIGHT = 0.35; // model visibility is coarse: low weight vs. vehicles
export const CONF_SCALE = 1.5; // evidence needed for ~63% confidence

/** Weight of one observation. Camera is a relative proxy and is unreliable at night. */
export function obsWeight(o: Pick<Observation, "kind" | "night">): number {
  switch (o.kind) {
    case "tap_fog":
    case "tap_smog":
    case "tap_clear":
      return 1.0;
    case "camera":
      return o.night ? 0.1 : 0.3;
    case "sim_probe":
      return 0.3;
  }
}

/** Visibility index implied by an observation. */
export function obsVisibility(o: Pick<Observation, "kind" | "visibilityIdx">): number {
  if (o.kind === "tap_fog") return 0.15;
  if (o.kind === "tap_smog") return 0.4;
  if (o.kind === "tap_clear") return 0.95;
  return clamp01(o.visibilityIdx ?? 0.5);
}

export function decay(a: Acc | undefined, now: number, tau: number): Acc {
  if (!a) return { s: 0, w: 0, t: now };
  const dt = Math.max(0, now - a.t);
  const f = Math.exp(-dt / tau);
  return { s: a.s * f, w: a.w * f, t: now };
}

export function addTo(a: Acc | undefined, value: number, weight: number, at: number, tau: number): Acc {
  const d = decay(a, at, tau);
  return { s: d.s + value * weight, w: d.w + weight, t: at };
}

export function emptyEvidence(cell: string): CellEvidence {
  return { cell, vis: {}, smogVote: {}, lastObsAt: 0, ver: 0 };
}

/** Fold one observation into a cell's evidence (the "fuse" step). */
export function fuse(ev: CellEvidence, o: Observation): CellEvidence {
  const w = obsWeight(o);
  const v = obsVisibility(o);
  const at = Math.max(o.ts, ev.vis[o.source]?.t ?? 0);
  const next: CellEvidence = { ...ev, vis: { ...ev.vis }, smogVote: { ...ev.smogVote } };
  next.vis[o.source] = addTo(ev.vis[o.source], v, w, at, TAU_FOG_MS);
  if (o.kind === "tap_smog" || o.kind === "tap_fog") {
    next.smogVote[o.source] = addTo(ev.smogVote[o.source], o.kind === "tap_smog" ? 1 : 0, 1, at, TAU_FOG_MS);
  }
  next.lastObsAt = Math.max(ev.lastObsAt, o.ts);
  return next;
}

/** Env visibility (metres) -> index: 50 m => 0, 10 km => 1, log scale. */
export function visMetersToIdx(m: number): number {
  return clamp01(Math.log10(Math.max(m, 1) / 50) / Math.log10(10000 / 50));
}

export interface FusedCell {
  cell: string;
  visibilityIdx: number | null;
  visConfidence: number;
  pm25: number | null;
  pmConfidence: number;
  rh: number | null;
  hazardType: HazardType;
  severity: number; // 0..1
  confidence: number; // 0..1 overall (used for map opacity)
  sources: Source[];
  envStale: boolean;
}

export interface ReadOptions {
  include: Record<Source, boolean>;
}

export const ALL_SOURCES: ReadOptions = { include: { real: true, sim: true, env: true } };

/** Read-time fusion of vehicle evidence + regional env reading into a hazard view for one cell. */
export function readCell(cell: string, ev: CellEvidence | undefined, env: EnvReading | undefined, now: number, opt: ReadOptions = ALL_SOURCES): FusedCell {
  let s = 0, w = 0;
  const sources: Source[] = [];
  for (const src of ["real", "sim"] as const) {
    if (!opt.include[src] || !ev?.vis[src]) continue;
    const d = decay(ev.vis[src], now, TAU_FOG_MS);
    if (d.w < 0.02) continue;
    s += d.s; w += d.w; sources.push(src);
  }
  let pm25: number | null = null, pmConf = 0, rh: number | null = null, envStale = false;
  if (opt.include.env && env) {
    const age = Math.max(0, now - env.t);
    const f = Math.exp(-age / TAU_SMOG_MS);
    envStale = !!env.stale || age > 90 * 60_000;
    if (env.visM != null) {
      const ew = ENV_VIS_WEIGHT * f;
      s += visMetersToIdx(env.visM) * ew; w += ew;
    }
    if (env.pm25 != null) { pm25 = env.pm25; pmConf = f; }
    rh = env.rh;
    sources.push("env");
  }
  const visibilityIdx = w > 0 ? s / w : null;
  const visConfidence = 1 - Math.exp(-w / CONF_SCALE);

  let smogShare = 0;
  if (ev) {
    let vs = 0, vw = 0;
    for (const src of ["real", "sim"] as const) {
      if (!opt.include[src] || !ev.smogVote[src]) continue;
      const d = decay(ev.smogVote[src], now, TAU_FOG_MS);
      vs += d.s; vw += d.w;
    }
    smogShare = vw > 0.05 ? vs / vw : 0;
  }
  const { hazardType, severity } = classify(visibilityIdx, pm25, rh, smogShare);
  const confidence = Math.max(visConfidence, pm25 != null && hazardType === "smog" ? pmConf * 0.8 : 0);
  return { cell, visibilityIdx, visConfidence, pm25, pmConfidence: pmConf, rh, hazardType, severity, confidence, sources, envStale };
}

/**
 * Transparent rule-based hazard heuristic (NOT a validated classifier).
 * PM2.5 thresholds follow India's National AQI 24-h PM2.5 bands (Moderate 61-90, Poor 91-120, Very Poor 121-250).
 */
export function classify(vis: number | null, pm25: number | null, rh: number | null, smogShare = 0): { hazardType: HazardType; severity: number } {
  if (vis == null && pm25 == null) return { hazardType: "unknown", severity: 0 };
  const visRisk = vis == null ? 0 : clamp01((0.75 - vis) / 0.65); // 0.75+ => 0, 0.10 => 1
  const pmRisk = pm25 == null ? 0 : clamp01((pm25 - 60) / 190); // 60 => 0, 250 => 1
  const lowVis = vis != null && vis < 0.45;
  const veryPoorAir = pm25 != null && pm25 >= 121;
  const humid = rh != null && rh >= 85;
  let hazardType: HazardType;
  if (lowVis) {
    if (veryPoorAir && (humid || smogShare < 0.5)) hazardType = "mixed";
    else if (veryPoorAir || smogShare >= 0.6) hazardType = "smog";
    else hazardType = "fog";
  } else if (veryPoorAir) hazardType = "smog";
  else if ((vis != null && vis < 0.65) || (pm25 != null && pm25 >= 61)) hazardType = "haze";
  else hazardType = "clear";
  const severity = Math.max(visRisk, pmRisk * 0.75);
  return { hazardType, severity: +severity.toFixed(3) };
}

export function severityLevel(sev: number): "none" | "low" | "moderate" | "high" | "severe" {
  if (sev < 0.15) return "none";
  if (sev < 0.35) return "low";
  if (sev < 0.6) return "moderate";
  if (sev < 0.8) return "high";
  return "severe";
}

export function clamp01(x: number) {
  return Math.min(1, Math.max(0, x));
}
