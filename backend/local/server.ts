// Local mode: the whole FogMesh backend on one machine, no AWS account needed.
//   npm run local            -> API on http://localhost:8787 (run `npm run dev -w web` with FOGMESH_URL=http://localhost:8787)
// The real Lambda handlers run unchanged. Only the AWS services are swapped for in-process fakes (see fakes.ts):
//   DynamoDB -> in-memory table (same keys, TTLs and conditional writes)
//   SQS      -> in-memory queue drained every 250 ms into the fuse handler, batches of 25 (as in the stack)
//   Step Functions -> Map with concurrency 5, then aggregate, with markFailed on error
//   Lambda async invoke -> the demo handler; S3 -> in-memory objects served at /results/*
// Open-Meteo is called for real (public data), on start and every 15 minutes, unless FOGMESH_OFFLINE=1.
import "./env.js"; // must come first: the handlers read their environment at import time
import http from "node:http";
import { installFakes, queue, objects } from "./fakes.js";
import { handler as api } from "../src/handlers/api.js";
import { handler as fuse } from "../src/handlers/fuse.js";
import { handler as feeds } from "../src/handlers/feeds.js";
import { handler as demo } from "../src/handlers/demo.js";
import { worker, aggregateRuns, markFailed } from "../src/handlers/scenario.js";

const PORT = Number(process.env.PORT ?? 8787);

installFakes({
  async startExecution(input: { scenarioId: string; items: any[] }) {
    try {
      const results: any[] = new Array(input.items.length);
      let next = 0;
      await Promise.all(Array.from({ length: 5 }, async () => {
        while (next < input.items.length) {
          const i = next++;
          await new Promise((r) => setImmediate(r)); // let the API keep serving between runs
          results[i] = await worker(input.items[i]);
        }
      }));
      await aggregateRuns({ scenarioId: input.scenarioId, results });
    } catch (error) {
      await markFailed({ scenarioId: input.scenarioId, error: { Error: "WorkerFailed", Cause: String(error) } });
    }
  },
  async invokeAsync(payload) {
    await demo(payload);
  },
});

// SQS -> fuse, like the event source mapping (batch 25)
setInterval(async () => {
  if (!queue.length) return;
  const batch = queue.splice(0, 25);
  const res = await fuse({ Records: batch.map((m) => ({ messageId: m.id, body: m.body })) } as any);
  const failed = new Set(res.batchItemFailures.map((f) => f.itemIdentifier));
  queue.push(...batch.filter((m) => failed.has(m.id))); // redelivered, as SQS would
}, 250);

async function runFeeds() {
  if (process.env.FOGMESH_OFFLINE === "1") return;
  await feeds();
  console.log(`[feeds] Open-Meteo refreshed at ${new Date().toLocaleTimeString()}`);
}
runFeeds();
setInterval(runFeeds, 15 * 60_000);

http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const send = (status: number, headers: Record<string, string>, body: string) => {
    res.writeHead(status, { "access-control-allow-origin": "*", ...headers });
    res.end(body);
  };
  try {
    if (url.pathname === "/config.json") return send(200, { "content-type": "application/json" }, JSON.stringify({ apiBase: "/api", region: "ap-south-1", local: true }));
    if (url.pathname.startsWith("/results/")) {
      const o = objects.get(url.pathname.slice(1));
      return o ? send(200, { "content-type": o.type }, o.body) : send(404, {}, "not found");
    }
    if (!url.pathname.startsWith("/api/")) return send(404, {}, "local mode serves /api, /results and /config.json only");
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const t0 = performance.now();
    const out: any = await api({
      rawPath: url.pathname,
      queryStringParameters: Object.fromEntries(url.searchParams),
      headers: req.headers as Record<string, string>,
      body: chunks.length ? Buffer.concat(chunks).toString() : undefined,
      isBase64Encoded: false,
      requestContext: { http: { method: req.method ?? "GET" } },
    } as any);
    if (process.env.FOGMESH_QUIET !== "1") console.log(`${req.method} ${url.pathname} ${out.statusCode} ${(performance.now() - t0).toFixed(1)}ms`);
    send(out.statusCode, out.headers ?? {}, out.body ?? "");
  } catch (e) {
    console.error(e);
    send(500, { "content-type": "application/json" }, JSON.stringify({ error: "local server error" }));
  }
}).listen(PORT, () => console.log(`FogMesh local backend on http://localhost:${PORT} (in-memory, data is lost on exit)`));
