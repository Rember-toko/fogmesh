// Builds the corridor data for every region from Amazon Location Service Routes v2 output (fetched once by
// scripts/fetch-routes.sh into data/*.json). Run: node scripts/build-corridor.mjs
//   backend/src/data/corridor.json  everything the backend needs (routes + cells + sample points + regions)
//   web/src/data/regions.json       the same without the per-cell lists (the web gets hexes from the API)
//
// Regions share one table: H3 cell ids are global, route ids are unique ("r0".., "ba0".., "bw0"..), and sample
// points are numbered across regions. Delhi-Agra is built exactly as before so its ids and numbering never change.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(new URL("../backend/package.json", import.meta.url));
const h3 = require("h3-js");

const STEP_M = 250; // resample polylines to ~250 m spacing
const read = (f) => { try { return JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url))).Routes; } catch { return []; } };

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

const REGIONS = [
  {
    id: "delhi-agra", name: "Delhi – Agra", short: "Delhi–Agra", res: 8, sampleEveryKm: 15, sampleMinGapM: 8000,
    view: { longitude: 77.62, latitude: 27.92, zoom: 7.6 }, interpolate: false, lookaheadKm: 12,
    demo: { routeId: "r0", fogKm: 72, halfWidthKm: 3.5, startKm: 44, spacingKm: 2.6, wrapKm: 120, kmPerTick: 0.25 },
    trips: [{
      id: "da", name: "Delhi → Agra", origin: { name: "New Delhi", lng: 77.209, lat: 28.6139 }, destination: { name: "Agra", lng: 78.0081, lat: 27.1767 },
      raw: [...read("routes_raw.json"), ...read("routes_extra_raw.json")], prefix: "r",
      names: ["Yamuna Expressway", "NH-19 (old Agra road)", "Greater Noida + Yamuna Expressway", "NH-34 via Bulandshahr + Aligarh"],
    }],
  },
  {
    id: "bangalore", name: "Bengaluru", short: "Bengaluru", res: 9, sampleEveryKm: 6, sampleMinGapM: 4500,
    view: { longitude: 77.64, latitude: 13.03, zoom: 10.4 }, interpolate: true, lookaheadKm: 5,
    // city-wide coverage: every small hex within this radius of the centre, plus a ribbon around each route
    city: { lng: 77.6100, lat: 12.9600, radiusKm: 10 },
    demo: { routeId: "bw0", fogKm: 15.6, halfWidthKm: 1.8, startKm: 6, spacingKm: 0.9, wrapKm: 26, kmPerTick: 0.12 }, // lake fog over Bellandur on the ORR (bw0, bw2, bw3 pass it; bw1 does not)
    trips: [
      {
        id: "air", name: "City ↔ Airport", origin: { name: "MG Road", lng: 77.6066, lat: 12.9755 }, destination: { name: "Kempegowda Airport", lng: 77.7068, lat: 13.1989 },
        raw: [...read("blr_air_raw.json"), ...read("blr_air_extra_raw.json")], prefix: "ba",
        names: ["NH-44 Bellary Road", "NH-44 + airport approach road", "Hennur–Bagalur Road (SH-104)"],
      },
      {
        id: "wf", name: "Electronic City ↔ Whitefield", origin: { name: "Electronic City", lng: 77.6648, lat: 12.8456 }, destination: { name: "Whitefield (ITPL)", lng: 77.7375, lat: 12.9871 },
        raw: [...read("blr_wf_raw.json"), ...read("blr_wf_extra_raw.json")], prefix: "bw",
        names: ["ORR via Silk Board + Bellandur", "Koramangala + Old Airport Road", "Haralur Road + ORR", "Sarjapur – Varthur Road"],
      },
    ],
  },
];

const samplePoints = []; // { lng, lat, region }
const routes = [];
const cells = []; // [cell, nearestSamplePoint]
const outRegions = [];

