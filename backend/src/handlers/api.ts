// HTTP API (API Gateway v2, payload 2.0) — single Lambda with a tiny router. All routes live under /api.
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { Logger } from "@aws-lambda-powertools/logger";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import { SQSClient, SendMessageBatchCommand, GetQueueAttributesCommand } from "@aws-sdk/client-sqs";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { LambdaClient, InvokeCommand } from "@aws-sdk/client-lambda";
import { Observation, ObsKind } from "../model.js";
import { cellOf, Profile, PROFILES, REGIONS, regionById, routeById, routesOf, tripOf, DEFAULT_REGION } from "../corridor.js";
import { warningsAhead, lookaheadFor } from "../warnings.js";
import { advise } from "../advisory.js";
import { fuseAll, parseSources, toWire } from "../hazards.js";
import { DEFAULT_PARAMS } from "../sim.js";
import * as store from "../store.js";
import { optimise, RoadHazard } from "../optimiser.js";
import { navigate, searchPlaces, reverse, LngLat, Priority } from "../nav.js";

const logger = new Logger({ serviceName: "fogmesh-api" });
const metrics = new Metrics({ namespace: "FogMesh", serviceName: "api" });
const sqs = new SQSClient({});
const sfn = new SFNClient({});
const lambda = new LambdaClient({});

const QUEUE_URL = process.env.QUEUE_URL!;
const STATE_MACHINE_ARN = process.env.STATE_MACHINE_ARN!;
const DEMO_FUNCTION = process.env.DEMO_FUNCTION!;

class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const json = (status: number, body: unknown, cacheSec = 0): APIGatewayProxyResultV2 => ({
  statusCode: status,
  headers: { "content-type": "application/json", "cache-control": cacheSec ? `public, max-age=${cacheSec}` : "no-store" },
  body: JSON.stringify(body),
});

const KINDS: ObsKind[] = ["tap_fog", "tap_smog", "tap_clear", "camera", "sim_probe"];
const num = (v: unknown, lo: number, hi: number, name: string) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi) throw new HttpError(400, `${name} must be a number in [${lo}, ${hi}]`);
  return v;
};
const id = (v: unknown, name: string) => {
  if (typeof v !== "string" || !/^[A-Za-z0-9_-]{3,64}$/.test(v)) throw new HttpError(400, `${name} must match [A-Za-z0-9_-]{3,64}`);
  return v;
};

function parseBody(e: APIGatewayProxyEventV2): any {
  if (!e.body) return {};
  try {
    return JSON.parse(e.isBase64Encoded ? Buffer.from(e.body, "base64").toString() : e.body);
  } catch {
    throw new HttpError(400, "body must be JSON");
  }
}

function toObservation(raw: any, receivedAt: number): Observation {
  const source = raw.source === "sim" ? "sim" : "real";
  const kind = raw.kind as ObsKind;
  if (!KINDS.includes(kind)) throw new HttpError(400, `kind must be one of ${KINDS.join(", ")}`);
  if (kind === "sim_probe" && source !== "sim") throw new HttpError(400, "sim_probe is only valid for source=sim");
  const lat = num(raw.lat, 5, 40, "lat"), lng = num(raw.lng, 65, 100, "lng");
  const ts = raw.ts == null ? receivedAt : num(raw.ts, receivedAt - 3600_000, receivedAt + 60_000, "ts");
  const o: Observation = {
    id: randomUUID(), source, kind, lat: +lat.toFixed(4), lng: +lng.toFixed(4), cell: cellOf(lat, lng), ts, receivedAt,
    vehicleId: id(raw.vehicleId, "vehicleId"), night: !!raw.night, demoPosition: raw.demoPosition === true || undefined,
  };
  if (kind === "camera" || kind === "sim_probe") o.visibilityIdx = num(raw.visibilityIdx, 0, 1, "visibilityIdx");
  return o;
}

/** Region from ?region= (defaults to Delhi-Agra so older clients keep working). */
const regionParam = (q: Record<string, string | undefined> | undefined) => regionById(q?.region ?? DEFAULT_REGION);
/** True when the caller filtered the evidence sources (real / sim / env). */
const filtered = (q: Record<string, string | undefined>) => q.real != null || q.sim != null || q.env != null;

