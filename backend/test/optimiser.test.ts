import { describe, it, expect } from "vitest";
import { optimise, fogFormation, sampleAt, Forecast, ForecastPoint, RoadHazard } from "../src/optimiser.js";
import { routesOf, SAMPLE_POINTS, CELL_TO_SP } from "../src/corridor.js";
const ROUTES = routesOf("delhi-agra");
import { FusedCell } from "../src/model.js";

const NOW = Date.UTC(2026, 11, 19, 18, 30); // 00:00 IST, a winter night
const H = 3600_000;

/** Flat forecast for every sample point, optionally overridden per point. */
function forecast(base: Partial<Record<keyof Omit<ForecastPoint, "sp" | "time">, number | null>>, per: (sp: number, hour: number) => Partial<typeof base> = () => ({})): Forecast {
  return {
    fetchedAt: NOW,
    points: SAMPLE_POINTS.map((_, sp) => {
      const time = Array.from({ length: 8 }, (_, h) => NOW + h * H);
      const val = (k: keyof typeof base, h: number) => ({ visM: 20000, rh: 60, dewC: 5, tempC: 15, windKmh: 10, pm25: 60, ...base, ...per(sp, h) })[k] ?? null;
      return {
        sp, time,
        visM: time.map((_, h) => val("visM", h)), rh: time.map((_, h) => val("rh", h)), dewC: time.map((_, h) => val("dewC", h)),
        tempC: time.map((_, h) => val("tempC", h)), windKmh: time.map((_, h) => val("windKmh", h)), pm25: time.map((_, h) => val("pm25", h)),
      };
    }),
  };
}
const noCrowd = () => undefined;
const r0 = ROUTES.find((r) => r.id === "r0")!;
const r1 = ROUTES.find((r) => r.id === "r1")!;
/** Sample points used only by r0 (the Yamuna Expressway) and not by r1. */
const r0Only = new Set([...new Set(r0.cells.map((c) => CELL_TO_SP.get(c.cell)!))].filter((sp) => !r1.cells.some((c) => CELL_TO_SP.get(c.cell) === sp)));

