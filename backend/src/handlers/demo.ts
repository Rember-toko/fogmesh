// Deterministic live demo: simulated vehicles (source=sim) drive into a synthetic fog bank on the Yamuna Expressway.
// Their observations go through the real pipeline (SQS -> fuse Lambda -> DynamoDB), so the live map, warnings and
// metrics react exactly as they would to real reports. Everything it sends is tagged source=sim.
import { SQSClient, SendMessageBatchCommand } from "@aws-sdk/client-sqs";
import { Logger } from "@aws-lambda-powertools/logger";
import { randomUUID } from "node:crypto";
import { routeById, regionById, pointAtKm, cellOf, DEFAULT_REGION } from "../corridor.js";
import { Observation } from "../model.js";
import { rng } from "../sim.js";
import * as store from "../store.js";
import { fuseAll, parseSources } from "../hazards.js";
import { warningsAhead } from "../warnings.js";

const sqs = new SQSClient({});
const logger = new Logger({ serviceName: "fogmesh-demo" });
const QUEUE_URL = process.env.QUEUE_URL!;

// Each region defines its own demo (route, fog bank position and width, vehicle spacing): see scripts/build-corridor.mjs.
export const DEMO = { ticks: 75, tickMs: 2000, vehicles: 10 };

export const handler = async (input: { seed?: number; region?: string }) => {
  const r = rng(input.seed ?? 7);
  const cfg = regionById(input.region ?? DEFAULT_REGION).demo;
  const route = routeById(cfg.routeId)!;
  const prefix = route.region === DEFAULT_REGION ? "demo" : `demo-${route.region.slice(0, 3)}`;
  const vehs = Array.from({ length: DEMO.vehicles }, (_, i) => ({ id: `${prefix}-${i}`, km: cfg.startKm + i * cfg.spacingKm + r.uni(-0.2, 0.2) * cfg.spacingKm }));
  const truth = (km: number, tick: number) => {
    const intensity = Math.min(1, tick / 15);
    return 0.85 * (1 - 0.9 * intensity * Math.exp(-(((km - cfg.fogKm) / cfg.halfWidthKm) ** 2)));
  };
  const started = Date.now();
  for (let tick = 0; tick < DEMO.ticks; tick++) {
    const t = Date.now();
    const obs: Observation[] = [];
    for (const v of vehs) {
      v.km += cfg.kmPerTick * r.uni(0.85, 1.15);
      if (v.km > cfg.wrapKm) v.km = cfg.startKm;
      const [lng, lat] = pointAtKm(route, v.km);
      const vis = truth(v.km, tick);
      const base = { source: "sim" as const, lat, lng, cell: cellOf(lat, lng), ts: t, receivedAt: t, vehicleId: v.id, night: true };
      if (r.next() < 0.6) obs.push({ ...base, id: randomUUID(), kind: "sim_probe", visibilityIdx: Math.max(0, Math.min(1, vis + r.normal(0.06))) });
      if (vis < 0.45 && r.next() < 0.25) obs.push({ ...base, id: randomUUID(), kind: "tap_fog" });
    }
    for (let i = 0; i < obs.length; i += 10) {
      await sqs.send(new SendMessageBatchCommand({ QueueUrl: QUEUE_URL, Entries: obs.slice(i, i + 10).map((o) => ({ Id: o.id, MessageBody: JSON.stringify(o) })) }));
    }
    await Promise.all(vehs.map((v) => {
      const [lng, lat] = pointAtKm(route, v.km);
      return store.putVehicle({ vehicleId: v.id, lat: +lat.toFixed(5), lng: +lng.toFixed(5), source: "sim", routeId: route.id, speedKmh: 90 });
    }));
    if (tick % 5 === 4) {
      const [ev, env] = await Promise.all([store.batchEvidence(route.cells.map((c) => c.cell)), store.allEnv()]);
      const fused = fuseAll(ev, env, Date.now(), parseSources(undefined));
      for (const v of vehs) {
        const [lng, lat] = pointAtKm(route, v.km);
        const { warnings } = warningsAhead(route, lat, lng, (c) => fused.get(c));
        for (const w of warnings) await store.putWarning(v.id, { hazardType: w.hazardType, level: w.level, distanceKm: w.distanceKm, cell: w.cell, routeId: route.id, source: "sim" });
      }
    }
    const wait = DEMO.tickMs - (Date.now() - t);
    if (wait > 0) await new Promise((res) => setTimeout(res, wait));
  }
  logger.info("demo finished", { ms: Date.now() - started });
  return { ok: true };
};