// Micro-cache: one DynamoDB snapshot of evidence + env per warm Lambda per second, shared by every endpoint and
// every client polling in that second (hazards, routes, optimiser, advisory, positions). Adds at most 1 s of staleness.
const SNAP_MS = Number(process.env.SNAPSHOT_MS ?? 1000);
const readSnap = () => Promise.all([store.allEvidence(), store.allEnv()]);
let snap: { t: number; p: ReturnType<typeof readSnap> } | null = null;
export const snapStats = { hits: 0, misses: 0 };
function snapshot() {
  const now = Date.now();
  if (snap && now - snap.t < SNAP_MS) { snapStats.hits++; return snap.p; }
  snapStats.misses++;
  const p = readSnap();
  snap = { t: now, p };
  p.catch(() => { if (snap?.p === p) snap = null; }); // never cache a failure
  return p;
}
/** Drop the snapshot after a write from this instance, so its own reports show up at once. */
export const invalidateSnapshot = () => { snap = null; };

async function loadFused(q: Record<string, string | undefined> | undefined, region?: string) {
  const [ev, env] = await snapshot();
  return fuseAll(ev, env, Date.now(), parseSources(q), region);
}

/** Score one trip's routes; the unfiltered view also records when the recommendation changes. */
async function optimiseTrip(q: Record<string, string | undefined>, region: string, trip: string, profile: Profile) {
  const [fused, fc, hz] = await Promise.all([loadFused(q, region), store.getForecast(), store.roadHazards()]);
  const now = Date.now();
  const o = optimise(profile, now, fc, (c) => fused.get(c), hz, routesOf(region, trip));
  const key = `${region}:${trip}:${profile}`;
  const change = filtered(q) ? null : await store.noteRecommendation(key, o.bestNow, o.why, now);
  if (change) metrics.addMetric("RecommendationChanged", MetricUnit.Count, 1);
  const changes = (await store.recommendationChanges()).filter((c: any) => c.profile === key);
  return { o, changes };
}

const navCache = new Map<string, { at: number; body: unknown }>();
const placeCache = new Map<string, unknown[]>();

type Handler = (e: APIGatewayProxyEventV2, p: Record<string, string>) => Promise<APIGatewayProxyResultV2>;

