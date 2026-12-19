// The whole FogMesh backend in one Durable Object ("the twin" of the Delhi-Agra corridor).
// The AWS Lambda handlers run unchanged; their AWS SDK calls land in the same in-process stand-ins that local mode
// uses (backend/local/fakes.ts), and the data is persisted to the Durable Object's own SQLite-backed storage:
//   DynamoDB table   -> one storage key per partition ("t:<pk>"), written when it changes
//   SQS queue        -> drained straight into the fuse handler after each request (batches of 25)
//   Step Functions   -> a job record + Durable Object alarms, two runs per alarm (stays far below CPU limits)
//   Lambda async     -> the demo pump, run in the object while it is alive
//   S3 results       -> storage keys "o:<key>", served at /results/*
//   EventBridge cron -> a Workers cron trigger calls /internal/feeds hourly (Open-Meteo free quota)
import "../../backend/local/env.js"; // must come first: the handlers read their environment at import time
import { DurableObject } from "cloudflare:workers";
import { installFakes, queue, objects, dirty, dirtyObjects, snapshotPartition, restorePartition } from "../../backend/local/fakes.js";
import { handler as api } from "../../backend/src/handlers/api.js";
import { handler as fuse } from "../../backend/src/handlers/fuse.js";
import { handler as feeds } from "../../backend/src/handlers/feeds.js";
import { handler as demo } from "../../backend/src/handlers/demo.js";
import { worker, aggregateRuns, markFailed } from "../../backend/src/handlers/scenario.js";

let current: Twin | null = null;
installFakes({
  startExecution: async (input) => { await current!.startJob(input); },
  invokeAsync: async (payload) => { await current!.runDemo(payload); },
});

const RUNS_PER_ALARM = 2;

export class Twin extends DurableObject {
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private demoRunning = false;

  constructor(ctx: DOState, env: unknown) {
    super(ctx, env);
    current = this;
    ctx.blockConcurrencyWhile(async () => {
      const parts = await ctx.storage.list<[string, any][]>({ prefix: "t:" });
      for (const [k, rows] of parts) restorePartition(k.slice(2), rows);
      const objs = await ctx.storage.list<{ body: string; type: string }>({ prefix: "o:" });
      for (const [k, o] of objs) objects.set(k.slice(2), o);
      dirty.clear(); dirtyObjects.clear();
      if (!parts.has("t:ENV")) this.ctx.waitUntil(this.refreshFeeds()); // first boot: fetch weather straight away
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/internal/feeds") { await this.refreshFeeds(); return new Response("ok"); }
      if (url.pathname.startsWith("/results/")) {
        const o = objects.get(url.pathname.slice(1));
        return o ? new Response(o.body, { headers: { "content-type": o.type, "cache-control": "public, max-age=300" } }) : new Response("not found", { status: 404 });
      }
      if (+(req.headers.get("content-length") ?? 0) > 64 * 1024) return Response.json({ error: "body too large" }, { status: 413 });
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.text();
      if (body && body.length > 64 * 1024) return Response.json({ error: "body too large" }, { status: 413 });
      const out: any = await api({
        rawPath: url.pathname,
        queryStringParameters: Object.fromEntries(url.searchParams),
        headers: Object.fromEntries(req.headers),
        body,
        isBase64Encoded: false,
        requestContext: { http: { method: req.method } },
      } as any);
      await this.drain();
      // Writes are committed before the client hears "accepted"; reads only touch TTL'd caches, so they can wait.
      if (body !== undefined) await this.persist(); else this.schedulePersist();
      return new Response(out.statusCode === 304 ? null : out.body ?? "", { status: out.statusCode, headers: out.headers ?? {} });
    } catch (e) {
      console.error("twin error", e);
      return Response.json({ error: "internal error" }, { status: 500 });
    }
  }

  /** SQS -> fuse, like the Lambda event source mapping (batch 25, failed messages redelivered). */
  async drain() {
    for (let rounds = 0; queue.length && rounds < 40; rounds++) {
      const batch = queue.splice(0, 25);
      const res = await fuse({ Records: batch.map((m) => ({ messageId: m.id, body: m.body })) } as any);
      const failed = new Set(res.batchItemFailures.map((f) => f.itemIdentifier));
      queue.push(...batch.filter((m) => failed.has(m.id)));
    }
  }

  async refreshFeeds() {
    await feeds();
    await this.persist();
  }

  // ---------- scenario engine: Step Functions Map replaced by a job record + alarms ----------
  async startJob(input: { scenarioId: string; items: any[] }) {
    await this.persist(); // the API has just written the RUNNING scenario record
    // One record per scenario ("job:<createdAt>:<id>"), drained oldest first, so concurrent runs never overwrite each other.
    await this.ctx.storage.put(`job:${String(Date.now()).padStart(15, "0")}:${input.scenarioId}`, { input, next: 0, results: [] });
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 50);
  }

  async alarm() {
    const jobs = await this.ctx.storage.list<{ input: { scenarioId: string; items: any[] }; next: number; results: any[] }>({ prefix: "job:", limit: 1 });
    const [[key, job] = []] = [...jobs];
    if (!key || !job) return;
    try {
      const end = Math.min(job.input.items.length, job.next + RUNS_PER_ALARM);
      for (let i = job.next; i < end; i++) job.results[i] = await worker(job.input.items[i]);
      job.next = end;
      if (job.next >= job.input.items.length) {
        await aggregateRuns({ scenarioId: job.input.scenarioId, results: job.results });
        await this.ctx.storage.delete(key);
      } else {
        await this.ctx.storage.put(key, job);
      }
    } catch (error) {
      await markFailed({ scenarioId: job.input.scenarioId, error: { Error: "WorkerFailed", Cause: String(error) } });
      await this.ctx.storage.delete(key);
    }
    await this.persist();
    if ((await this.ctx.storage.list({ prefix: "job:", limit: 1 })).size) await this.ctx.storage.setAlarm(Date.now() + 20);
  }

  // ---------- live demo pump (simulated vehicles through the real pipeline) ----------
  async runDemo(payload: any) {
    if (this.demoRunning) return;
    this.demoRunning = true;
    const iv = setInterval(() => { this.drain().then(() => this.schedulePersist()); }, 500);
    try { await demo(payload); } finally {
      clearInterval(iv); this.demoRunning = false;
      await this.drain(); await this.persist();
    }
  }

  // ---------- persistence ----------
  private schedulePersist() {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => { this.persistTimer = null; this.persist().catch((e) => console.error("persist failed", e)); }, 1500);
  }

  async persist() {
    // Snapshot and un-mark first; anything that fails to write is marked dirty again, so a later persist retries it.
    const pks = [...dirty], oks = [...dirtyObjects];
    dirty.clear(); dirtyObjects.clear();
    const puts: [string, unknown, () => void][] = [
      ...pks.map((pk) => [`t:${pk}`, snapshotPartition(pk), () => dirty.add(pk)] as [string, unknown, () => void]),
      ...oks.map((k) => [`o:${k}`, objects.get(k), () => dirtyObjects.add(k)] as [string, unknown, () => void]),
    ];
    for (let i = 0; i < puts.length; i += 100) {
      const chunk = puts.slice(i, i + 100);
      try { await this.ctx.storage.put(Object.fromEntries(chunk.map(([k, v]) => [k, v]))); }
      catch (e) { chunk.forEach(([, , redo]) => redo()); console.error("persist failed", e); throw e; }
    }
  }
}

