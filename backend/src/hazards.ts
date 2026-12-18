// Builds the live hazard map: stored vehicle evidence + regional env readings, fused at read time.
import { cellToLatLng } from "h3-js";
import { CellEvidence, EnvReading, FusedCell, ReadOptions, Source, readCell } from "./model.js";
import { CORRIDOR_CELLS, samplePointFor } from "./corridor.js";

export function fuseAll(evidence: Map<string, CellEvidence>, env: Map<number, EnvReading>, now: number, opt: ReadOptions) {
  const out = new Map<string, FusedCell>();
  const cells = new Set<string>(CORRIDOR_CELLS.map((c) => c[0]));
  for (const c of evidence.keys()) cells.add(c);
  for (const c of cells) {
    const [lat, lng] = cellToLatLng(c);
    const sp = samplePointFor(c, lat, lng); // O(1) for corridor cells, geometric search otherwise
    out.set(c, readCell(c, evidence.get(c), env.get(sp), now, opt));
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