const routes: [string, RegExp, Handler][] = [
  ["GET", /^\/api\/health$/, async () => {
    const [feed, q] = await Promise.all([
      store.getFeedStatus(),
      sqs.send(new GetQueueAttributesCommand({ QueueUrl: QUEUE_URL, AttributeNames: ["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible"] })),
    ]);
    return json(200, {
      ok: true, now: Date.now(), region: process.env.AWS_REGION,
      feed: feed ? { ok: feed.ok, lastOk: feed.lastOk, lastError: feed.lastError, points: feed.points } : null,
      queue: { visible: +(q.Attributes?.ApproximateNumberOfMessages ?? 0), inFlight: +(q.Attributes?.ApproximateNumberOfMessagesNotVisible ?? 0) },
      // shared-snapshot micro-cache on this warm instance: how many reads were served without touching DynamoDB
      cache: { snapshotHits: snapStats.hits, snapshotMisses: snapStats.misses, windowMs: SNAP_MS },
    });
  }],

  // ---- Navigation (any trip in India): Amazon Location routes + places, scored with live weather and the crowd map ----
  ["POST", /^\/api\/navigate$/, async (e) => {
    const b = parseBody(e);
    const pt = (v: any, name: string): LngLat => {
      if (!Array.isArray(v) || v.length !== 2) throw new HttpError(400, `${name} must be [lng, lat]`);
      return [num(v[0], 65, 100, `${name}[0] (lng)`), num(v[1], 5, 40, `${name}[1] (lat)`)];
    };
    const from = pt(b.from, "from"), to = pt(b.to, "to");
    const priority: Priority = b.priority === "time" || b.priority === "health" ? b.priority : "safety";
    let current: { coords: LngLat[]; remainingMin: number } | null = null;
    if (b.current && Array.isArray(b.current.coords) && b.current.coords.length >= 2 && b.current.coords.length <= 2000) {
      current = { coords: b.current.coords.map((c: any, i: number) => pt(c, `current.coords[${i}]`)), remainingMin: num(b.current.remainingMin, 0, 2000, "current.remainingMin") };
    }
    const key = `${from.map((x) => x.toFixed(3))}|${to.map((x) => x.toFixed(3))}|${priority}`;
    const hit = !current && navCache.get(key);
    if (hit && Date.now() - hit.at < 60_000) return json(200, hit.body);
    try {
      const res = await navigate({ from, to, priority, current, crowd: (cells) => store.batchEvidence(cells) });
      metrics.addMetric("NavigateRequests", MetricUnit.Count, 1);
      if (!current) { navCache.set(key, { at: Date.now(), body: res }); if (navCache.size > 200) navCache.delete(navCache.keys().next().value!); }
      return json(200, res);
    } catch (err: any) {
      if (err?.status === 404 || err?.name === "ValidationException") throw new HttpError(404, "No driving route found between these places");
      if (err?.name === "CredentialsProviderError" || err?.name === "UnrecognizedClientException")
        throw new HttpError(503, "Amazon Location is not reachable: sign in with `aws login`, or run `npm run start:aws` to use the deployed API");
      throw err;
    }
  }],

  ["GET", /^\/api\/places$/, async (e) => {
    const q = (e.queryStringParameters?.q ?? "").trim();
    if (q.length < 2 || q.length > 120) throw new HttpError(400, "q must be 2-120 characters");
    const lat = Number(e.queryStringParameters?.lat), lng = Number(e.queryStringParameters?.lng);
    const near: LngLat | null = Number.isFinite(lat) && Number.isFinite(lng) ? [lng, lat] : null;
    const key = `${q.toLowerCase()}|${near ? near.map((x) => x.toFixed(1)) : ""}`;
    const hit = placeCache.get(key);
    if (hit) return json(200, { places: hit }, 300);
    const places = await searchPlaces(q, near);
    placeCache.set(key, places); if (placeCache.size > 500) placeCache.delete(placeCache.keys().next().value!);
    return json(200, { places }, 300);
  }],

  ["GET", /^\/api\/places\/reverse$/, async (e) => {
    const lat = num(Number(e.queryStringParameters?.lat), 5, 40, "lat"), lng = num(Number(e.queryStringParameters?.lng), 65, 100, "lng");
    return json(200, { place: await reverse([lng, lat]) }, 300);
  }],

  ["GET", /^\/api\/regions$/, async () => {
    return json(200, { regions: REGIONS.map(({ samplePoints, ...r }) => r) }, 300);
  }],

  ["GET", /^\/api\/hazards$/, async (e) => {
    const q = e.queryStringParameters;
    const reg = regionParam(q);
    const [ev, env] = await snapshot();
    const mine = new Set(reg.samplePoints);
    // Two-layer map (?layer=base|live): the base is the weather/air prior for every hex and only changes when the feed
    // runs (every 30 min), so clients almost always get a 304 for it; the live layer is only the hexes that have crowd
    // or camera evidence (tens, not thousands), re-sent every poll. Client: live cells replace base cells.
    // No layer = both merged (the original response, kept for old clients and tools).
    const layer = q?.layer === "base" || q?.layer === "live" ? q.layer : null;
    const now = Date.now();
    const fused = layer === "base" ? fuseAll(new Map(), env, now, parseSources(q), reg.id) : fuseAll(ev, env, now, parseSources(q), reg.id);
    let list = [...fused.values()];
    if (layer === "live") list = list.filter((f) => ev.has(f.cell));
    const cells = list.filter((f) => layer === "live" || f.hazardType !== "unknown").map(toWire);
    return json(200, {
      now, mode: "live", layer: layer ?? "all",
      fields: ["cell", "severity", "confidence", "type", "visibilityIdx", "pm25", "sourceMask", "envStale"],
      types: ["unknown", "clear", "haze", "fog", "smog", "mixed"],
      region: reg.id, h3Res: reg.h3Res,
      cells,
      env: layer === "live" ? [] : [...env.values()].filter((r) => mine.has(r.sp)).map((r) => ({ sp: r.sp, pm25: r.pm25, rh: r.rh, visM: r.visM, tempC: r.tempC, t: r.t, stale: !!r.stale })),
    }, 2);
  }],

  ["POST", /^\/api\/observations$/, async (e) => {
    const body = parseBody(e);
    const list = Array.isArray(body.observations) ? body.observations : [body];
    if (!list.length || list.length > 50) throw new HttpError(400, "send 1-50 observations");
    const receivedAt = Date.now();
    const obs = list.map((o: any) => toObservation(o, receivedAt));
    for (let i = 0; i < obs.length; i += 10) {
      const r = await sqs.send(new SendMessageBatchCommand({
        QueueUrl: QUEUE_URL,
        Entries: obs.slice(i, i + 10).map((o: Observation) => ({ Id: o.id, MessageBody: JSON.stringify(o) })),
      }));
      if (r.Failed?.length) throw new HttpError(503, "queue rejected some observations, retry");
    }
    const last = obs[obs.length - 1];
    if (last.source === "real") await store.putVehicle({ vehicleId: last.vehicleId, lat: last.lat, lng: last.lng, source: last.source });
    metrics.addMetric("ObservationsAccepted", MetricUnit.Count, obs.length);
    return json(202, { accepted: obs.length, ids: obs.map((o: Observation) => o.id), cells: obs.map((o: Observation) => o.cell) });
  }],

  ["POST", /^\/api\/position$/, async (e) => {
    const b = parseBody(e);
    const vehicleId = id(b.vehicleId, "vehicleId");
    const lat = num(b.lat, 5, 40, "lat"), lng = num(b.lng, 65, 100, "lng");
    const route = routeById(b.routeId) ?? routesOf(DEFAULT_REGION)[0];
    const source = b.source === "sim" ? "sim" : "real";
    const [, env] = await Promise.all([
      store.putVehicle({ vehicleId, lat: +lat.toFixed(4), lng: +lng.toFixed(4), source, routeId: route.id, speedKmh: typeof b.speedKmh === "number" ? b.speedKmh : undefined }),
      store.allEnv(),
    ]);
    // Only the cells ahead are needed: batch-get them instead of loading the whole corridor
    const ahead = route.cells.map((c) => c.cell);
    const ev = await store.batchEvidence(ahead);
    const fused = fuseAll(ev, env, Date.now(), parseSources(undefined));
    const res = warningsAhead(route, lat, lng, (c) => fused.get(c));
    for (const w of res.warnings) await store.putWarning(vehicleId, { hazardType: w.hazardType, level: w.level, distanceKm: w.distanceKm, cell: w.cell, routeId: route.id, source });
    metrics.addMetric("WarningsIssued", MetricUnit.Count, res.warnings.length);
    return json(200, { routeId: route.id, kmAlongRoute: +res.position.km.toFixed(2), offRouteKm: +res.position.offRouteKm.toFixed(2), lookaheadKm: lookaheadFor(route), warnings: res.warnings });
  }],

  ["GET", /^\/api\/vehicles$/, async () => {
    const v = await store.vehicles();
    return json(200, { vehicles: v.map((x) => ({ id: x.sk, lat: x.lat, lng: x.lng, source: x.source, t: x.t, routeId: x.routeId })) }, 2);
  }],

  ["GET", /^\/api\/feed$/, async () => {
    const [warnings, log] = await Promise.all([store.recent("WARN", 30), store.recent("LOG", 40)]);
    return json(200, {
      warnings: warnings.map((w) => ({ vehicleId: w.vehicleId, hazardType: w.hazardType, level: w.level, distanceKm: w.distanceKm, source: w.source, t: w.t })),
      observations: log.map((o) => ({ id: o.id, source: o.source, kind: o.kind, cell: o.cell, t: o.t, visibilityIdx: o.visibilityIdx, demoPosition: !!o.demoPosition })),
    }, 2);
  }],

  ["POST", /^\/api\/scenarios$/, async (e) => {
    const b = parseBody(e);
    const seeds = Math.round(num(b.seeds ?? 20, 1, 50, "seeds"));
    const fleets: number[] = Array.isArray(b.fleets) && b.fleets.length ? b.fleets.map((v: unknown) => Math.round(num(v, 1, 200, "fleets[]"))) : [10, 20, 40, 80];
    if (seeds * fleets.length > 250) throw new HttpError(400, "seeds x fleets must be <= 250");
    const base = {
      durationMin: Math.round(num(b.durationMin ?? DEFAULT_PARAMS.durationMin, 30, 240, "durationMin")),
      fogBanks: Math.round(num(b.fogBanks ?? DEFAULT_PARAMS.fogBanks, 0, 8, "fogBanks")),
      smogBase: num(b.smogBase ?? DEFAULT_PARAMS.smogBase, 0, 400, "smogBase"),
      reportRate: num(b.reportRate ?? DEFAULT_PARAMS.reportRate, 0.05, 1, "reportRate"),
    };
    const scenarioId = `scn-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${randomUUID().slice(0, 6)}`;
    const replayFleet = fleets.includes(40) ? 40 : fleets[Math.floor(fleets.length / 2)];
    const items = fleets.flatMap((vehicles) => Array.from({ length: seeds }, (_, s) => ({
      scenarioId, record: s === 0 && vehicles === replayFleet, params: { ...base, seed: s + 1, vehicles },
    })));
    const exec = await sfn.send(new StartExecutionCommand({ stateMachineArn: STATE_MACHINE_ARN, name: scenarioId, input: JSON.stringify({ scenarioId, items }) }));
    await store.putScenario({ id: scenarioId, status: "RUNNING", createdAt: Date.now(), params: { ...base, seeds, fleets }, runs: items.length, executionArn: exec.executionArn });
    return json(202, { id: scenarioId, runs: items.length, status: "RUNNING" });
  }],

  ["GET", /^\/api\/scenarios$/, async () => {
    const list = await store.listScenarios();
    return json(200, { scenarios: list.map(({ pk, sk, ttl, executionArn, ...rest }) => rest) });
  }],

  ["GET", /^\/api\/scenarios\/(?<id>[A-Za-z0-9-]+)$/, async (_e, p) => {
    const s = await store.getScenario(p.id);
    if (!s) throw new HttpError(404, "no such scenario");
    const { pk, sk, ttl, executionArn, ...rest } = s;
    return json(200, { ...rest, summaryUrl: s.status === "SUCCEEDED" ? `/results/${p.id}/summary.json` : null, replayUrl: s.status === "SUCCEEDED" ? `/results/${p.id}/replay.json` : null });
  }],

  ["POST", /^\/api\/demo\/start$/, async (e) => {
    const b = parseBody(e);
    const seed = Math.round(num(b.seed ?? 7, 1, 9999, "seed"));
    const reg = regionById(typeof b.region === "string" ? b.region : DEFAULT_REGION);
    await lambda.send(new InvokeCommand({ FunctionName: DEMO_FUNCTION, InvocationType: "Event", Payload: Buffer.from(JSON.stringify({ seed, region: reg.id })) }));
    return json(202, { started: true, seed, region: reg.id, routeId: reg.demo.routeId, durationSec: 150, note: "Simulated vehicles (source=sim) drive into a synthetic fog bank through the live pipeline." });
  }],

  ["POST", /^\/api\/demo\/reset$/, async () => {
    const [n, r] = await Promise.all([store.deleteSimEvidence(), store.deleteSimRoadHazards()]);
    return json(200, { clearedCells: n, clearedRoadHazards: r });
  }],

  // ---------- route optimiser ----------
  ["GET", /^\/api\/optimise$/, async (e) => {
    const q = e.queryStringParameters ?? {};
    const profile = (q.profile === "health" ? "health" : "safety") as Profile;
    const reg = regionParam(q);
    const trip = tripOf(reg.id, q.trip);
    const { o, changes } = await optimiseTrip(q, reg.id, trip.id, profile);
    return json(200, { ...o, region: reg.id, trip: trip.id, tripName: trip.name, origin: trip.origin, destination: trip.destination,
      profileLabel: PROFILES[profile].label, weights: PROFILES[profile], changes,
      note: "Heuristic: forecast visibility, fog-formation ingredients (dew-point spread, humidity, wind, night), live crowd reports and road hazards. Not a validated model." }, 5);
  }],

  // ---------- plain-language advisory (Amazon Bedrock, rule-based fallback) ----------
  ["GET", /^\/api\/advisory$/, async (e) => {
    const q = e.queryStringParameters ?? {};
    const profile = (q.profile === "health" ? "health" : "safety") as Profile;
    const reg = regionParam(q);
    const trip = tripOf(reg.id, q.trip);
    const { o } = await optimiseTrip({}, reg.id, trip.id, profile);
    const a = await advise(reg, trip, profile, o);
    if (a.source === "bedrock") metrics.addMetric("AdvisoryBedrock", MetricUnit.Count, 1);
    return json(200, a, 60);
  }],

  // ---------- road hazards from the camera detector ----------
  ["POST", /^\/api\/road-hazards$/, async (e) => {
    const b = parseBody(e);
    if (!b || typeof b !== "object") throw new HttpError(400, "body must be a JSON object");
    if (Array.isArray(b.hazards) && b.hazards.length > 20) throw new HttpError(400, "at most 20 hazards per request");
    const list: any[] = Array.isArray(b.hazards) ? b.hazards : [b];
    const now = Date.now();
    // Validate the whole batch before writing anything, so a bad entry can't leave a half-saved batch behind.
    const saved: RoadHazard[] = list.map((raw) => {
      if (!raw || typeof raw !== "object") throw new HttpError(400, "each hazard must be an object");
      const kind = ["pothole", "obstacle", "animal", "vehicle"].includes(raw.kind) ? raw.kind : null;
      if (!kind) throw new HttpError(400, "kind must be pothole, obstacle, animal or vehicle");
      const lat = num(raw.lat, 5, 40, "lat"), lng = num(raw.lng, 65, 100, "lng");
      // Privacy: stored and published at ~100 m precision and minute resolution, never the reporter's exact fix.
      return {
        id: randomUUID().slice(0, 8), kind, lat: +lat.toFixed(3), lng: +lng.toFixed(3), cell: cellOf(lat, lng),
        confidence: +num(raw.confidence, 0, 1, "confidence").toFixed(2), source: raw.source === "real" ? "real" : "sim",
        t: Math.floor(now / 60_000) * 60_000,
      } as RoadHazard;
    });
    for (const h of saved) await store.putRoadHazard(h);
    await store.putLog(saved.map((h) => ({ id: h.id, source: h.source, kind: `camera_${h.kind}`, cell: h.cell, t: h.t, visibilityIdx: null })));
    metrics.addMetric("RoadHazardsReported", MetricUnit.Count, saved.length);
    return json(202, { accepted: saved.length, hazards: saved });
  }],

  ["GET", /^\/api\/road-hazards$/, async () => {
    return json(200, { hazards: await store.roadHazards() }, 2);
  }],
];

