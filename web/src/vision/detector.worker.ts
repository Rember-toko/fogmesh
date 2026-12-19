/// <reference lib="webworker" />
// On-device object detection (DETR-family, D-FINE) with ONNX Runtime Web. Runs off the main thread.
// Both models take pixel_values[1,3,640,640] RGB 0..1 and return logits[1,300,C] + pred_boxes[1,300,4] (cx,cy,w,h, 0..1).
import * as ort from "onnxruntime-web";
import type { Det, ModelSpec, WorkerIn, WorkerOut } from "./types";

const SIZE = 640;
const sessions = new Map<string, { s: ort.InferenceSession; spec: ModelSpec; bytes: Uint8Array; ep: "webgpu" | "wasm" }>();
let provider: "webgpu" | "wasm" = "wasm";
const bench_ms: Record<string, Record<string, number>> = {};
const buffers = new Map<number, { ctx: OffscreenCanvasRenderingContext2D; data: Float32Array }>();

async function fetchOk(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  if ((r.headers.get("content-type") ?? "").includes("text/html")) throw new Error(`${url}: not a model file`); // SPA fallback
  return r;
}

const post = (m: WorkerOut) => (self as unknown as Worker).postMessage(m);

async function init(models: ModelSpec[], wasmBase: string, prefer: "webgpu" | "wasm") {
  ort.env.wasm.wasmPaths = wasmBase;
  ort.env.wasm.numThreads = (self as any).crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  ort.env.logLevel = "error";
  const canGpu = prefer === "webgpu" && !!(navigator as any).gpu && !!(await (navigator as any).gpu.requestAdapter().catch(() => null));
  const t0 = performance.now();
  const failed: string[] = [];
  const zero = new ort.Tensor("float32", new Float32Array(3 * SIZE * SIZE), [1, 3, SIZE, SIZE]);
  const opts = (ep: string): ort.InferenceSession.SessionOptions => ({ executionProviders: [ep], graphOptimizationLevel: "all" });
  /** median of 3 timed runs after one warm-up; Infinity if the backend cannot run this model */
  const bench = async (s: ort.InferenceSession) => {
    try {
      await s.run({ pixel_values: zero });
      const t: number[] = [];
      for (let i = 0; i < 3; i++) { const a = performance.now(); await s.run({ pixel_values: zero }); t.push(performance.now() - a); }
      return t.sort((a, b) => a - b)[1];
    } catch (e) { console.warn("backend failed", e); return Infinity; }
  };
  let done = 0;
  for (const spec of models) {
    try {
      const bytes = new Uint8Array(await (await fetchOk(spec.url)).arrayBuffer());
      // Try both backends on this device and keep the faster one (WebGPU is not always faster on integrated GPUs).
      const cands: { ep: "webgpu" | "wasm"; s: ort.InferenceSession; ms: number }[] = [];
      const wasm = await ort.InferenceSession.create(bytes, opts("wasm"));
      cands.push({ ep: "wasm", s: wasm, ms: await bench(wasm) });
      if (canGpu) {
        try { const g = await ort.InferenceSession.create(bytes, opts("webgpu")); cands.push({ ep: "webgpu", s: g, ms: await bench(g) }); }
        catch (e) { console.warn("webgpu unavailable for", spec.id, e); }
      }
      cands.sort((a, b) => a.ms - b.ms);
      if (!Number.isFinite(cands[0].ms)) throw new Error("no backend can run this model");
      for (const c of cands.slice(1)) await c.s.release().catch(() => {});
      sessions.set(spec.id, { s: cands[0].s, spec, bytes, ep: cands[0].ep });
      bench_ms[spec.id] = Object.fromEntries(cands.map((c) => [c.ep, Math.round(c.ms)]));
    } catch (e) {
      console.warn(`model ${spec.id} unavailable`, e);
      failed.push(spec.id); // one missing model must not take the other one down
    }
    post({ type: "progress", loaded: ++done, total: models.length });
  }
  if (!sessions.size) throw new Error("Could not load the detection models.");
  provider = [...sessions.values()].every((m) => m.ep === "webgpu") ? "webgpu" : "wasm";
  post({ type: "ready", provider, loadMs: Math.round(performance.now() - t0), loaded: [...sessions.keys()], failed, bench: bench_ms, threads: ort.env.wasm.numThreads as number });
}

