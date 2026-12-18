// Step Functions tasks for the scenario engine (SIMULATED results only).
//  worker:    one (seed, fleet size) run -> small result (+ replay frames to S3 for the chosen run)
//  aggregate: all runs -> summary.json in S3 (mean / sd / p10 / p90 per fleet size, with vs without FogMesh)
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { runScenario, aggregate, RunResult, ScenarioParams } from "../sim.js";
import { updateScenario } from "../store.js";

const s3 = new S3Client({});
const BUCKET = process.env.RESULTS_BUCKET!;

const put = (key: string, body: unknown) => s3.send(new PutObjectCommand({
  Bucket: BUCKET, Key: key, Body: JSON.stringify(body), ContentType: "application/json", CacheControl: "public, max-age=300",
}));

export const worker = async (input: { scenarioId: string; record: boolean; params: ScenarioParams }) => {
  const t0 = Date.now();
  const res = runScenario(input.params, input.record);
  if (input.record && res.frames) {
    await put(`results/${input.scenarioId}/replay.json`, {
      label: "SIMULATED", scenarioId: input.scenarioId, params: res.params, cellIds: res.cellIds, frames: res.frames,
    });
  }
  const { frames, cellIds, ...small } = res;
  return { ...small, ms: Date.now() - t0 } as RunResult & { ms: number };
};

export const aggregateRuns = async (input: { scenarioId: string; results: (RunResult & { ms: number })[] }) => {
  const summary = {
    ...aggregate(input.results),
    scenarioId: input.scenarioId,
    generatedAt: Date.now(),
    computeMs: input.results.reduce((a, r) => a + r.ms, 0),
    metricsHelp: {
      detectionRate: "share of synthetic fog banks that reached warning level on the map before dissipating",
      timeToDetectMin: "sim-minutes from a bank's centre reaching low visibility to the map warning about it",
      mapMaeFog: "mean |map visibility - synthetic truth| in fog-affected cells (0-1 scale)",
      unwarnedLowVisMin: "vehicle-minutes spent in low visibility at > 60 km/h without a prior warning",
    },
  };
  await put(`results/${input.scenarioId}/summary.json`, summary);
  await updateScenario(input.scenarioId, { status: "SUCCEEDED", finishedAt: Date.now(), headline: summary.fleets.map((f) => ({
    vehicles: f.vehicles, detWith: f.with.detectionRate.mean, detWithout: f.without.detectionRate.mean,
    unwarnedWith: f.with.unwarnedLowVisMin.mean, unwarnedWithout: f.without.unwarnedLowVisMin.mean,
  })) });
  return { ok: true, key: `results/${input.scenarioId}/summary.json` };
};

export const markFailed = async (input: { scenarioId: string; error?: unknown }) => {
  await updateScenario(input.scenarioId, { status: "FAILED", finishedAt: Date.now(), error: JSON.stringify(input.error ?? "").slice(0, 500) });
  return { ok: false };
};
