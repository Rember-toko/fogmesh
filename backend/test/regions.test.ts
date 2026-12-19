import { describe, it, expect } from "vitest";
import { getResolution, cellToLatLng } from "h3-js";
import { REGIONS, cellOf, regionAt, regionOfCell, routesOf, tripOf, routeById, envWeights, pointAtKm, regionById } from "../src/corridor.js";
import { fuseAll, parseSources } from "../src/hazards.js";
import { optimise } from "../src/optimiser.js";
import { warningsAhead } from "../src/warnings.js";
import { EnvReading } from "../src/model.js";

const NOW = Date.UTC(2026, 11, 19, 0, 30); // 06:00 IST
const blr = regionById("bangalore");

describe("regions", () => {
  it("has Delhi-Agra and Bengaluru, each with trips whose routes exist", () => {
    expect(REGIONS.map((r) => r.id)).toEqual(["delhi-agra", "bangalore"]);
    for (const r of REGIONS) for (const t of r.trips) {
      expect(t.routeIds.length).toBeGreaterThanOrEqual(3);
      for (const id of t.routeIds) expect(routeById(id)?.region).toBe(r.id);
    }
  });

  it("uses small res-9 hexes in Bengaluru and res-8 on the highway", () => {
    expect(getResolution(cellOf(12.9716, 77.5946))).toBe(9);
    expect(getResolution(cellOf(27.9, 77.7))).toBe(8);
    expect(regionAt(12.9716, 77.5946).id).toBe("bangalore");
  });

  it("returns only the requested region's cells", () => {
    const env = new Map<number, EnvReading>();
    const b = fuseAll(new Map(), env, NOW, parseSources(undefined), "bangalore");
    const d = fuseAll(new Map(), env, NOW, parseSources(undefined), "delhi-agra");
    expect(b.size).toBe(blr.cellCount);
    for (const c of b.keys()) { const [la, ln] = cellToLatLng(c); expect(regionOfCell(c, la, ln)).toBe("bangalore"); }
    for (const c of d.keys()) expect(b.has(c)).toBe(false);
  });

  it("blends the 3 nearest weather points in Bengaluru so neighbouring small hexes differ smoothly", () => {
    const c = cellOf(12.97, 77.6);
    const [la, ln] = cellToLatLng(c);
    const w = envWeights(c, la, ln);
    expect(w).toHaveLength(3);
    expect(w.reduce((a, [, x]) => a + x, 0)).toBeCloseTo(1, 6);
    const env = new Map<number, EnvReading>(blr.samplePoints.map((sp, i) => [sp, { sp, pm25: 40 + i * 10, rh: 80, visM: 10000, tempC: 18, t: NOW, fetchedAt: NOW }]));
    const f = fuseAll(new Map(), env, NOW, parseSources(undefined), "bangalore").get(c)!;
    const pms = w.map(([sp]) => env.get(sp)!.pm25!);
    expect(f.pm25!).toBeGreaterThanOrEqual(Math.min(...pms) - 1e-6);
    expect(f.pm25!).toBeLessThanOrEqual(Math.max(...pms) + 1e-6);
  });

  it("optimises one trip at a time", () => {
    for (const t of blr.trips) {
      const o = optimise("safety", NOW, null, () => undefined, [], routesOf("bangalore", t.id));
      expect(o.now.map((m) => m.routeId).sort()).toEqual([...t.routeIds].sort());
    }
    expect(tripOf("bangalore", "nope").id).toBe(blr.trips[0].id);
  });

  it("warns only 5 km ahead on Bengaluru city roads", () => {
    const route = routeById(blr.demo.routeId)!;
    const [lng, lat] = pointAtKm(route, 2);
    const fog = (cell: string) => ({ cell, severity: 0.9, confidence: 0.9, visConfidence: 0.9, hazardType: "fog", visibilityIdx: 0.1, pm25: null, sources: ["sim"], envStale: false } as any);
    const res = warningsAhead(route, lat, lng, fog);
    expect(res.warnings.length).toBeGreaterThan(0);
    for (const w of res.warnings) expect(w.distanceKm).toBeLessThanOrEqual(5.01);
  });

  it("places the Bengaluru demo fog bank within reach of the demo cars", () => {
    const d = blr.demo;
    const lastStart = d.startKm + 9 * d.spacingKm;
    expect(lastStart + 75 * d.kmPerTick * 0.85).toBeGreaterThan(d.fogKm - d.halfWidthKm);
    expect(d.fogKm + d.halfWidthKm).toBeLessThan(routeById(d.routeId)!.distanceKm);
  });
});
