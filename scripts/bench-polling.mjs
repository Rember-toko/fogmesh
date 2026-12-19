// What one polling client costs on the Bengaluru hazard map, three ways:
//   naive   : full map every poll, uncompressed (what a simple client would do)
//   gzip+304: full map, gzip, conditional GET (ETag)
//   layers  : base layer (conditional GET) + live layer, gzip  <- what the app does
// Bytes are counted as they would go over the wire (gzip size for 200s, ~200 B for a 304).
// Usage: node scripts/bench-polling.mjs [baseUrl] [polls] [intervalMs]
import { gzipSync } from "node:zlib";
const base = process.argv[2] ?? "http://localhost:8787";
const polls = Number(process.argv[3] ?? 20), gap = Number(process.argv[4] ?? 3000);
const R = "region=bangalore";
const tags = new Map();
async function get(path, conditional = true) {
  const prev = conditional ? tags.get(path) : undefined;
  const t0 = performance.now();
  const r = await fetch(base + path, { headers: { "accept-encoding": "identity", ...(prev ? { "if-none-match": prev } : {}) } });
  const text = r.status === 304 ? "" : await r.text();
  if (r.status === 200 && r.headers.get("etag")) tags.set(path, r.headers.get("etag"));
  return { status: r.status, raw: text.length, wire: r.status === 304 ? 200 : gzipSync(text).length, ms: performance.now() - t0 };
}
const tot = { naive: 0, gz304: 0, layers: 0, n304: 0, base304: 0, liveRaw: 0, ms: [] };
for (let i = 0; i < polls; i++) {
  const full = await get(`/api/hazards?${R}`, false);
  tot.naive += full.raw;
  const cond = await get(`/api/hazards?${R}&probe=1`); // separate cache key for the gzip+304 client
  tot.gz304 += cond.wire; if (cond.status === 304) tot.n304++;
  const [b, l] = await Promise.all([get(`/api/hazards?${R}&layer=base`), get(`/api/hazards?${R}&layer=live`)]);
  tot.layers += b.wire + l.wire; if (b.status === 304) tot.base304++; tot.liveRaw += l.raw; tot.ms.push(Math.max(b.ms, l.ms));
  if (i < polls - 1) await new Promise((res) => setTimeout(res, gap));
}
tot.ms.sort((a, b) => a - b);
const kb = (b) => (b / 1024).toFixed(1) + " KB";
console.log(JSON.stringify({
  polls, intervalMs: gap,
  naive: kb(tot.naive), gzipAnd304: kb(tot.gz304), twoLayers: kb(tot.layers),
  savingVsNaive: (100 * (1 - tot.layers / tot.naive)).toFixed(1) + "%",
  fullMap304s: `${tot.n304}/${polls}`, base304s: `${tot.base304}/${polls}`, avgLiveLayerRaw: kb(tot.liveRaw / polls), p50ms: tot.ms[Math.floor(polls / 2)].toFixed(1),
}));
