// Load and latency benchmark for a FogMesh deployment (or local mode).
//   npx tsx scripts/loadtest.mts http://localhost:8787 --users 20 --seconds 60
//   npx tsx scripts/loadtest.mts <SiteUrl> --users 20 --seconds 60
// Each virtual user acts like a phone on the Yamuna Expressway: position every 3 s, hazards every 5 s and
// now and then a report. Everything it sends is tagged source=sim, with vehicle ids "load-*", so it never pollutes REAL data.
// Afterwards it measures tap-to-map: how long until a report is visible in GET /api/hazards.
// Stay within the API stage throttle (50 rps, burst 100): 20 users is about 12 rps.
import { latLngToCell } from "h3-js";
import corridor from "../backend/src/data/corridor.json" with { type: "json" };

const args = process.argv.slice(2);
const base = (args.find((a) => !a.startsWith("--")) ?? "http://localhost:8787").replace(/\/+$/, "");
const flag = (name: string, def: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const USERS = flag("users", 20), SECONDS = flag("seconds", 60);
const route = (corridor as any).routes.find((r: any) => r.id === "r0");
const coords: [number, number][] = route.coords;

type Sample = { route: string; ms: number; ok: boolean };
const samples: Sample[] = [];
async function call(name: string, path: string, body?: unknown) {
  const t0 = performance.now();
  let ok = false;
  try {
    const r = await fetch(base + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    await r.arrayBuffer();
    ok = r.status < 400;
    return r;
  } catch {
    return null;
  } finally {
    samples.push({ route: name, ms: performance.now() - t0, ok });
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : NaN;
};

async function user(i: number, until: number) {
  let idx = Math.floor((i / USERS) * coords.length);
  let tick = 0;
  await sleep(Math.random() * 3000);
  while (Date.now() < until) {
    idx = (idx + 3) % coords.length;
    const [lng, lat] = coords[idx];
    const vehicleId = `load-${i}`;
    await call("POST /position", "/api/position", { vehicleId, lat, lng, routeId: "r0", source: "sim" });
    if (tick % 2 === 0) await call("GET /hazards", "/api/hazards");
    if (tick % 5 === 0) await call("POST /observations", "/api/observations", { source: "sim", kind: "sim_probe", visibilityIdx: 0.8, lat, lng, vehicleId });
    tick++;
    await sleep(3000);
  }
}

async function tapToMap(n: number) {
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const [lng, lat] = coords[Math.floor(((k + 0.5) / n) * coords.length)];
    const t0 = performance.now();
    const r = await call("POST /observations", "/api/observations", { source: "sim", kind: "tap_fog", lat, lng, vehicleId: `load-tap-${k}` });
    if (!r?.ok) continue;
    const cell = cellOfLatLng(lat, lng);
    for (let tries = 0; tries < 60; tries++) {
      const h = await fetch(`${base}/api/hazards?sources=sim&t=${Date.now()}`).then((x) => x.json()).catch(() => null);
      // A fresh tap_fog turns its cell into fog (type code 3) or mixed (5)
      const near = h?.cells?.some((c: any[]) => (c[3] === 3 || c[3] === 5) && c[0] === cell);
      if (near) { out.push(performance.now() - t0); break; }
      await sleep(250);
    }
  }
  return out;
}

const cellOfLatLng = (lat: number, lng: number) => latLngToCell(+lat.toFixed(4), +lng.toFixed(4), 8);

console.log(`FogMesh load test → ${base}  users=${USERS}  duration=${SECONDS}s`);
const until = Date.now() + SECONDS * 1000;
const started = Date.now();
await Promise.all(Array.from({ length: USERS }, (_, i) => user(i, until)));
const elapsed = (Date.now() - started) / 1000;

console.log(`\n${samples.length} requests in ${elapsed.toFixed(0)} s = ${(samples.length / elapsed).toFixed(1)} req/s`);
console.log("route                 count  errors   p50 ms   p95 ms   p99 ms");
for (const name of [...new Set(samples.map((s) => s.route))]) {
  const xs = samples.filter((s) => s.route === name);
  const ms = xs.map((s) => s.ms);
  console.log(`${name.padEnd(20)} ${String(xs.length).padStart(6)} ${String(xs.filter((s) => !s.ok).length).padStart(7)} ${pct(ms, 50).toFixed(0).padStart(8)} ${pct(ms, 95).toFixed(0).padStart(8)} ${pct(ms, 99).toFixed(0).padStart(8)}`);
}

console.log("\nTap-to-map (report accepted → cell shows fog in GET /api/hazards), 10 probes:");
const t2m = await tapToMap(10);
console.log(t2m.length
  ? `  seen ${t2m.length}/10 · p50 ${pct(t2m, 50).toFixed(0)} ms · max ${Math.max(...t2m).toFixed(0)} ms (includes polling every 250 ms)`
  : "  no report became visible within 15 s");
console.log("\nClean up afterwards with POST /api/demo/reset (clears SIM evidence only).");
