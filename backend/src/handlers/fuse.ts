// SQS consumer: folds observations into per-cell evidence in DynamoDB (optimistic concurrency, partial batch failure).
import type { SQSBatchResponse, SQSEvent } from "aws-lambda";
import { Logger } from "@aws-lambda-powertools/logger";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { Observation, emptyEvidence, fuse } from "../model.js";
import { getEvidence, putEvidence, putLog } from "../store.js";

const logger = new Logger({ serviceName: "fogmesh-fuse" });
const metrics = new Metrics({ namespace: "FogMesh", serviceName: "fuse" });

async function fuseCell(cell: string, obs: Observation[]) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const cur = await getEvidence(cell);
    let ev = cur ?? emptyEvidence(cell);
    for (const o of obs.sort((a, b) => a.ts - b.ts)) ev = fuse(ev, o);
    ev = { ...ev, ver: (cur?.ver ?? 0) + 1 };
    try {
      await putEvidence(ev, cur ? cur.ver : null);
      return;
    } catch (e) {
      if (!(e instanceof ConditionalCheckFailedException)) throw e;
      await new Promise((r) => setTimeout(r, 20 + Math.random() * 60 * (attempt + 1)));
    }
  }
  throw new Error(`gave up on cell ${cell} after retries`);
}

export const handler = async (event: SQSEvent): Promise<SQSBatchResponse> => {
  const byCell = new Map<string, { obs: Observation[]; msgIds: Set<string> }>();
  const failures = new Set<string>();
  for (const rec of event.Records) {
    try {
      const o = JSON.parse(rec.body) as Observation;
      const g = byCell.get(o.cell) ?? { obs: [], msgIds: new Set() };
      g.obs.push(o); g.msgIds.add(rec.messageId);
      byCell.set(o.cell, g);
    } catch {
      logger.warn("dropping malformed message", { id: rec.messageId });
    }
  }
  const now = Date.now();
  const logEntries: Record<string, any>[] = [];
  await Promise.all([...byCell.entries()].map(async ([cell, g]) => {
    try {
      await fuseCell(cell, g.obs);
      for (const o of g.obs) {
        metrics.addMetric("IngestToFusedMs", MetricUnit.Milliseconds, now - o.receivedAt);
        if (o.source === "real" || o.kind !== "sim_probe" || Math.random() < 0.1) {
          logEntries.push({ id: o.id, t: o.ts, source: o.source, kind: o.kind, cell, vehicleId: o.vehicleId, visibilityIdx: o.visibilityIdx ?? null, demoPosition: o.demoPosition ?? false });
        }
      }
    } catch (e) {
      logger.error("cell fuse failed", { cell, err: String(e) });
      g.msgIds.forEach((m) => failures.add(m));
    }
  }));
  metrics.addMetric("ObservationsFused", MetricUnit.Count, event.Records.length - failures.size);
  metrics.addMetric("CellsTouched", MetricUnit.Count, byCell.size);
  if (logEntries.length) await putLog(logEntries).catch((e) => logger.warn("log write failed", { err: String(e) }));
  metrics.publishStoredMetrics();
  return { batchItemFailures: [...failures].map((itemIdentifier) => ({ itemIdentifier })) };
};
