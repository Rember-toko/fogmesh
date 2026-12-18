import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ErrorBar, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { MapView } from "../components/MapView";
import { routesLayer, vehiclesLayer } from "../components/layers";
import { H3HexagonLayer } from "@deck.gl/geo-layers";
import { ModeBanner, Spinner, ErrorBox, Empty } from "../components/ui";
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

  return (
    <div className="scen">
      <ModeBanner mode="scenario" />
      <div className="scen-body">
        <aside className="card scen-knobs">
          <h2>What if FogMesh existed tonight?</h2>
          <p className="muted small">Each run builds a synthetic night on the Yamuna Expressway (patchy fog banks, regional smog), drives simulated cars through it, and runs the <b>same fusion code as production</b>, once with crowd reports (FogMesh) and once with weather/air models only.</p>
          <label>Random seeds <b>{seeds}</b><input type="range" min={5} max={50} step={5} value={seeds} onChange={(e) => setSeeds(+e.target.value)} /></label>
          <fieldset>
            <legend>Fleet sizes (vehicles per run)</legend>
            <div className="row gap">
              {FLEETS.map((f) => (
                <label key={f} className="check"><input type="checkbox" checked={fleets.includes(f)} onChange={(e) => setFleets(e.target.checked ? [...fleets, f].sort((a, b) => a - b) : fleets.filter((x) => x !== f))} />{f}</label>
              ))}
            </div>
          </fieldset>
          <label>Fog banks per night <b>{fogBanks}</b><input type="range" min={1} max={6} value={fogBanks} onChange={(e) => setFogBanks(+e.target.value)} /></label>
          <label>Regional PM2.5 baseline <b>{smogBase} µg/m³</b><input type="range" min={20} max={300} step={10} value={smogBase} onChange={(e) => setSmogBase(+e.target.value)} /></label>
          <button className="btn btn-primary wide" disabled={!!running || !fleets.length} onClick={run}>
            {running ? `Running ${running.runs} simulations on Step Functions…` : `▶ Run ${seeds * fleets.length} simulations`}
          </button>
          {running && <Spinner label={`${Math.round((Date.now() - running.started) / 1000)}s · fan-out across Lambda`} />}
          {error && <ErrorBox error={error} />}
          <p className="fineprint">Results are only valid inside this simulation: they compare detection and exposure in a synthetic world, not real accident or health outcomes.</p>
        </aside>

        <main className="scen-main">
          {loading ? <Spinner label="Loading results…" /> : !summary ? <Empty title="No results yet">Run a scenario to see with-vs-without comparisons.</Empty> : (
            <>
              <div className="row between">
                <h2>Results · {summary.seeds} seeds per fleet size <span className="tag tag-sim">SIMULATED</span></h2>
                <span className="muted small">{source === "precomputed" ? "Precomputed run (same engine) · run your own on the left" : `Run ${summary.scenarioId}`}</span>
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
  const C_WITH = "#ffb547", C_WITHOUT = "#64748b";
  const axis = { stroke: "#94a3b8", fontSize: 12 };
  return (
    <div className="charts">
      <div className="card chart">
        <h3>Fog banks detected before they cleared</h3>
        <ResponsiveContainer width="100%" height={210}>
          <BarChart data={rows}><CartesianGrid stroke="#1e293b" /><XAxis dataKey="vehicles" {...axis} /><YAxis unit="%" {...axis} domain={[0, 100]} />
            <Tooltip contentStyle={{ background: "#0f172a", border: "1px solid #334155" }} />
            <Legend /><Bar dataKey="detWith" name="With FogMesh" fill={C_WITH} /><Bar dataKey="detWithout" name="Weather model only" fill={C_WITHOUT} /></BarChart>
        </ResponsiveContainer>
        <p className="muted small">Median time to detect with FogMesh: {rows.map((r) => `${r.vehicles}: ${r.ttd == null ? "–" : r.ttd.toFixed(0) + " min"}`).join(" · ")}</p>
      </div>
      <div className="card chart">
        <h3>Unwarned high-speed minutes in low visibility</h3>
        <ResponsiveContainer width="100%" height={210}>
          <BarChart data={rows}><CartesianGrid stroke="#1e293b" /><XAxis dataKey="vehicles" {...axis} /><YAxis {...axis} unit=" min" />
            <Tooltip contentStyle={{ background: "#0f172a", border: "1px solid #334155" }} />
            <Legend />
            <Bar dataKey="unWith" name="With FogMesh" fill={C_WITH}><ErrorBar dataKey="unWithSd" stroke="#fde68a" width={4} /></Bar>
            <Bar dataKey="unWithout" name="Weather model only" fill={C_WITHOUT}><ErrorBar dataKey="unWithoutSd" stroke="#cbd5e1" width={4} /></Bar>
          </BarChart>
        </ResponsiveContainer>
        <p className="muted small">Simulated vehicle-minutes at &gt; 60 km/h inside low visibility with no prior warning. Bars: mean ± 1 sd across seeds.</p>
      </div>
      <div className="card chart">
        <h3>Map error in fog-affected cells vs fleet size</h3>
        <ResponsiveContainer width="100%" height={210}>
          <LineChart data={rows}><CartesianGrid stroke="#1e293b" /><XAxis dataKey="vehicles" {...axis} /><YAxis {...axis} domain={[0, "auto"]} />
            <Tooltip contentStyle={{ background: "#0f172a", border: "1px solid #334155" }} />
            <Legend />
            <Line dataKey="maeWith" name="With FogMesh" stroke={C_WITH} strokeWidth={2}><ErrorBar dataKey="maeWithSd" stroke="#fde68a" width={4} /></Line>
            <Line dataKey="maeWithout" name="Weather model only" stroke={C_WITHOUT} strokeWidth={2} strokeDasharray="4 4" />
          </LineChart>
        </ResponsiveContainer>
        <p className="muted small">Mean |map visibility − synthetic truth| on a 0–1 scale; lower is better.</p>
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
    routesLayer("r0"),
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
      <div className="row between">
        <h3>Replay · seed {replay.params.seed}, {replay.params.vehicles} cars · t = {f.t.toFixed(0)} min (sim)</h3>
        <div className="row gap">
          <div className="seg"><button className={!showTruth ? "on" : ""} onClick={() => setShowTruth(false)}>FogMesh map</button><button className={showTruth ? "on" : ""} onClick={() => setShowTruth(true)}>Synthetic truth</button></div>
          <button className="btn btn-ghost btn-sm" onClick={() => setPlaying(!playing)}>{playing ? "⏸" : "▶"}</button>
        </div>
      </div>
      <div className="replay-map"><MapView layers={layers} initialView={{ longitude: 77.75, latitude: 27.95, zoom: 8 }} /></div>
      <input aria-label="Replay time" type="range" min={0} max={replay.frames.length - 1} value={i} onChange={(e) => { setPlaying(false); setI(+e.target.value); }} />
      <p className="muted small">Amber dots = simulated cars that have received a warning. Toggle “Synthetic truth” to compare what the map believes with the fog field the simulator generated.</p>
    </div>
  );
}