/** Stretch the frame to size×size (like the models' image processor) and convert to CHW float 0..1. */
function toTensor(bmp: ImageBitmap, size: number) {
  let b = buffers.get(size);
  if (!b) {
    const c = new OffscreenCanvas(size, size);
    b = { ctx: c.getContext("2d", { willReadFrequently: true })!, data: new Float32Array(3 * size * size) };
    buffers.set(size, b);
  }
  b.ctx.drawImage(bmp, 0, 0, size, size);
  const px = b.ctx.getImageData(0, 0, size, size).data;
  const n = size * size, d = b.data;
  for (let i = 0, j = 0; i < n; i++, j += 4) { d[i] = px[j] / 255; d[n + i] = px[j + 1] / 255; d[2 * n + i] = px[j + 2] / 255; }
  return new ort.Tensor("float32", d, [1, 3, size, size]);
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const iou = (a: number[], b: number[]) => {
  const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]), x1 = Math.min(a[2], b[2]), y1 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter + 1e-9);
};

function decode(spec: ModelSpec, logits: Float32Array, boxes: Float32Array, C: number, threshold: number): Det[] {
  const out: Det[] = [];
  const Q = boxes.length / 4;
  for (let q = 0; q < Q; q++) {
    let best = -1, bs = -Infinity;
    for (let c = 0; c < C; c++) {
      if (spec.keep && !spec.keep[c]) continue;
      const v = logits[q * C + c];
      if (v > bs) { bs = v; best = c; }
    }
    if (best < 0) continue;
    const score = sigmoid(bs);
    if (score < threshold) continue;
    const [cx, cy, w, h] = [boxes[q * 4], boxes[q * 4 + 1], boxes[q * 4 + 2], boxes[q * 4 + 3]];
    out.push({ model: spec.id, cls: best, label: spec.labels[best] ?? String(best), group: spec.groups?.[best] ?? spec.labels[best], score, box: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2] });
  }
  // DETR-family models are NMS-free in principle, but D-FINE nano returns some near-duplicate queries.
  out.sort((a, b) => b.score - a.score);
  const kept: Det[] = [];
  const inside = (a: number[], b: number[]) => a[0] >= b[0] - 0.01 && a[1] >= b[1] - 0.01 && a[2] <= b[2] + 0.01 && a[3] <= b[3] + 0.01;
  for (const d of out) if (!kept.some((k) => k.group === d.group && (iou(k.box, d.box) > 0.5 || inside(d.box, k.box)))) kept.push(d);
  return kept.slice(0, 60);
}

/** Run one model; if its WebGPU session fails at execution time, rebuild it on WASM once and retry. */
async function runOn(id: string, x: ort.Tensor) {
  const m = sessions.get(id)!;
  try {
    return await m.s.run({ pixel_values: x });
  } catch (e) {
    if (m.ep !== "webgpu") throw e;
    console.warn(`${id}: WebGPU execution failed, using WASM`, e);
    await m.s.release().catch(() => {});
    m.s = await ort.InferenceSession.create(m.bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    m.ep = "wasm";
    return await m.s.run({ pixel_values: x });
  }
}

async function detect(id: number, bmp: ImageBitmap, use: string[], threshold: number, size: number) {
  const t0 = performance.now();
  const tensors = new Map<number, ort.Tensor>();
  const input = (s: number) => { if (!tensors.has(s)) tensors.set(s, toTensor(bmp, s)); return tensors.get(s)!; };
  const ms: Record<string, number> = {};
  const dets: Det[] = [];
  for (const mid of use) {
    const m = sessions.get(mid);
    if (!m) continue;
    const t = performance.now();
    const r = await runOn(mid, input(m.spec.fixedSize ?? size));
    const lo = r.logits, bo = r.pred_boxes;
    const C = lo.dims[2];
    dets.push(...decode(m.spec, lo.data as Float32Array, bo.data as Float32Array, C, Math.max(m.spec.threshold ?? 0, threshold)));  // the user's slider is a floor for every model
    ms[mid] = Math.round(performance.now() - t);
    lo.dispose?.(); bo.dispose?.();
  }
  bmp.close();
  post({ type: "result", id, dets, ms, totalMs: Math.round(performance.now() - t0) });
}

self.onmessage = (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  const fail = (err: unknown) => post({ type: "error", message: String((err as Error)?.message ?? err) });
  if (m.type === "init") init(m.models, m.wasmBase, m.prefer).catch(fail);
  else if (m.type === "detect") detect(m.id, m.bitmap, m.use, m.threshold, m.size ?? SIZE).catch(fail);
};