describe("route optimiser", () => {
  it("interpolates the forecast between hours", () => {
    const p = forecast({}, (_, h) => ({ visM: h === 0 ? 1000 : 3000 })).points[0];
    expect(sampleAt(p, NOW + H / 2)!.visM).toBeCloseTo(2000);
  });

  it("fog-formation index is high for saturated, calm night air and zero when dry", () => {
    expect(fogFormation({ tempC: 9, dewC: 8.5, rh: 97, windKmh: 3, visM: null, pm25: null }, NOW)).toBeGreaterThan(0.7);
    expect(fogFormation({ tempC: 20, dewC: 5, rh: 40, windKmh: 3, visM: null, pm25: null }, NOW)).toBe(0);
  });

  it("with clear weather everywhere it recommends the fastest route", () => {
    const o = optimise("safety", NOW, forecast({}), noCrowd);
    const fastest = [...ROUTES].sort((a, b) => a.durationMin - b.durationMin)[0];
    expect(o.bestNow).toBe(fastest.id);
    expect(o.now.every((m) => m.riskKm < 0.01)).toBe(true);
  });

  it("forecast fog on the expressway makes Safety first switch away from it", () => {
    expect(r0Only.size).toBeGreaterThan(0);
    const o = optimise("safety", NOW, forecast({}, (sp) => (r0Only.has(sp) ? { visM: 150 } : {})), noCrowd);
    expect(o.bestNow).not.toBe("r0");
    const m0 = o.now.find((m) => m.routeId === "r0")!;
    expect(m0.lowVisKm).toBeGreaterThan(5);
    expect(m0.worstStretch?.cause).toBe("forecast fog");
    expect(o.why).toMatch(/forecast low visibility/);
  });

  it("finds a later departure when fog lifts in a few hours", () => {
    const fc = forecast({}, (sp, h) => (h < 3 ? { visM: 120 } : {}));
    const o = optimise("safety", NOW, fc, noCrowd);
    expect(o.bestDeparture.departInH).toBeGreaterThanOrEqual(3);
    expect(o.bestDeparture.riskKmSaved).toBeGreaterThan(1);
  });

  it("live crowd fog counts near the start but fades for cells reached much later", () => {
    const near = r0.cells[5].cell, far = r0.cells[r0.cells.length - 5].cell;
    const fogCell = (c: string): FusedCell => ({ cell: c, visibilityIdx: 0.1, visConfidence: 0.9, pm25: null, pmConfidence: 0, rh: null, hazardType: "fog", severity: 1, confidence: 0.9, sources: ["real"], envStale: false });
    const a = optimise("safety", NOW, forecast({}), (c) => (c === near ? fogCell(c) : undefined)).now.find((m) => m.routeId === "r0")!;
    const b = optimise("safety", NOW, forecast({}), (c) => (c === far ? fogCell(c) : undefined)).now.find((m) => m.routeId === "r0")!;
    expect(a.crowdRiskKm).toBeGreaterThan(b.crowdRiskKm * 5);
  });

  it("Health first prefers lower PM2.5 exposure", () => {
    const fc = forecast({}, (sp) => (r0Only.has(sp) ? { pm25: 300 } : { pm25: 80 }));
    const o = optimise("health", NOW, fc, noCrowd);
    expect(o.bestNow).not.toBe("r0");
    const m0 = o.now.find((m) => m.routeId === "r0")!;
    expect(m0.veryPoorAirKm).toBeGreaterThan(5);
  });

  it("reported potholes add a penalty to the route they are on", () => {
    const cell = r0.cells[40].cell;
    const hz: RoadHazard[] = Array.from({ length: 3 }, (_, i) => ({ id: `h${i}`, kind: "pothole", cell, lat: 0, lng: 0, confidence: 0.9, source: "real", t: NOW }));
    const base = optimise("safety", NOW, forecast({}), noCrowd).now.find((m) => m.routeId === "r0")!;
    const withHz = optimise("safety", NOW, forecast({}), noCrowd, hz).now.find((m) => m.routeId === "r0")!;
    expect(withHz.roadHazards).toBe(3);
    expect(withHz.cost - base.cost).toBeCloseTo(6, 1);
  });

  it("works without a forecast (falls back to crowd data only)", () => {
    const o = optimise("safety", NOW, null, noCrowd);
    expect(o.now).toHaveLength(ROUTES.length);
    expect(o.forecastAt).toBeNull();
  });
});

describe("route optimiser: data hygiene", () => {
  it("returns no sample outside the forecast window instead of reusing its last hour", () => {
    const p = forecast({}).points[0];
    expect(sampleAt(p, NOW + 3 * H)).not.toBeNull();
    expect(sampleAt(p, NOW + 9 * H)).toBeNull(); // window ends at +7 h, 1 h tolerance
    expect(sampleAt(p, NOW - 2 * H)).toBeNull();
  });

  it("segment lengths add up to the route length", () => {
    const o = optimise("safety", NOW, forecast({ visM: 100 }), noCrowd); // dense fog everywhere: every km is risky
    for (const m of o.now) expect(m.lowVisKm).toBeCloseTo(m.distanceKm, 0);
  });

  it("ignores moving vehicles and expires animals, but keeps potholes", () => {
    const cell = r0.cells[Math.floor(r0.cells.length / 2)];
    const hz = (kind: RoadHazard["kind"], ageMin: number): RoadHazard => ({ id: kind, kind, cell: cell.cell, lat: 0, lng: 0, confidence: 0.9, source: "sim", t: NOW - ageMin * 60_000 });
    const count = (h: RoadHazard[]) => optimise("safety", NOW, forecast({}), noCrowd, h).now.find((m) => m.routeId === "r0")!.roadHazards;
    expect(count([hz("vehicle", 0)])).toBe(0);
    expect(count([hz("animal", 0)])).toBe(0); // reaching mid-route takes > 30 min, so the animal has gone
    expect(count([hz("pothole", 0)])).toBe(1);
  });
});
