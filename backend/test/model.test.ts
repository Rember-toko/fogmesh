import { describe, it, expect } from "vitest";
import { classify, emptyEvidence, fuse, readCell, decay, TAU_FOG_MS, visMetersToIdx, Observation } from "../src/model.js";
import { ROUTES, cellOf, pointAtKm, routesOf } from "../src/corridor.js";
import { optimise } from "../src/optimiser.js";
import { warningsAhead } from "../src/warnings.js";

const obs = (o: Partial<Observation>): Observation => ({
  id: "x", source: "real", kind: "tap_fog", lat: 28, lng: 77, cell: "c", ts: 0, receivedAt: 0, vehicleId: "v", ...o,
});

describe("fusion", () => {
  it("decays fog evidence with ~20 min e-folding", () => {
    const d = decay({ s: 1, w: 1, t: 0 }, TAU_FOG_MS, TAU_FOG_MS);
    expect(d.w).toBeCloseTo(Math.exp(-1), 5);
  });
  it("one fog tap gives low visibility and moderate confidence", () => {
    const ev = fuse(emptyEvidence("c"), obs({}));
    const f = readCell("c", ev, undefined, 0);
    expect(f.visibilityIdx).toBeCloseTo(0.15);
    expect(f.hazardType).toBe("fog");
    expect(f.confidence).toBeGreaterThan(0.4);
    expect(f.sources).toEqual(["real"]);
  });
  it("source filter excludes sim evidence", () => {
    const ev = fuse(emptyEvidence("c"), obs({ source: "sim" }));
    const f = readCell("c", ev, undefined, 0, { include: { real: true, sim: false, env: true } });
    expect(f.visibilityIdx).toBeNull();
    expect(f.hazardType).toBe("unknown");
  });
  it("fog evidence fades after an hour", () => {
    const ev = fuse(emptyEvidence("c"), obs({}));
    const f = readCell("c", ev, undefined, 90 * 60_000);
    expect(f.visibilityIdx).toBeNull();
  });
  it("env smog persists for hours and classifies as smog", () => {
    const env = { sp: 0, pm25: 200, rh: 60, visM: 4000, tempC: 12, t: 0, fetchedAt: 0 };
    const f = readCell("c", undefined, env, 2 * 3600_000);
    expect(f.hazardType).toBe("smog");
    expect(f.pmConfidence).toBeGreaterThan(0.45);
  });
});

describe("classify", () => {
  it("rules", () => {
    expect(classify(0.2, 40, 95).hazardType).toBe("fog");
    expect(classify(0.2, 180, 95).hazardType).toBe("mixed");
    expect(classify(0.2, 180, 50, 0.9).hazardType).toBe("smog");
    expect(classify(0.9, 180, 50).hazardType).toBe("smog");
    expect(classify(0.6, 40, 50).hazardType).toBe("haze");
    expect(classify(0.9, 20, 50).hazardType).toBe("clear");
  });
  it("visibility metres to index", () => {
    expect(visMetersToIdx(50)).toBe(0);
    expect(visMetersToIdx(10000)).toBe(1);
  });
});

describe("routing + warnings", () => {
  it("penalises a route with fog on it", () => {
    const fogCells = new Set(ROUTES[0].cells.slice(50, 80).map((c) => c.cell));
    const fused = (cell: string) => fogCells.has(cell)
      ? readCell(cell, fuse(fuse(emptyEvidence(cell), obs({ cell })), obs({ cell })), undefined, 0)
      : undefined;
    const o = optimise("safety", Date.UTC(2026, 11, 19, 18, 30), null, fused, [], routesOf("delhi-agra"));
    const r0 = o.now.find((r) => r.routeId === "r0")!;
    expect(r0.riskKm).toBeGreaterThan(0);
    expect(o.bestNow).not.toBe("r0");
  });
  it("warns about fog ahead on the route", () => {
    const route = ROUTES[0];
    const target = route.cells[40];
    const ev = fuse(emptyEvidence(target.cell), obs({ cell: target.cell }));
    const start = pointAtKm(route, target.km - 5);
    const { warnings } = warningsAhead(route, start[1], start[0], (c) => (c === target.cell ? readCell(c, ev, undefined, 0) : undefined));
    expect(warnings.length).toBe(1);
    expect(warnings[0].hazardType).toBe("fog");
    expect(warnings[0].distanceKm).toBeGreaterThan(1);
    expect(cellOf(start[1], start[0])).toMatch(/^8/);
  });
  it("calls fog 'dense' only when it is high or severe", () => {
    const route = ROUTES[0];
    const target = route.cells[40];
    const start = pointAtKm(route, target.km - 5);
    const at = (severity: number) => warningsAhead(route, start[1], start[0], (c) => (c === target.cell
      ? { ...readCell(c, fuse(emptyEvidence(c), obs({ cell: c })), undefined, 0), severity, confidence: 0.9 }
      : undefined)).warnings[0];
    expect(at(0.9).title).toBe("Dense fog ahead");
    expect(at(0.45).title).toBe("Fog ahead");
    expect(at(0.45).speak.startsWith("Fog ahead")).toBe(true);
  });
});
