// In-process stand-ins for DynamoDB, SQS, Step Functions, Lambda and S3, used only by the local server
// (npm run local). The Lambda handlers run unchanged; their AWS SDK calls land here instead of in AWS.
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, BatchGetCommand, BatchWriteCommand, UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { SQSClient, SendMessageBatchCommand, GetQueueAttributesCommand } from "@aws-sdk/client-sqs";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { LambdaClient, InvokeCommand } from "@aws-sdk/client-lambda";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

type Item = Record<string, any>;
const tables = new Map<string, Map<string, Item>>(); // pk -> sk -> item (one table is enough)
const part = (pk: string) => tables.get(pk) ?? tables.set(pk, new Map()).get(pk)!;
/** Partitions written since the last snapshot (used by the Cloudflare Durable Object to persist only what changed). */
export const dirty = new Set<string>();
const touch = (pk: string) => { dirty.add(pk); return part(pk); };
const alive = (it: Item | undefined) => (it && (typeof it.ttl !== "number" || it.ttl > Date.now() / 1000) ? it : undefined);
const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));

function ddbSend(cmd: any): any {
  const i = cmd.input;
  if (cmd instanceof GetCommand) return { Item: clone(alive(part(i.Key.pk).get(i.Key.sk))) };
  if (cmd instanceof PutCommand) {
    const p = touch(i.Item.pk);
    const cur = alive(p.get(i.Item.sk));
    if (i.ConditionExpression === "attribute_not_exists(pk)" && cur) throw conditionFailed();
    if (i.ConditionExpression === "ver = :v" && cur?.ver !== i.ExpressionAttributeValues[":v"]) throw conditionFailed();
    p.set(i.Item.sk, clone(i.Item));
    return {};
  }
  if (cmd instanceof QueryCommand) {
    const pk = i.ExpressionAttributeValues[":p"];
    let items = [...part(pk).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v).filter(alive);
    if (i.ScanIndexForward === false) items.reverse();
    if (i.Limit) items = items.slice(0, i.Limit);
    return { Items: clone(items) };
  }
  if (cmd instanceof BatchGetCommand) {
    const out: Record<string, Item[]> = {};
    for (const [t, req] of Object.entries<any>(i.RequestItems)) {
      out[t] = req.Keys.map((k: Item) => alive(part(k.pk).get(k.sk))).filter(Boolean).map(clone);
    }
    return { Responses: out, UnprocessedKeys: {} };
  }
  if (cmd instanceof BatchWriteCommand) {
    for (const reqs of Object.values<any[]>(i.RequestItems)) {
      for (const r of reqs) {
        if (r.PutRequest) touch(r.PutRequest.Item.pk).set(r.PutRequest.Item.sk, clone(r.PutRequest.Item));
        if (r.DeleteRequest) touch(r.DeleteRequest.Key.pk).delete(r.DeleteRequest.Key.sk);
      }
    }
    return { UnprocessedItems: {} };
  }
  if (cmd instanceof UpdateCommand) {
    const p = touch(i.Key.pk);
    const it = p.get(i.Key.sk) ?? { ...i.Key };
    // Only the "SET #k0 = :v0, #k1 = :v1" form used by store.updateScenario is supported
    for (const m of (i.UpdateExpression as string).matchAll(/#(k\d+) = :(v\d+)/g)) {
      it[i.ExpressionAttributeNames[`#${m[1]}`]] = clone(i.ExpressionAttributeValues[`:${m[2]}`]);
    }
    p.set(i.Key.sk, it);
    return {};
  }
  throw new Error(`fake DynamoDB: unsupported ${cmd.constructor.name}`);
}
const conditionFailed = () => new ConditionalCheckFailedException({ message: "The conditional request failed", $metadata: {} });

/** Live (non-expired) items of one partition, for persistence. */
export function snapshotPartition(pk: string): [string, Item][] {
  const p = part(pk);
  for (const [k, v] of p) if (!alive(v)) p.delete(k); // TTL: drop expired rows from memory too
  return [...p.entries()];
}
export function restorePartition(pk: string, rows: [string, Item][]) {
  tables.set(pk, new Map(rows));
}

// ---------- queue, workflow, async invoke, results bucket ----------
export const queue: { id: string; body: string }[] = [];
export const objects = new Map<string, { body: string; type: string }>();
export const dirtyObjects = new Set<string>();

export interface Wiring {
  startExecution(input: any): Promise<void>;
  invokeAsync(payload: any): Promise<void>;
}

export function installFakes(wire: Wiring) {
  const patch = (C: any, fn: (cmd: any) => any) => {
    C.prototype.send = async function (cmd: any) { return fn(cmd); };
  };
  patch(DynamoDBDocumentClient, ddbSend);
  patch(SQSClient, (cmd) => {
    if (cmd instanceof SendMessageBatchCommand) {
      for (const e of cmd.input.Entries ?? []) queue.push({ id: e.Id!, body: e.MessageBody! });
      return { Successful: cmd.input.Entries, Failed: [] };
    }
    if (cmd instanceof GetQueueAttributesCommand) return { Attributes: { ApproximateNumberOfMessages: String(queue.length), ApproximateNumberOfMessagesNotVisible: "0" } };
    throw new Error(`fake SQS: unsupported ${cmd.constructor.name}`);
  });
  patch(SFNClient, (cmd) => {
    if (!(cmd instanceof StartExecutionCommand)) throw new Error("fake SFN: unsupported");
    wire.startExecution(JSON.parse(cmd.input.input!)).catch((e) => console.error("[sfn] execution failed", e));
    return { executionArn: `arn:local:states:::execution:${cmd.input.name}` };
  });
  patch(LambdaClient, (cmd) => {
    if (!(cmd instanceof InvokeCommand)) throw new Error("fake Lambda: unsupported");
    wire.invokeAsync(JSON.parse(Buffer.from(cmd.input.Payload as Uint8Array).toString())).catch((e) => console.error("[lambda] invoke failed", e));
    return { StatusCode: 202 };
  });
  patch(S3Client, (cmd) => {
    if (!(cmd instanceof PutObjectCommand)) throw new Error("fake S3: unsupported");
    objects.set(cmd.input.Key!, { body: String(cmd.input.Body), type: cmd.input.ContentType ?? "application/octet-stream" });
    dirtyObjects.add(cmd.input.Key!);
    return {};
  });
}
