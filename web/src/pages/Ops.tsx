import { useMemo, useState } from "react";
import { MapView } from "../components/MapView";
import { hazardLayer, routesLayer, samplePointsLayer, vehiclesLayer, ColorMode } from "../components/layers";
import { ModeBanner, SourceTag, Spinner, Empty, ErrorBox, Stat } from "../components/ui";
import { api, post, latencies, p50 } from "../lib/api";
import { usePoll } from "../lib/usePoll";
import { decodeCells, HazardCell, TYPE_LABEL, severityLevel, fmtAgo, TYPE_COLORS, severityColor } from "../lib/data";

type Src = "real" | "sim" | "env";

export default function Ops() {
  const [src, setSrc] = useState<Record<Src, boolean>>({ real: true, sim: true, env: true });
  const [mode, setMode] = useState<ColorMode>("severity");
  const [demoBusy, setDemoBusy] = useState<string | null>(null);
  const [demoMsg, setDemoMsg] = useState<string | null>(null);
  const qs = `real=${+src.real}&sim=${+src.sim}&env=${+src.env}`;

  const hazards = usePoll(async () => {
    const r = await api<{ cells: any[]; env: any[]; now: number }>(`/hazards?${qs}`);
    return { cells: decodeCells(r.cells), env: r.env, now: r.now };
  }, 3000, [qs]);
  const vehicles = usePoll(() => api<{ vehicles: any[] }>("/vehicles"), 3000);
  const feed = usePoll(() => api<{ warnings: any[]; observations: any[] }>("/feed"), 4000);
  const health = usePoll(() => api<any>("/health"), 10000);

  const cells = hazards.data?.cells ?? [];
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const x of cells) if (x.type !== "clear") c[x.type] = (c[x.type] ?? 0) + 1;
    return c;
  }, [cells]);
  const vs = (vehicles.data?.vehicles ?? []).filter((v) => src[v.source as Src] ?? true);

  const layers = [
    routesLayer(),
    hazardLayer(cells, mode),
    samplePointsLayer(src.env),
    vehiclesLayer(vs),
  ];

  const tooltip = ({ object, layer }: any) => {
    if (!object) return null;
    if (layer?.id === "vehicles") return { html: `<b>${object.id}</b><br/>source: ${object.source.toUpperCase()}<br/>${fmtAgo(object.t)}` };
    const c = object as HazardCell;
    if (!c.cell) return null;
    return {
      html: `<b>${TYPE_LABEL[c.type]}</b> · ${severityLevel(c.severity)} (${c.severity.toFixed(2)})<br/>
        confidence ${(c.confidence * 100).toFixed(0)}%<br/>
        visibility idx ${c.visibilityIdx == null ? "–" : c.visibilityIdx.toFixed(2)} · PM2.5 ${c.pm25 == null ? "–" : `${c.pm25} µg/m³ (model)`}<br/>
        sources: ${c.sources.map((s) => s.toUpperCase()).join(", ") || "–"}${c.envStale ? "<br/><i>env data stale</i>" : ""}<br/>
        <span style="opacity:.6">H3 ${c.cell}</span>`,
    };
  };

  async function demo(action: "start" | "reset") {
    setDemoBusy(action);
    try {
      if (action === "start") {
        await post("/demo/start", { seed: 7 });
        setDemoMsg("Demo running for ~2.5 min: 10 simulated cars drive into a synthetic fog bank near km 72 of the Yamuna Expressway.");
      } else {
        const r = await post<{ clearedCells: number }>("/demo/reset", {});
        setDemoMsg(`Cleared simulated evidence from ${r.clearedCells} cells.`);
        hazards.refresh();
      }
    } catch (e) {
      setDemoMsg(`Demo ${action} failed: ${(e as Error).message}`);
    } finally {
      setDemoBusy(null);
    }
  }

  const apiP50 = p50(latencies);
  const feedOk = health.data?.feed?.ok;
  const queue = health.data?.queue;

  return (
    <div className="ops">
      <ModeBanner mode="live" />
      <div className="ops-body">
        <div className="ops-map">
          <MapView layers={layers} getTooltip={tooltip} />
          <div className="map-tools">
            <div className="chips" role="group" aria-label="Data sources">
              {(["real", "sim", "env"] as Src[]).map((s) => (
                <button key={s} className={`chip chip-${s} ${src[s] ? "on" : ""}`} aria-pressed={src[s]} onClick={() => setSrc({ ...src, [s]: !src[s] })}>
                  {s === "real" ? "Real reports" : s === "sim" ? "Simulated" : "Env feeds"}
                </button>
              ))}
            </div>
            <div className="seg" role="group" aria-label="Colour by">
              <button className={mode === "severity" ? "on" : ""} onClick={() => setMode("severity")}>Severity</button>
              <button className={mode === "type" ? "on" : ""} onClick={() => setMode("type")}>Hazard type</button>
            </div>
          </div>
          <Legend mode={mode} />
          {hazards.loading && !hazards.data && <div className="map-overlay"><Spinner label="Loading hazard map…" /></div>}
          {hazards.error && <div className="map-error"><ErrorBox error={`Hazard map: ${hazards.error} (showing last good data)`} onRetry={hazards.refresh} /></div>}
        </div>

        <aside className="ops-side">
          <section className="card">
            <h2>Corridor now</h2>
            <div className="stats">
              <Stat label="Fog cells" value={(counts.fog ?? 0) + (counts.mixed ?? 0)} sub="incl. fog + smog" tone={(counts.fog ?? 0) + (counts.mixed ?? 0) > 0 ? "warn" : undefined} />
              <Stat label="Smog cells" value={counts.smog ?? 0} sub="PM2.5 ≥ 121 (model)" tone={(counts.smog ?? 0) > 0 ? "warn" : undefined} />
              <Stat label="Vehicles" value={vs.length} sub={`${vs.filter((v) => v.source === "real").length} real · ${vs.filter((v) => v.source === "sim").length} sim`} />
            </div>
          </section>

          <section className="card">
            <h2>System health <span className="muted small">{health.data?.region === "local" ? "local mode (in-memory)" : `AWS ${health.data?.region ?? "ap-south-1"}`}</span></h2>
            {health.error && !health.data ? <ErrorBox error={health.error} onRetry={health.refresh} /> : (
              <div className="stats">
                <Stat label="Env feed" value={feedOk == null ? "–" : feedOk ? "OK" : "Stale"} sub={health.data?.feed?.lastOk ? `updated ${fmtAgo(health.data.feed.lastOk)}` : "waiting for first pull"} tone={feedOk === false ? "bad" : feedOk ? "ok" : undefined} />
                <Stat label="Queue" value={queue ? queue.visible + queue.inFlight : "–"} sub="msgs in SQS" tone={queue && queue.visible > 100 ? "warn" : "ok"} />
                <Stat label="API p50" value={apiP50 == null ? "–" : `${Math.round(apiP50)} ms`} sub="from this browser" />
              </div>
            )}
          </section>

          <section className="card">
            <h2>Demo mode</h2>
            <p className="muted small">Deterministic storyline through the real pipeline. Everything it sends is tagged <SourceTag s="sim" />.</p>
            <div className="row gap">
              <button className="btn btn-primary" disabled={!!demoBusy} onClick={() => demo("start")}>{demoBusy === "start" ? "Starting…" : "▶ Run fog-bank demo"}</button>
              <button className="btn btn-ghost" disabled={!!demoBusy} onClick={() => demo("reset")}>{demoBusy === "reset" ? "Clearing…" : "Reset sim data"}</button>
            </div>
            {demoMsg && <p className="small">{demoMsg}</p>}
          </section>

          <section className="card grow">
            <h2>Warnings issued</h2>
            {feed.loading && !feed.data ? <Spinner /> : !feed.data?.warnings.length ? (
              <Empty title="No warnings in the last 2 h">Warnings appear here when a driver approaches fog or smog.</Empty>
            ) : (
              <ul className="feed">
                {feed.data.warnings.slice(0, 12).map((w) => (
                  <li key={`${w.vehicleId}-${w.hazardType}`}>
                    <span className={`dotc dot-${w.hazardType}`} /> <b>{TYPE_LABEL[w.hazardType as keyof typeof TYPE_LABEL]}</b> ({w.level}) → {w.vehicleId} at {w.distanceKm} km
                    <span className="right"><SourceTag s={w.source} /> <span className="muted small">{fmtAgo(w.t)}</span></span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card grow">
            <h2>Observations</h2>
            {!feed.data?.observations.length ? <Empty title="No observations yet">Tap a report in the driver app or run the demo.</Empty> : (
              <ul className="feed">
                {feed.data.observations.slice(0, 14).map((o) => (
                  <li key={o.id}>
                    {kindLabel(o.kind)} {o.visibilityIdx != null && <span className="muted small">vis {o.visibilityIdx.toFixed(2)}</span>}
                    {o.demoPosition && <span className="muted small"> · demo position</span>}
                    <span className="right"><SourceTag s={o.source} /> <span className="muted small">{fmtAgo(o.t)}</span></span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <p className="fineprint">Hazard types come from transparent rules (visibility + humidity + PM2.5), not a trained classifier. PM2.5 is the Open-Meteo/CAMS model estimate, not a station reading.</p>
        </aside>
      </div>
    </div>
  );
}

function kindLabel(k: string) {
  return { tap_fog: "🌫 Fog report", tap_smog: "😷 Smog report", tap_clear: "☀ Clear report", camera: "📷 Camera proxy", sim_probe: "· probe" }[k] ?? k;
}

function Legend({ mode }: { mode: ColorMode }) {
  const items = mode === "severity"
    ? [["none", 0.05], ["low", 0.2], ["moderate", 0.45], ["high", 0.7], ["severe", 0.9]].map(([l, s]) => [l as string, severityColor(s as number)] as const)
    : (["clear", "haze", "fog", "smog", "mixed"] as const).map((t) => [TYPE_LABEL[t], TYPE_COLORS[t]] as const);
  return (
    <div className="legend">
      {items.map(([l, c]) => <span key={l}><i style={{ background: `rgb(${c.join(",")})` }} />{l}</span>)}
      <span className="muted">opacity = confidence</span>
    </div>
  );
}
