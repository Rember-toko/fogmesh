import { describe, expect, it } from "vitest";
import { instruction, internals, Hourly, Track, LngLat } from "../src/nav";

const { weatherHazards, score, cumulative, keyOf } = internals;
const H = 3600_000;
const T0 = Date.UTC(2026, 11, 20, 0);

/** A forecast with the same values for 12 hours, overridable per field. */
function hourly(v: Partial<Record<keyof Omit<Hourly, "time">, number | null>>): Hourly {
  const time = Array.from({ length: 12 }, (_, i) => T0 + i * H);
  const f = (x: number | null | undefined, d: number | null) => time.map(() => (x === undefined ? d : x));
  return { time, visM: f(v.visM, 20000), rainMm: f(v.rainMm, 0), code: f(v.code, 1), rh: f(v.rh, 60), spreadC: f(v.spreadC, 8), pm25: f(v.pm25, 30) };
}

/** A straight 20 km track going east, 20 minutes in traffic. */
function track(km = 20, min = 20, lat = 12.9): Track {
  const n = 201, coords: LngLat[] = Array.from({ length: n }, (_, i) => [77.5 + (km / 108.5) * (i / (n - 1)), lat]);
  return { coords, cumKm: cumulative(coords), trafficMin: min, roadAt: () => "Test Road" };
}

describe("turn-by-turn text from Amazon Location steps", () => {
  const road = (v: string) => ({ RoadName: [{ Language: "en", Value: v }] });
  it("turns, departures and arrivals", () => {
    expect(instruction({ Type: "Turn", NextRoad: road("Hosur Road"), TurnStepDetails: { SteeringDirection: "Right", TurnIntensity: "Typical" } }))
      .toMatchObject({ text: "Turn right onto Hosur Road", icon: "right", road: "Hosur Road" });
    expect(instruction({ Type: "Depart", NextRoad: road("MG Road") }).text).toBe("Head out on MG Road");
    expect(instruction({ Type: "Arrive" })).toMatchObject({ text: "You have arrived", icon: "arrive" });
  });
  it("roundabout exits use ordinals", () => {
    expect(instruction({ Type: "RoundaboutExit", RoundaboutExitStepDetails: { RelativeExit: 2 } }).text).toBe("At the roundabout, take the 2nd exit");
    expect(instruction({ Type: "RoundaboutExit", RoundaboutExitStepDetails: { RelativeExit: 11 } }).text).toBe("At the roundabout, take the 11th exit");
  });
});

describe("weather hazard rules", () => {
  it("grades fog by forecast visibility, with a safe speed", () => {
    expect(weatherHazards(hourly({ visM: 300 }), T0)).toEqual([expect.objectContaining({ kind: "fog", level: "high", safeKmh: 40 })]);
    expect(weatherHazards(hourly({ visM: 100 }), T0)[0]).toMatchObject({ level: "severe", safeKmh: 25 });
    expect(weatherHazards(hourly({}), T0)).toEqual([]);
  });
  it("flags likely fog from saturated air before visibility drops", () => {
    expect(weatherHazards(hourly({ rh: 97, spreadC: 0.5 }), T0)[0]).toMatchObject({ kind: "fog", level: "low" });
  });
  it("storms, heavy rain and smog", () => {
    expect(weatherHazards(hourly({ code: 95 }), T0)[0]).toMatchObject({ kind: "storm" });
    expect(weatherHazards(hourly({ rainMm: 8 }), T0)[0]).toMatchObject({ kind: "rain", level: "high" });
    expect(weatherHazards(hourly({ pm25: 160 }), T0)[0]).toMatchObject({ kind: "smog", level: "high" });
  });
  it("reads the forecast for the time the driver gets there", () => {
    const h = hourly({});
    h.visM[1] = 200; // fog forms in the next hour
    expect(weatherHazards(h, T0)).toEqual([]);
    expect(weatherHazards(h, T0 + H)[0]).toMatchObject({ kind: "fog", level: "high" });
    expect(weatherHazards(h, T0 + 0.5 * H)).toEqual([]); // interpolated: still about 10 km halfway there
  });
});

describe("route scoring", () => {
  it("fog along a route adds safe-speed minutes and risk", () => {
    const t = track();
    const fog = new Map<string, Hourly>(), clear = new Map<string, Hourly>();
    for (const p of t.coords) { fog.set(keyOf(p), hourly(p[0] > 77.6 ? { visM: 120 } : {})); clear.set(keyOf(p), hourly({})); }
    const a = score(t, clear, new Map(), T0, "safety", T0), b = score(t, fog, new Map(), T0, "safety", T0);
    expect(a.stretches).toEqual([]);
    expect(a.etaMin).toBe(20);
    expect(b.stretches[0]).toMatchObject({ kind: "fog", level: "severe", source: "weather" });
    expect(b.weatherMin).toBeGreaterThan(5);
    expect(b.cost).toBeGreaterThan(a.cost + 10);
  });
  it("Safest avoids a foggy shortcut that Fastest takes", () => {
    const short = track(15, 15, 12.9), long = track(20, 22, 13.0);
    const wx = new Map<string, Hourly>();
    for (const p of short.coords) wx.set(keyOf(p), hourly({ visM: 120 }));
    for (const p of long.coords) wx.set(keyOf(p), hourly({}));
    const pick = (priority: "safety" | "time") => {
      const s = score(short, wx, new Map(), T0, priority, T0).cost, l = score(long, wx, new Map(), T0, priority, T0).cost;
      return s < l ? "short" : "long";
    };
    expect(pick("safety")).toBe("long");
    // even "time" counts the safe-speed minutes, so a fully fogged 15 km is slower than 22 clear minutes
    expect(score(short, wx, new Map(), T0, "time", T0).etaMin).toBeGreaterThan(22);
  });
});