/** Gzip large JSON bodies for clients that accept it (the city hazard map is ~150 KB raw, ~11 KB gzipped).
 *  On only where the host decodes base64 bodies (API Gateway): API_GZIP=on is set by the CDK stack. */
export const handler = async (e: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  if (e.requestContext.http.method !== "GET") invalidateSnapshot();
  const out = await notModified(e, await route(e));
  if (process.env.API_GZIP !== "on" || typeof out !== "object" || out.isBase64Encoded || typeof out.body !== "string" || out.body.length < 2048) return out;
  const accept = e.headers?.["accept-encoding"] ?? e.headers?.["Accept-Encoding"] ?? "";
  if (!/\bgzip\b/.test(accept)) return out;
  return { ...out, isBase64Encoded: true, body: gzipSync(out.body).toString("base64"), headers: { ...out.headers, "content-encoding": "gzip", vary: "accept-encoding" } };
};

/** ETag + 304 for GET JSON. The tag ignores the response's own clock fields ("now", "generatedAt"), so a poll that
 *  finds nothing new costs a ~200-byte 304 instead of the full payload (the city map is ~150 KB raw). */
export function etagOf(body: string) {
  return `W/"${createHash("sha1").update(body.replace(/"(now|generatedAt)":\d+/g, "")).digest("base64url").slice(0, 22)}"`;
}
function notModified(e: APIGatewayProxyEventV2, out: APIGatewayProxyResultV2): APIGatewayProxyResultV2 {
  if (e.requestContext.http.method !== "GET" || typeof out !== "object" || out.statusCode !== 200 || typeof out.body !== "string") return out;
  const tag = etagOf(out.body);
  const inm = e.headers?.["if-none-match"] ?? e.headers?.["If-None-Match"];
  if (inm && inm === tag) {
    metrics.addMetric("NotModified", MetricUnit.Count, 1);
    return { statusCode: 304, headers: { etag: tag, "cache-control": String(out.headers?.["cache-control"] ?? "no-store") } };
  }
  return { ...out, headers: { ...out.headers, etag: tag } };
}

async function route(e: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const method = e.requestContext.http.method;
  const path = e.rawPath.replace(/\/+$/, "");
  try {
    for (const [m, re, h] of routes) {
      if (m !== method) continue;
      const match = re.exec(path);
      if (match) return await h(e, (match.groups ?? {}) as Record<string, string>);
    }
    return json(404, { error: `no route for ${method} ${path}` });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    logger.error("unhandled", { err: String(err), stack: (err as Error).stack, path });
    return json(500, { error: "internal error" });
  } finally {
    if (metrics.hasStoredMetrics()) metrics.publishStoredMetrics();
  }
}
