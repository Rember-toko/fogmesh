import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ErrorBar, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { MapView } from "../components/MapView";
import { routesLayer, vehiclesLayer } from "../components/layers";
import { routesOf, useRegion } from "../lib/region";
import { H3HexagonLayer } from "@deck.gl/geo-layers";
import { Spinner, ErrorBox, Empty, Segmented } from "../components/ui";
import { Icon } from "../components/Icon";
import { PALETTE, rgb, useScheme } from "../lib/theme";
import { api, post } from "../lib/api";
import { severityColor } from "../lib/data";

interface Stats { mean: number | null; sd: number | null; p10: number | null; p90: number | null; n: number }
interface Arm { detectionRate: Stats; timeToDetectMin: Stats; mapMae: Stats; mapMaeFog: Stats; unwarnedLowVisMin: Stats }
interface Summary { label: string; seeds: number; scenarioId: string; computeMs?: number; fleets: { vehicles: number; runs: number; with: Arm; without: Arm }[] }
interface Replay { cellIds: string[]; frames: { t: number; cells: [number, number, number, number][]; veh: [number, number, number][] }[]; params: any }

const FLEETS = [10, 20, 40, 80];

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export default function Scenarios() {
  const region = useRegion();
  const [seeds, setSeeds] = useState(20);
  const [fleets, setFleets] = useState<number[]>(FLEETS);
  const [fogBanks, setFogBanks] = useState(3);
  const [smogBase, setSmogBase] = useState(140);
  const [running, setRunning] = useState<{ id: string; runs: number; started: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [source, setSource] = useState<"precomputed" | "live">("precomputed");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([getJson<Summary>("/precomputed/summary.json"), getJson<Replay>("/precomputed/replay.json")])
      .then(([s, r]) => { setSummary(s); setReplay(r); })
      .catch(() => setError("Precomputed results unavailable"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!running) return;
    let alive = true;
    const id = setInterval(async () => {
      try {
        const s = await api<any>(`/scenarios/${running.id}`);
        if (!alive) return;
        if (s.status === "SUCCEEDED") {
          clearInterval(id);
          const [sum, rep] = await Promise.all([getJson<Summary>(s.summaryUrl), getJson<Replay>(s.replayUrl).catch(() => null)]);
          setSummary(sum); if (rep) setReplay(rep); setSource("live"); setRunning(null);
        } else if (s.status === "FAILED") {
          clearInterval(id); setError(`Scenario failed: ${s.error ?? "unknown"}. Showing previous results.`); setRunning(null);
        } else if (Date.now() - running.started > 5 * 60_000) {
          clearInterval(id); setError("Scenario is taking too long; showing precomputed results."); setRunning(null);
        }
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    }, 2000);
    return () => { alive = false; clearInterval(id); };
  }, [running]);

  async function run() {
    setError(null);
    try {
      const r = await post<{ id: string; runs: number }>("/scenarios", { seeds, fleets, fogBanks, smogBase });
      setRunning({ id: r.id, runs: r.runs, started: Date.now() });
    } catch (e) {
      setError(`Could not start: ${(e as Error).message}`);
    }
  }

  const pct = (v: number, lo: number, hi: number) => ({ ["--p" as any]: `${((v - lo) / (hi - lo)) * 100}%` });

  return (
    <div className="scen">
      <header className="page-title">
        <h1>What if FogMesh existed tonight?</h1>
        <p>Each run builds a synthetic night on the Yamuna Expressway, with patchy fog banks and regional smog, and drives simulated cars through it.
          The <b>same fusion code as production</b> runs twice: with crowd reports, and with weather and air-quality models only.</p>
        {region.id !== "delhi-agra" && <p className="note">Scenarios simulate the Delhi–Agra highway, where long fog banks are the main danger. The live map, routes and camera work for {region.name} too.</p>}
      </header>
      <div className="scen-body">
        <aside className="scen-knobs">
          <section className="card">
            <div className="knob">
              <div className="knob-head">Random seeds <b>{seeds}</b></div>
              <input aria-label="Random seeds" type="range" min={5} max={50} step={5} value={seeds} style={pct(seeds, 5, 50)} onChange={(e) => setSeeds(+e.target.value)} />
            </div>
            <div className="knob">
              <div className="knob-head">Fleet sizes <span className="secondary small">vehicles per run</span></div>
              <div className="fleet-toggles" role="group" aria-label="Fleet sizes">
                {FLEETS.map((f) => (
                  <button key={f} className={fleets.includes(f) ? "on" : ""} aria-pressed={fleets.includes(f)}
                    onClick={() => setFleets(fleets.includes(f) ? fleets.filter((x) => x !== f) : [...fleets, f].sort((a, b) => a - b))}>{f}</button>
                ))}
              </div>
            </div>
            <div className="knob">
              <div className="knob-head">Fog banks per night <b>{fogBanks}</b></div>
              <input aria-label="Fog banks per night" type="range" min={1} max={6} value={fogBanks} style={pct(fogBanks, 1, 6)} onChange={(e) => setFogBanks(+e.target.value)} />
            </div>
            <div className="knob">
              <div className="knob-head">Regional PM2.5 <b>{smogBase} µg/m³</b></div>
              <input aria-label="Regional PM2.5 baseline" type="range" min={20} max={300} step={10} value={smogBase} style={pct(smogBase, 20, 300)} onChange={(e) => setSmogBase(+e.target.value)} />
            </div>
          </section>
          <button className="btn btn-primary btn-lg wide" disabled={!!running || !fleets.length} onClick={run}>
            {running ? `Running ${running.runs} simulations…` : <><Icon name="play" size={15} /> Run {seeds * fleets.length} simulations</>}
          </button>
          {running && <Spinner label={`${Math.round((Date.now() - running.started) / 1000)} s · Step Functions fan-out across Lambda`} />}
          {error && <ErrorBox error={error} />}
          <p className="fineprint">Results are only valid inside this simulation. They compare detection and exposure in a synthetic world, not real accidents or health outcomes.</p>
        </aside>

        <main className="scen-main">
          {loading ? <Spinner label="Loading results…" /> : !summary ? <Empty title="No results yet">Run a scenario to compare with and without FogMesh.</Empty> : (
            <>
              <div className="results-head">
                <h2>Results <span className="tag tag-sim">SIMULATED</span></h2>
                <span className="secondary small">{summary.seeds} seeds per fleet size · {source === "precomputed" ? "precomputed run, same engine" : summary.scenarioId}</span>
              </div>
              <Charts summary={summary} />
              {replay && <ReplayView replay={replay} />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function Charts({ summary }: { summary: Summary }) {
  const rows = summary.fleets.map((f) => ({
    vehicles: `${f.vehicles} cars`,
    detWith: +(100 * (f.with.detectionRate.mean ?? 0)).toFixed(0),
    detWithout: +(100 * (f.without.detectionRate.mean ?? 0)).toFixed(0),
    unWith: f.with.unwarnedLowVisMin.mean ?? 0, unWithSd: f.with.unwarnedLowVisMin.sd ?? 0,
    unWithout: f.without.unwarnedLowVisMin.mean ?? 0, unWithoutSd: f.without.unwarnedLowVisMin.sd ?? 0,
    maeWith: f.with.mapMaeFog.mean ?? 0, maeWithSd: f.with.mapMaeFog.sd ?? 0,
    maeWithout: f.without.mapMaeFog.mean ?? 0,
    ttd: f.with.timeToDetectMin.mean,
  }));
  const P = PALETTE[useScheme()];
  const C_WITH = rgb(P.blue), C_WITHOUT = rgb(P.gray3);
  const axis = { stroke: P.secondary, fontSize: 12, tickLine: false, axisLine: false };
  const grid = { stroke: P.separator, vertical: false };
  const tip = { cursor: { fill: P.separator } };
  const mid = rows.find((r) => r.vehicles === "40 cars") ?? rows[Math.floor(rows.length / 2)];
  return (
    <div className="charts">
      <div className="card chart">
        <h3>Fog banks detected before they cleared</h3>
        {mid && <div className="kicker">{mid.detWith}%<small>vs {mid.detWithout}% · {mid.vehicles}</small></div>}
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={rows}><CartesianGrid {...grid} /><XAxis dataKey="vehicles" {...axis} /><YAxis unit="%" {...axis} domain={[0, 100]} />
            <Tooltip {...tip} />
            <Legend iconType="circle" iconSize={8} /><Bar dataKey="detWith" name="With FogMesh" fill={C_WITH} radius={[6, 6, 0, 0]} /><Bar dataKey="detWithout" name="Weather model only" fill={C_WITHOUT} radius={[6, 6, 0, 0]} /></BarChart>
        </ResponsiveContainer>
        <p className="secondary small">Median time to detect with FogMesh: {rows.map((r) => `${r.vehicles}: ${r.ttd == null ? "–" : r.ttd.toFixed(0) + " min"}`).join(" · ")}</p>
      </div>
      <div className="card chart">
        <h3>Unwarned high-speed minutes in low visibility</h3>
        {mid && <div className="kicker">{mid.unWith.toFixed(0)} min<small>vs {mid.unWithout.toFixed(0)} min · {mid.vehicles}</small></div>}
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={rows}><CartesianGrid {...grid} /><XAxis dataKey="vehicles" {...axis} /><YAxis {...axis} unit=" min" />
            <Tooltip {...tip} />
            <Legend iconType="circle" iconSize={8} />
            <Bar dataKey="unWith" name="With FogMesh" fill={C_WITH} radius={[6, 6, 0, 0]}><ErrorBar dataKey="unWithSd" stroke={P.secondary} width={4} /></Bar>
            <Bar dataKey="unWithout" name="Weather model only" fill={C_WITHOUT} radius={[6, 6, 0, 0]}><ErrorBar dataKey="unWithoutSd" stroke={P.secondary} width={4} /></Bar>
          </BarChart>
        </ResponsiveContainer>
        <p className="secondary small">Simulated vehicle-minutes at &gt; 60 km/h inside low visibility with no prior warning. Bars: mean ± 1 sd across seeds.</p>
      </div>
      <div className="card chart">
        <h3>Map error in fog-affected cells</h3>
        {mid && <div className="kicker">{mid.maeWith.toFixed(2)}<small>vs {mid.maeWithout.toFixed(2)} · {mid.vehicles}</small></div>}
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={rows}><CartesianGrid {...grid} /><XAxis dataKey="vehicles" {...axis} /><YAxis {...axis} domain={[0, "auto"]} />
            <Tooltip {...tip} />
            <Legend iconType="circle" iconSize={8} />
            <Line dataKey="maeWith" name="With FogMesh" stroke={C_WITH} strokeWidth={3} dot={{ r: 4, fill: C_WITH, strokeWidth: 0 }}><ErrorBar dataKey="maeWithSd" stroke={P.secondary} width={4} /></Line>
            <Line dataKey="maeWithout" name="Weather model only" stroke={C_WITHOUT} strokeWidth={2.5} strokeDasharray="5 5" dot={false} />
          </LineChart>
        </ResponsiveContainer>
        <p className="secondary small">Mean |map visibility − synthetic truth| on a 0–1 scale; lower is better.</p>
      </div>
    </div>
  );
}

function ReplayView({ replay }: { replay: Replay }) {
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [showTruth, setShowTruth] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setI((x) => (x + 1) % replay.frames.length), 250);
    return () => clearInterval(id);
  }, [playing, replay.frames.length]);
  const f = replay.frames[Math.min(i, replay.frames.length - 1)];
  const data = useMemo(() => f.cells.map(([ci, sev, conf, truth]) => ({ cell: replay.cellIds[ci], sev, conf, truth })), [f, replay.cellIds]);
  const layers = [
    routesLayer("r0", undefined, routesOf("delhi-agra")),
    new H3HexagonLayer<any>({
      id: "replay-hex", data, getHexagon: (d) => d.cell, stroked: false,
      getFillColor: (d) => {
        if (showTruth) { const s = Math.max(0, Math.min(1, (0.75 - d.truth) / 0.65)); const c = severityColor(s); return [c[0], c[1], c[2], 60 + s * 190]; }
        const c = severityColor(d.sev); return [c[0], c[1], c[2], 50 + d.conf * 200];
      },
      updateTriggers: { getFillColor: [showTruth, i] },
    }),
    vehiclesLayer(f.veh.map(([lng, lat, w], k) => ({ id: `v${k}`, lng, lat, source: "sim", warned: !!w })), "replay-veh"),
  ];
  return (
    <div className="card replay">
      <div className="row between wrap gap">
        <div>
          <h3>Replay</h3>
          <div className="secondary small">Seed {replay.params.seed} · {replay.params.vehicles} cars · t = {f.t.toFixed(0)} min (sim)</div>
        </div>
        <div className="row gap">
          <Segmented label="Replay layer" value={showTruth ? "truth" : "map"} onChange={(v) => setShowTruth(v === "truth")}
            options={[{ value: "map", label: "FogMesh map" }, { value: "truth", label: "Synthetic truth" }]} />
          <button className="btn btn-tinted btn-icon" aria-label={playing ? "Pause" : "Play"} onClick={() => setPlaying(!playing)}><Icon name={playing ? "pause" : "play"} size={15} /></button>
        </div>
      </div>
      <div className="replay-map"><MapView layers={layers} initialView={{ longitude: 77.75, latitude: 27.95, zoom: 8 }} /></div>
      <input aria-label="Replay time" type="range" min={0} max={replay.frames.length - 1} value={i} style={{ ["--p" as any]: `${(i / Math.max(1, replay.frames.length - 1)) * 100}%` }} onChange={(e) => { setPlaying(false); setI(+e.target.value); }} />
      <p className="secondary small">Orange dots are simulated cars that have been warned. Toggle “Synthetic truth” to compare what the map believes with the fog field the simulator generated.</p>
    </div>
  );
}
