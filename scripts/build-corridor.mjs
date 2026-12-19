// Builds backend/src/data/corridor.json from data/routes_raw.json (Amazon Location Routes v2 output).
// Run: node scripts/build-corridor.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(new URL("../backend/package.json", import.meta.url));
const h3 = require("h3-js");

const RES = 8;
const STEP_M = 250; // resample polyline to ~250 m spacing
const SAMPLE_EVERY_KM = 15; // weather/air sample point spacing

const raw = JSON.parse(readFileSync(new URL("../data/routes_raw.json", import.meta.url)));
// Extra alternatives forced with waypoints (scripts/fetch-routes.sh), appended after the three Amazon Location alternatives.
try { raw.Routes.push(...JSON.parse(readFileSync(new URL("../data/routes_extra_raw.json", import.meta.url))).Routes); } catch { /* optional */ }

const hav = (a, b) => {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b[1] - a[1]) * r, dLon = (b[0] - a[0]) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};

function resample(line) {
  const out = [line[0]];
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    acc += hav(line[i - 1], line[i]);
    if (acc >= STEP_M) { out.push(line[i]); acc = 0; }
  }
  if (out[out.length - 1] !== line[line.length - 1]) out.push(line[line.length - 1]);
  return out.map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]);
}

const label = (r) => {
  const l = (r.MajorRoadLabels || [])[0];
  return l?.RoadName?.Value || l?.RouteNumber?.Value || "Route";
};
const names = ["Yamuna Expressway", "NH-19 (old Agra road)", "Greater Noida + Yamuna Expressway", "NH-34 via Bulandshahr + Aligarh"];

const samplePoints = [];
const addSample = (pt) => {
  for (const s of samplePoints) if (hav(s, pt) < 8000) return;
  samplePoints.push(pt);
};

const routes = raw.Routes.map((r, idx) => {
  const line = r.Legs.flatMap((l) => l.Geometry.LineString);
  const coords = resample(line);
  // ordered cells along the route with cumulative distance (km) at first entry
  const cells = [];
  const seen = new Set();
  let km = 0;
  let nextSample = 0;
  for (let i = 0; i < coords.length; i++) {
    if (i > 0) km += hav(coords[i - 1], coords[i]) / 1000;
    if (km >= nextSample) { addSample(coords[i]); nextSample += SAMPLE_EVERY_KM; }
    const c = h3.latLngToCell(coords[i][1], coords[i][0], RES);
    let path = [c];
    if (cells.length) {
      try { path = h3.gridPathCells(cells[cells.length - 1].cell, c).slice(1); } catch { path = [c]; }
    }
    for (const p of path) {
      if (seen.has(p)) continue;
      seen.add(p);
      cells.push({ cell: p, km: +km.toFixed(2) });
    }
  }
  addSample(coords[coords.length - 1]);
  return {
    id: `r${idx}`,
    name: names[idx] || label(r),
    roadLabel: label(r),
    distanceKm: +(r.Summary.Distance / 1000).toFixed(1),
    durationMin: +(r.Summary.Duration / 60).toFixed(1),
    coords,
    cells,
  };
});

// Corridor display cells: route cells plus a 1-ring ribbon, each mapped to its nearest sample point.
const corridor = new Map();
for (const r of routes) for (const { cell } of r.cells) for (const c of h3.gridDisk(cell, 1)) {
  if (corridor.has(c)) continue;
  const [lat, lng] = h3.cellToLatLng(c);
  let best = 0, bd = Infinity;
  samplePoints.forEach((s, i) => { const d = hav(s, [lng, lat]); if (d < bd) { bd = d; best = i; } });
  corridor.set(c, best);
}

const out = {
  generatedFrom: "Amazon Location Service Routes v2 (CalculateRoutes), ap-south-1",
  h3Res: RES,
  origin: { name: "New Delhi", lng: 77.209, lat: 28.6139 },
  destination: { name: "Agra", lng: 78.0081, lat: 27.1767 },
  samplePoints: samplePoints.map(([lng, lat]) => ({ lng, lat })),
  routes,
  cells: [...corridor.entries()].map(([cell, sp]) => [cell, sp]),
};
mkdirSync(new URL("../backend/src/data/", import.meta.url), { recursive: true });
writeFileSync(new URL("../backend/src/data/corridor.json", import.meta.url), JSON.stringify(out));
console.log(`routes=${routes.length} routeCells=${routes.map((r) => r.cells.length)} corridorCells=${corridor.size} samplePoints=${samplePoints.length}`);
