// Precomputes the fallback scenario shown on /scenarios (same engine as the Step Functions workers).
// Run: npx tsx scripts/precompute.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { runScenario, aggregate } from "../backend/src/sim";

const fleets = [10, 20, 40, 80];
const seeds = 20;
const t0 = Date.now();
const runs = fleets.flatMap((vehicles) => Array.from({ length: seeds }, (_, s) => runScenario({ seed: s + 1, vehicles })));
const summary = { ...aggregate(runs), scenarioId: "precomputed", generatedAt: Date.now(), computeMs: Date.now() - t0 };
const rep = runScenario({ seed: 1, vehicles: 40 }, true);
mkdirSync("web/public/precomputed", { recursive: true });
writeFileSync("web/public/precomputed/summary.json", JSON.stringify(summary));
writeFileSync("web/public/precomputed/replay.json", JSON.stringify({ label: "SIMULATED", scenarioId: "precomputed", params: rep.params, cellIds: rep.cellIds, frames: rep.frames }));
for (const f of summary.fleets) {
  console.log(`${f.vehicles} cars | det ${f.with.detectionRate.mean} vs ${f.without.detectionRate.mean} | ttd ${f.with.timeToDetectMin.mean} | unwarned ${f.with.unwarnedLowVisMin.mean} vs ${f.without.unwarnedLowVisMin.mean} | maeFog ${f.with.mapMaeFog.mean} vs ${f.without.mapMaeFog.mean}`);
}
console.log(`runs=${runs.length} in ${Date.now() - t0} ms`);
