// Builds the live hazard map: stored vehicle evidence + regional env readings, fused at read time.
import { cellToLatLng } from "h3-js";
import { CellEvidence, EnvReading, FusedCell, ReadOptions, Source, readCell } from "./model.js";
import { CORRIDOR_CELLS, envWeights, regionOfCell } from "./corridor.js";

const CELLS_BY_REGION = new Map<string, string[]>();
const CELL_POS = new Map<string, [number, number]>();
for (const [c] of CORRIDOR_CELLS) {
  const [lat, lng] = cellToLatLng(c);
  CELL_POS.set(c, [lat, lng]);
  const r = regionOfCell(c, lat, lng);
  (CELLS_BY_REGION.get(r) ?? CELLS_BY_REGION.set(r, []).get(r)!).push(c);
}
const posOf = (c: string) => CELL_POS.get(c) ?? cellToLatLng(c);

/** Weighted blend of sample-point readings (inverse distance, 3 nearest) so small hexes show a smooth field. */
function blendEnv(env: Map<number, EnvReading>, w: [number, number][]): EnvReading | undefined {
  if (w.length === 1) return env.get(w[0][0]);
  const rs = w.map(([sp, wt]) => [env.get(sp), wt] as const).filter(([r]) => r) as [EnvReading, number][];
  if (!rs.length) return undefined;
  const avg = (k: "pm25" | "rh" | "visM" | "tempC") => {
    let s = 0, t = 0;
    for (const [r, wt] of rs) if (r[k] != null) { s += (r[k] as number) * wt; t += wt; }
    return t ? s / t : null;
  };
  const top = rs.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  return { sp: top.sp, pm25: avg("pm25"), rh: avg("rh"), visM: avg("visM"), tempC: avg("tempC"), t: Math.min(...rs.map(([r]) => r.t)), fetchedAt: top.fetchedAt, stale: rs.some(([r]) => r.stale) };
}

/** Fuse every display cell of a region (or of all regions) with stored evidence and the weather/air feed. */
export function fuseAll(evidence: Map<string, CellEvidence>, env: Map<number, EnvReading>, now: number, opt: ReadOptions, region?: string) {
  const out = new Map<string, FusedCell>();
  const cells = new Set<string>(region ? CELLS_BY_REGION.get(region) ?? [] : CORRIDOR_CELLS.map((c) => c[0]));
  for (const c of evidence.keys()) {
    if (cells.has(c)) continue;
    const [lat, lng] = posOf(c);
    if (!region || regionOfCell(c, lat, lng) === region) cells.add(c);
  }
  for (const c of cells) {
    const [lat, lng] = posOf(c);
    out.set(c, readCell(c, evidence.get(c), blendEnv(env, envWeights(c, lat, lng)), now, opt));
  }
  return out;
}

export function parseSources(q: Record<string, string | undefined> | undefined): ReadOptions {
  const on = (k: Source) => (q?.[k] == null ? true : q[k] !== "0" && q[k] !== "false");
  return { include: { real: on("real"), sim: on("sim"), env: on("env") } };
}

const TYPE_CODE: Record<string, number> = { unknown: 0, clear: 1, haze: 2, fog: 3, smog: 4, mixed: 5 };
const SRC_BIT: Record<Source, number> = { real: 1, sim: 2, env: 4 };

/** Compact wire format: [cell, severity, confidence, typeCode, visibilityIdx|-1, pm25|-1, sourceMask, envStale] */
export function toWire(f: FusedCell) {
  return [
    f.cell, +f.severity.toFixed(3), +f.confidence.toFixed(3), TYPE_CODE[f.hazardType],
    f.visibilityIdx == null ? -1 : +f.visibilityIdx.toFixed(3), f.pm25 == null ? -1 : Math.round(f.pm25),
    f.sources.reduce((m, s) => m | SRC_BIT[s], 0), f.envStale ? 1 : 0,
  ];
}