for (const reg of REGIONS) {
  const regionSps = [];
  const addSample = (pt) => {
    for (const i of regionSps) if (hav([samplePoints[i].lng, samplePoints[i].lat], pt) < reg.sampleMinGapM) return;
    regionSps.push(samplePoints.length);
    samplePoints.push({ lng: pt[0], lat: pt[1], region: reg.id });
  };
  const regRoutes = [];
  for (const trip of reg.trips) {
    trip.raw.forEach((r, idx) => {
      const coords = resample(r.Legs.flatMap((l) => l.Geometry.LineString));
      const rc = [], seen = new Set();
      let km = 0, nextSample = 0;
      for (let i = 0; i < coords.length; i++) {
        if (i > 0) km += hav(coords[i - 1], coords[i]) / 1000;
        if (km >= nextSample) { addSample(coords[i]); nextSample += reg.sampleEveryKm; }
        const c = h3.latLngToCell(coords[i][1], coords[i][0], reg.res);
        let path = [c];
        if (rc.length) { try { path = h3.gridPathCells(rc[rc.length - 1].cell, c).slice(1); } catch { path = [c]; } }
        for (const p of path) { if (seen.has(p)) continue; seen.add(p); rc.push({ cell: p, km: +km.toFixed(2) }); }
      }
      addSample(coords[coords.length - 1]);
      const route = {
        id: `${trip.prefix}${idx}`, region: reg.id, trip: trip.id, name: trip.names[idx] || label(r), roadLabel: label(r),
        distanceKm: +(r.Summary.Distance / 1000).toFixed(1), durationMin: +(r.Summary.Duration / 60).toFixed(1), coords, cells: rc,
      };
      routes.push(route); regRoutes.push(route);
    });
  }
  // Display cells: route cells + ribbon (1 ring at res 8, 2 rings for the small res-9 hexes), plus a city disk.
  const set = new Set();
  for (const r of regRoutes) for (const { cell } of r.cells) for (const c of h3.gridDisk(cell, reg.res >= 9 ? 2 : 1)) set.add(c);
  if (reg.city) {
    const centre = h3.latLngToCell(reg.city.lat, reg.city.lng, reg.res);
    const k = Math.ceil(reg.city.radiusKm / (h3.getHexagonEdgeLengthAvg(reg.res, "km") * 1.5));
    for (const c of h3.gridDisk(centre, k)) {
      const [lat, lng] = h3.cellToLatLng(c);
      if (hav([reg.city.lng, reg.city.lat], [lng, lat]) <= reg.city.radiusKm * 1000) set.add(c);
    }
    // weather/air sample grid across the city disk (Open-Meteo is ~1-10 km resolution, so ~6 km spacing is enough)
    const dLat = 6 / 111, dLng = 6 / (111 * Math.cos(reg.city.lat * Math.PI / 180));
    for (let la = reg.city.lat - reg.city.radiusKm / 111; la <= reg.city.lat + reg.city.radiusKm / 111; la += dLat)
      for (let ln = reg.city.lng - dLng * 2; ln <= reg.city.lng + dLng * 2; ln += dLng)
        if (hav([reg.city.lng, reg.city.lat], [ln, la]) <= reg.city.radiusKm * 1000) addSample([+ln.toFixed(4), +la.toFixed(4)]);
  }
  for (const c of set) {
    const [lat, lng] = h3.cellToLatLng(c);
    let best = regionSps[0], bd = Infinity;
    for (const i of regionSps) { const d = hav([samplePoints[i].lng, samplePoints[i].lat], [lng, lat]); if (d < bd) { bd = d; best = i; } }
    cells.push([c, best]);
  }
  const lats = [], lngs = [];
  for (const c of set) { const [la, ln] = h3.cellToLatLng(c); lats.push(la); lngs.push(ln); }
  const pad = 0.15;
  outRegions.push({
    id: reg.id, name: reg.name, short: reg.short, h3Res: reg.res, view: reg.view, interpolate: reg.interpolate, lookaheadKm: reg.lookaheadKm,
    bbox: [+(Math.min(...lngs) - pad).toFixed(3), +(Math.min(...lats) - pad).toFixed(3), +(Math.max(...lngs) + pad).toFixed(3), +(Math.max(...lats) + pad).toFixed(3)],
    demo: reg.demo, samplePoints: regionSps, cellCount: set.size,
    trips: reg.trips.map((t) => ({ id: t.id, name: t.name, origin: t.origin, destination: t.destination, routeIds: regRoutes.filter((r) => r.trip === t.id).map((r) => r.id) })),
  });
  console.log(`${reg.id}: routes=${regRoutes.length} cells=${set.size} samplePoints=${regionSps.length}`);
}

const first = outRegions[0].trips[0];
const out = {
  generatedFrom: "Amazon Location Service Routes v2 (CalculateRoutes), ap-south-1",
  h3Res: outRegions[0].h3Res, origin: first.origin, destination: first.destination, // legacy single-corridor fields
  regions: outRegions, samplePoints, routes, cells,
};
mkdirSync(new URL("../backend/src/data/", import.meta.url), { recursive: true });
writeFileSync(new URL("../backend/src/data/corridor.json", import.meta.url), JSON.stringify(out));
mkdirSync(new URL("../web/src/data/", import.meta.url), { recursive: true });
writeFileSync(new URL("../web/src/data/regions.json", import.meta.url), JSON.stringify({
  regions: outRegions, samplePoints, routes: routes.map(({ cells, ...r }) => ({ ...r, cellIds: cells.map((c) => c.cell) })),
}));
console.log(`total: routes=${routes.length} cells=${cells.length} samplePoints=${samplePoints.length}`);
