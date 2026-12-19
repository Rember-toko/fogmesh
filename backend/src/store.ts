// DynamoDB single-table access. Table: pk (S), sk (S), ttl (N, epoch seconds).
//   CELL#live / <h3>        vehicle evidence per cell           TTL 6 h
//   ENV       / <sp:000>    Open-Meteo reading per sample point (kept; marked stale on feed failure)
//   VEH       / <vehicleId> latest position only (privacy)      TTL 10 min
//   WARN      / <vehicle>#<type> latest warning per vehicle     TTL 2 h
//   LOG       / <ts>#<id>   recent observation feed             TTL 1 h
//   FEED      / open-meteo  feed health
//   SCEN      / <id>        scenario run status
//   FORECAST  / open-meteo  hourly forecast for the next 8 h (route optimiser)
//   ROAD      / <minute>#<cell>#<kind>#<source>   road hazards from the camera detector (repeats in a minute merge)  TTL 6 h
//   OPT       / last#<prof> last recommended route per profile; OPTCHG / <ts> change log  TTL 6 h
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, BatchGetCommand, BatchWriteCommand, UpdateCommand, QueryCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { CellEvidence, EnvReading } from "./model.js";
import type { Forecast, RoadHazard } from "./optimiser.js";

export const TABLE = process.env.TABLE_NAME ?? "FogMesh";
export const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });

const ttlIn = (sec: number) => Math.floor(Date.now() / 1000) + sec;
export const CELL_PK = "CELL#live";

export async function queryAll(pk: string, extra: Pick<QueryCommandInput, "ScanIndexForward" | "Limit"> = {}) {
  const items: Record<string, any>[] = [];
  let ExclusiveStartKey: Record<string, any> | undefined;
  do {
    const r = await ddb.send(new QueryCommand({
      TableName: TABLE, KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": pk },
      ExclusiveStartKey, ...extra,
    }));
    items.push(...(r.Items ?? []));
    ExclusiveStartKey = r.LastEvaluatedKey;
    if (extra.Limit && items.length >= extra.Limit) break;
  } while (ExclusiveStartKey);
  return items;
}

// ---------- cells ----------
export async function getEvidence(cell: string): Promise<CellEvidence | undefined> {
  const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: { pk: CELL_PK, sk: cell }, ConsistentRead: true }));
  return r.Item?.ev as CellEvidence | undefined;
}

/** Optimistic write: succeeds only if nobody else wrote this cell since we read version `prevVer`. */
export async function putEvidence(ev: CellEvidence, prevVer: number | null) {
  await ddb.send(new PutCommand({
    TableName: TABLE,
    Item: { pk: CELL_PK, sk: ev.cell, ev, ver: ev.ver, ttl: ttlIn(6 * 3600) },
    ...(prevVer == null
      ? { ConditionExpression: "attribute_not_exists(pk)" }
      : { ConditionExpression: "ver = :v", ExpressionAttributeValues: { ":v": prevVer } }),
  }));
}

export async function allEvidence(): Promise<Map<string, CellEvidence>> {
  const items = await queryAll(CELL_PK);
  return new Map(items.map((i) => [i.sk as string, i.ev as CellEvidence]));
}

export async function batchEvidence(cells: string[]): Promise<Map<string, CellEvidence>> {
  const out = new Map<string, CellEvidence>();
  for (let i = 0; i < cells.length; i += 100) {
    const chunk = cells.slice(i, i + 100);
    let req: any = { [TABLE]: { Keys: chunk.map((c) => ({ pk: CELL_PK, sk: c })) } };
    for (let attempt = 0; attempt < 5 && req && Object.keys(req).length; attempt++) {
      const r = await ddb.send(new BatchGetCommand({ RequestItems: req }));
      for (const it of r.Responses?.[TABLE] ?? []) out.set(it.sk, it.ev);
      req = r.UnprocessedKeys;
    }
  }
  return out;
}

