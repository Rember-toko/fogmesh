import { describe, it, expect } from "vitest";
import { etagOf } from "../src/handlers/api.js";

describe("conditional GET (ETag / 304)", () => {
  it("ignores the response's own clock fields", () => {
    const a = JSON.stringify({ cells: [["89a", 1, 0.5]], now: 1797684915682 });
    const b = JSON.stringify({ cells: [["89a", 1, 0.5]], now: 1797684999999 });
    expect(etagOf(a)).toBe(etagOf(b));
    expect(etagOf(JSON.stringify({ x: 1, generatedAt: 1 }))).toBe(etagOf(JSON.stringify({ x: 1, generatedAt: 2 })));
  });
  it("changes when the data changes", () => {
    const a = JSON.stringify({ cells: [["89a", 1, 0.5]], now: 1 });
    const b = JSON.stringify({ cells: [["89a", 1, 0.6]], now: 1 });
    expect(etagOf(a)).not.toBe(etagOf(b));
  });
  it("is a short weak validator", () => {
    expect(etagOf("{}")).toMatch(/^W\/"[A-Za-z0-9_-]{22}"$/);
  });
});

import { fuseAll, parseSources, toWire } from "../src/hazards.js";
import { regionById, cellOf } from "../src/corridor.js";
import { CellEvidence, EnvReading } from "../src/model.js";

describe("two-layer hazard map (base + live)", () => {
  it("base with live cells laid over it equals the full fused map", () => {
    const now = Date.UTC(2026, 11, 19, 0, 30);
    const blr = regionById("bangalore");
    const env = new Map<number, EnvReading>(blr.samplePoints.map((sp, i) => [sp, { sp, t: now - 600_000, pm25: 40 + i * 5, rh: 92, visM: 3000 + i * 200, tempC: 16 } as EnvReading]));
    // crowd evidence in two city cells
    const c1 = cellOf(12.928, 77.668), c2 = cellOf(12.935, 77.62);
    const ev = new Map<string, CellEvidence>([
      [c1, { cell: c1, vis: { sim: { s: 2.4, w: 3, t: now - 60_000 } }, smogVote: {}, lastObsAt: now - 60_000, ver: 1 }],
      [c2, { cell: c2, vis: { real: { s: 1.2, w: 2, t: now - 120_000 } }, smogVote: { real: { s: 2, w: 2, t: now - 120_000 } }, lastObsAt: now - 120_000, ver: 1 }],
    ]);
    const opt = parseSources({});
    const full = fuseAll(ev, env, now, opt, blr.id);
    const base = fuseAll(new Map(), env, now, opt, blr.id);
    const merged = new Map([...base].map(([k, v]) => [k, toWire(v)]));
    for (const [k, v] of full) if (ev.has(k)) merged.set(k, toWire(v));
    expect(merged.size).toBe(full.size);
    for (const [k, v] of full) expect(merged.get(k)).toEqual(toWire(v));
    // and the live layer is tiny compared with the base
    expect([...full.keys()].filter((k) => ev.has(k)).length).toBe(2);
  });
});
