import { describe, it, expect } from "vitest";
import { runScenario, aggregate } from "../src/sim.js";

describe("scenario engine", () => {
  it("is deterministic per seed", () => {
    const a = runScenario({ seed: 3, vehicles: 20 });
    const b = runScenario({ seed: 3, vehicles: 20 });
    expect(a).toEqual(b);
  });
  it("with FogMesh detects more fog banks than env-only", () => {
    const runs = [1, 2, 3, 4, 5, 6].map((seed) => runScenario({ seed, vehicles: 40 }));
    const agg = aggregate(runs);
    const f = agg.fleets[0];
    const m = (a: any) => ({ det: a.detectionRate.mean, ttd: a.timeToDetectMin.mean, mae: a.mapMae.mean, maeFog: a.mapMaeFog.mean, unwarned: a.unwarnedLowVisMin.mean });
    console.log("with", m(f.with), "without", m(f.without));
    expect(f.with.detectionRate.mean!).toBeGreaterThan(f.without.detectionRate.mean!);
    expect(f.with.mapMaeFog.mean!).toBeLessThan(f.without.mapMaeFog.mean!);
  });
});