export async function deleteSimEvidence() {
  const items = await queryAll(CELL_PK);
  let n = 0;
  for (const it of items) {
    const ev = it.ev as CellEvidence;
    if (!ev.vis.sim && !ev.smogVote.sim) continue;
    delete ev.vis.sim; delete ev.smogVote.sim;
    await ddb.send(new PutCommand({ TableName: TABLE, Item: { ...it, ev: { ...ev, ver: ev.ver + 1 }, ver: ev.ver + 1 } }));
    n++;
  }
  return n;
}

// ---------- env ----------
export const spKey = (sp: number) => String(sp).padStart(3, "0");

export async function putEnv(readings: EnvReading[]) {
  for (let i = 0; i < readings.length; i += 25) {
    await ddb.send(new BatchWriteCommand({
      RequestItems: { [TABLE]: readings.slice(i, i + 25).map((r) => ({ PutRequest: { Item: { pk: "ENV", sk: spKey(r.sp), ...r } } })) },
    }));
  }
}

export async function allEnv(): Promise<Map<number, EnvReading>> {
  const items = await queryAll("ENV");
  return new Map(items.map((i) => [i.sp as number, i as unknown as EnvReading]));
}

export async function markEnvStale() {
  const env = await allEnv();
  await putEnv([...env.values()].map((e) => ({ ...e, stale: true })));
}

// ---------- vehicles, warnings, log ----------
export async function putVehicle(v: { vehicleId: string; lat: number; lng: number; source: string; routeId?: string; speedKmh?: number }) {
  await ddb.send(new PutCommand({ TableName: TABLE, Item: { pk: "VEH", sk: v.vehicleId, ...v, t: Date.now(), ttl: ttlIn(600) } }));
}

export async function vehicles() {
  const items = await queryAll("VEH");
  const cutoff = Date.now() - 10 * 60_000;
  return items.filter((i) => i.t > cutoff);
}

export async function putWarning(vehicleId: string, w: Record<string, any>) {
  await ddb.send(new PutCommand({
    TableName: TABLE, Item: { pk: "WARN", sk: `${vehicleId}#${w.hazardType}`, vehicleId, ...w, t: Date.now(), ttl: ttlIn(7200) },
  }));
}

export async function recent(pk: "WARN" | "LOG", limit = 40) {
  const items = pk === "LOG"
    ? await queryAll("LOG", { ScanIndexForward: false, Limit: limit })
    : await queryAll("WARN");
  const cutoff = Date.now() - (pk === "LOG" ? 3600_000 : 7200_000);
  return items.filter((i) => i.t > cutoff).sort((a, b) => b.t - a.t).slice(0, limit);
}

export async function putLog(entries: Record<string, any>[]) {
  for (let i = 0; i < entries.length; i += 25) {
    await ddb.send(new BatchWriteCommand({
      RequestItems: {
        [TABLE]: entries.slice(i, i + 25).map((e) => ({
          PutRequest: { Item: { pk: "LOG", sk: `${String(e.t).padStart(14, "0")}#${e.id}`, ...e, ttl: ttlIn(3600) } },
        })),
      },
    }));
  }
}

// ---------- feed + scenarios ----------
export async function putFeedStatus(s: Record<string, any>) {
  await ddb.send(new PutCommand({ TableName: TABLE, Item: { pk: "FEED", sk: "open-meteo", ...s } }));
}
export async function getFeedStatus() {
  const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: { pk: "FEED", sk: "open-meteo" } }));
  return r.Item;
}

export async function putScenario(s: Record<string, any>) {
  await ddb.send(new PutCommand({ TableName: TABLE, Item: { pk: "SCEN", sk: s.id, ...s, ttl: ttlIn(14 * 86400) } }));
}
export async function updateScenario(id: string, fields: Record<string, any>) {
  const keys = Object.keys(fields);
  await ddb.send(new UpdateCommand({
    TableName: TABLE, Key: { pk: "SCEN", sk: id },
    UpdateExpression: "SET " + keys.map((k, i) => `#k${i} = :v${i}`).join(", "),
    ExpressionAttributeNames: Object.fromEntries(keys.map((k, i) => [`#k${i}`, k])),
    ExpressionAttributeValues: Object.fromEntries(keys.map((k, i) => [`:v${i}`, fields[k]])),
  }));
}
export async function getScenario(id: string) {
  const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: { pk: "SCEN", sk: id } }));
  return r.Item;
}
export async function listScenarios() {
  const items = await queryAll("SCEN");
  return items.sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
}

// ---------- route optimiser ----------
export async function putForecast(f: Forecast) {
  await ddb.send(new PutCommand({ TableName: TABLE, Item: { pk: "FORECAST", sk: "open-meteo", f } }));
}
export async function getForecast(): Promise<Forecast | null> {
  const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: { pk: "FORECAST", sk: "open-meteo" } }));
  return (r.Item?.f as Forecast) ?? null;
}

export async function putRoadHazard(h: RoadHazard) {
  await ddb.send(new PutCommand({ TableName: TABLE, Item: { pk: "ROAD", sk: `${h.t}#${h.cell}#${h.kind}#${h.source}`, ...h, ttl: ttlIn(6 * 3600) } }));
}
export async function roadHazards(): Promise<RoadHazard[]> {
  const now = Math.floor(Date.now() / 1000);
  const items = await queryAll("ROAD", { ScanIndexForward: false, Limit: 200 });
  return items.filter((i) => !i.ttl || i.ttl > now).map(({ pk, sk, ttl, ...h }) => h as RoadHazard);
}
export async function deleteSimRoadHazards() {
  const items = await queryAll("ROAD");
  const sim = items.filter((i) => i.source === "sim");
  for (let i = 0; i < sim.length; i += 25) {
    let req: any = { [TABLE]: sim.slice(i, i + 25).map((x) => ({ DeleteRequest: { Key: { pk: "ROAD", sk: x.sk } } })) };
    for (let attempt = 0; req && Object.keys(req).length; attempt++) {
      if (attempt > 5) throw new Error("could not delete all simulated road hazards (throttled)");
      if (attempt) await new Promise((r) => setTimeout(r, 50 * 2 ** attempt));
      const res = await ddb.send(new BatchWriteCommand({ RequestItems: req }));
      req = res.UnprocessedItems;
    }
  }
  return sim.length;
}

/** Remember the recommended route; if it changed, append to the change log and return the change. */
export async function noteRecommendation(profile: string, routeId: string, why: string, now = Date.now()) {
  const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: { pk: "OPT", sk: `last#${profile}` } }));
  const prev = r.Item?.routeId as string | undefined;
  if (prev === routeId) return null;
  await ddb.send(new PutCommand({ TableName: TABLE, Item: { pk: "OPT", sk: `last#${profile}`, routeId, t: now } }));
  if (!prev) return null;
  const change = { t: now, profile, from: prev, to: routeId, why };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: { pk: "OPTCHG", sk: `${now}#${profile}`, ...change, ttl: ttlIn(6 * 3600) } }));
  return change;
}
export async function recommendationChanges(limit = 60) {
  const now = Math.floor(Date.now() / 1000);
  const items = await queryAll("OPTCHG", { ScanIndexForward: false, Limit: limit });
  return items.filter((i) => !i.ttl || i.ttl > now).map(({ pk, sk, ttl, ...c }) => c);
}

// ADV / <situation key>   cached plain-language advisory (Bedrock output), TTL 10 min
export async function getAdvisory(key: string): Promise<{ text: string; source: "bedrock"; model: string } | null> {
  const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: { pk: "ADV", sk: key } }));
  const it = r.Item;
  if (!it || (it.ttl && it.ttl < Date.now() / 1000)) return null;
  return { text: it.text, source: "bedrock", model: it.model };
}
export async function putAdvisory(key: string, a: { text: string; model: string }) {
  await ddb.send(new PutCommand({ TableName: TABLE, Item: { pk: "ADV", sk: key, text: a.text, model: a.model, ttl: ttlIn(600) } }));
}
