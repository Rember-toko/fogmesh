import { useMemo, useState } from "react";
import { MapView } from "../components/MapView";
import { hazardLayer, routesLayer, samplePointsLayer, vehiclesLayer, roadHazardsLayer, ColorMode } from "../components/layers";
import { SourceTag, Spinner, Empty, ErrorBox, Stat, Segmented } from "../components/ui";
import { Icon } from "../components/Icon";
import { api, post, latencies, p50, netStats } from "../lib/api";
import { usePoll } from "../lib/usePoll";
import { fetchHazards, HazardCell, TYPE_LABEL, severityLevel, fmtAgo, TYPE_COLORS, severityColor } from "../lib/data";
import { useRegion, routeById } from "../lib/region";

type Src = "real" | "sim" | "env";

export default function Ops() {
  const region = useRegion();
  const inCity = (h: { lat: number; lng: number }) => h.lng >= region.bbox[0] && h.lat >= region.bbox[1] && h.lng <= region.bbox[2] && h.lat <= region.bbox[3];
  const demoRoute = routeById(region.demo.routeId)!;
  const demoWhere = `near km ${region.demo.fogKm} of ${demoRoute.name}`;
  const [src, setSrc] = useState<Record<Src, boolean>>({ real: true, sim: true, env: true });
  const [mode, setMode] = useState<ColorMode>("severity");
  const [demoBusy, setDemoBusy] = useState<string | null>(null);
  const [demoMsg, setDemoMsg] = useState<string | null>(null);
  const qs = `real=${+src.real}&sim=${+src.sim}&env=${+src.env}`;

  const hazards = usePoll(() => fetchHazards(region.id, qs), 3000, [qs, region.id]);
  const vehicles = usePoll(() => api<{ vehicles: any[] }>("/vehicles"), 3000);
  const feed = usePoll(() => api<{ warnings: any[]; observations: any[] }>("/feed"), 4000);
  const health = usePoll(() => api<any>("/health"), 10000);
  const road = usePoll(() => api<{ hazards: any[] }>("/road-hazards"), 5000);

  const cells = hazards.data?.cells ?? [];
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const x of cells) if (x.type !== "clear") c[x.type] = (c[x.type] ?? 0) + 1;
    return c;
  }, [cells]);
  const vs = (vehicles.data?.vehicles ?? []).filter((v) => (src[v.source as Src] ?? true) && inCity(v));

  const layers = [
    routesLayer(),
    hazardLayer(cells, mode),
    samplePointsLayer(src.env),
    roadHazardsLayer((road.data?.hazards ?? []).filter((h) => (src[h.source as Src] ?? true) && inCity(h))),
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
        await post("/demo/start", { seed: 7, region: region.id });
        setDemoMsg(`Demo running for about 2.5 min: 10 simulated cars drive into a synthetic fog bank ${demoWhere}.`);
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
  const cache = health.data?.cache as { snapshotHits: number; snapshotMisses: number } | undefined;

  return (
    <div className="ops">
      <div className="ops-map">
        <MapView key={region.id} layers={layers} getTooltip={tooltip} initialView={region.view} />
        <div className="map-tools">
          <div className="chips glass" role="group" aria-label="Data sources">
            {(["real", "sim", "env"] as Src[]).map((s) => (
              <button key={s} className={`chip chip-${s} ${src[s] ? "on" : ""}`} aria-pressed={src[s]} onClick={() => setSrc({ ...src, [s]: !src[s] })}>
                {s === "real" ? "Real" : s === "sim" ? "Simulated" : "Env feeds"}
              </button>
            ))}
          </div>
          <div className="seg-float glass">
            <Segmented label="Colour by" value={mode} onChange={setMode}
              options={[{ value: "severity", label: "Severity" }, { value: "type", label: "Hazard type" }]} />
          </div>
        </div>
        <Legend mode={mode} />
        {hazards.loading && !hazards.data && <div className="map-overlay"><Spinner label="Loading hazard map…" /></div>}
        {hazards.error && <div className="map-error"><ErrorBox error={`Hazard map: ${hazards.error} (showing last good data)`} onRetry={hazards.refresh} /></div>}
      </div>

      <aside className="ops-side glass">
        <section className="card">
          <div className="card-head"><h2>Corridor now</h2><span className="secondary">{region.name}</span></div>
          <div className="stats">
            <Stat label="Fog cells" value={(counts.fog ?? 0) + (counts.mixed ?? 0)} sub="incl. fog + smog" tone={(counts.fog ?? 0) + (counts.mixed ?? 0) > 0 ? "warn" : undefined} />
            <Stat label="Smog cells" value={counts.smog ?? 0} sub="PM2.5 ≥ 121 (model)" tone={(counts.smog ?? 0) > 0 ? "warn" : undefined} />
            <Stat label="Vehicles" value={vs.length} sub={`${vs.filter((v) => v.source === "real").length} real · ${vs.filter((v) => v.source === "sim").length} sim`} />
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h2>System health</h2><span className="secondary">{health.data?.region === "local" ? "Local mode (in-memory)" : `AWS ${health.data?.region ?? "ap-south-1"}`}</span></div>
          {health.error && !health.data ? <ErrorBox error={health.error} onRetry={health.refresh} /> : (
            <div className="stats">
              <Stat label="Env feed" value={feedOk == null ? "–" : feedOk ? "OK" : "Stale"} sub={health.data?.feed?.lastOk ? `updated ${fmtAgo(health.data.feed.lastOk)}` : "waiting for first pull"} tone={feedOk === false ? "bad" : feedOk ? "ok" : undefined} />
              <Stat label="Queue" value={queue ? queue.visible + queue.inFlight : "–"} sub="messages in SQS" tone={queue && queue.visible > 100 ? "warn" : "ok"} />
              <Stat label="API p50" value={apiP50 == null ? "–" : `${Math.round(apiP50)}`} sub="ms, this browser" />
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-head"><h2>Efficiency</h2><span className="secondary">this browser + API</span></div>
          <div className="stats">
            <Stat label="Unchanged polls" value={netStats.requests ? `${Math.round((100 * netStats.notModified) / netStats.requests)}%` : "–"} sub="answered 304, no body" tone="ok" />
            <Stat label="Data saved" value={netStats.savedBytes ? `${(netStats.savedBytes / 1048576).toFixed(1)} MB` : "–"} sub={`${(netStats.bytes / 1048576).toFixed(1)} MB downloaded`} />
            <Stat label="Shared reads" value={cache && cache.snapshotHits + cache.snapshotMisses ? `${Math.round((100 * cache.snapshotHits) / (cache.snapshotHits + cache.snapshotMisses))}%` : "–"} sub="served from a 1 s snapshot" />
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h2>Demo</h2><SourceTag s="sim" /></div>
          <p className="secondary small">A scripted fog bank {demoWhere}. Ten simulated cars report through the real pipeline.</p>
          <div className="demo-actions">
            <button className="btn btn-primary" disabled={!!demoBusy} onClick={() => demo("start")}><Icon name="play" size={14} />{demoBusy === "start" ? "Starting…" : "Run demo"}</button>
            <button className="btn btn-ghost" disabled={!!demoBusy} onClick={() => demo("reset")}><Icon name="reset" size={16} />{demoBusy === "reset" ? "Clearing…" : "Reset"}</button>
          </div>
          {demoMsg && <p className="note">{demoMsg}</p>}
        </section>

        <section className="card">
          <div className="card-head"><h2>Warnings</h2><span className="secondary">last 2 h</span></div>
          {feed.loading && !feed.data ? <Spinner /> : !feed.data?.warnings.length ? (
            <Empty title="No warnings">They appear here when a driver approaches fog or smog.</Empty>
          ) : (
            <ul className="list">
              {feed.data.warnings.slice(0, 10).map((w) => (
                <li key={`${w.vehicleId}-${w.hazardType}`}>
                  <span className={`glyph g-${w.hazardType}`}><Icon name={w.hazardType === "smog" ? "smog" : "fog"} /></span>
                  <span className="li-main">
                    <span className="li-title" style={{ display: "block" }}>{TYPE_LABEL[w.hazardType as keyof typeof TYPE_LABEL]} · {w.level}</span>
                    <span className="li-sub">{w.vehicleId} · {w.distanceKm} km ahead</span>
                  </span>
                  <span className="right"><SourceTag s={w.source} /><span className="li-sub">{fmtAgo(w.t)}</span></span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="card-head"><h2>Observations</h2><span className="secondary">last hour</span></div>
          {!feed.data?.observations.length ? <Empty title="No observations yet">Tap a report in Drive, or run the demo.</Empty> : (
            <ul className="list">
              {feed.data.observations.slice(0, 12).map((o) => {
                const k = kindInfo(o.kind);
                return (
                  <li key={o.id}>
                    <span className={`glyph ${k.cls}`}><Icon name={k.icon} /></span>
                    <span className="li-main">
                      <span className="li-title" style={{ display: "block" }}>{k.label}</span>
                      <span className="li-sub">{o.visibilityIdx != null ? `visibility ${o.visibilityIdx.toFixed(2)}` : String(o.kind).startsWith("camera_") ? "on-device detector" : "one-tap report"}{o.demoPosition ? " · demo position" : ""}</span>
                    </span>
                    <span className="right"><SourceTag s={o.source} /><span className="li-sub">{fmtAgo(o.t)}</span></span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <p className="fineprint">Hazard types come from transparent rules (visibility, humidity and PM2.5), not a trained classifier. PM2.5 is the Open-Meteo / CAMS model estimate, not a station reading.</p>
      </aside>
    </div>
  );
}

function kindInfo(k: string): { label: string; icon: string; cls: string } {
  return ({
    tap_fog: { label: "Fog report", icon: "fog", cls: "g-fog" },
    tap_smog: { label: "Smog report", icon: "smog", cls: "g-smog" },
    tap_clear: { label: "Clear report", icon: "sun", cls: "g-clear" },
    camera: { label: "Camera estimate", icon: "location", cls: "g-blue" },
    sim_probe: { label: "Visibility probe", icon: "car", cls: "g-probe" },
    camera_pothole: { label: "Pothole (camera)", icon: "warn", cls: "g-hazard" },
    camera_animal: { label: "Animal on road (camera)", icon: "warn", cls: "g-smog" },
    camera_obstacle: { label: "Obstacle (camera)", icon: "warn", cls: "g-smog" },
  } as Record<string, { label: string; icon: string; cls: string }>)[k] ?? { label: k, icon: "location", cls: "g-probe" };
}

function Legend({ mode }: { mode: ColorMode }) {
  const items = mode === "severity"
    ? [["none", 0.05], ["low", 0.2], ["moderate", 0.45], ["high", 0.7], ["severe", 0.9]].map(([l, s]) => [l as string, severityColor(s as number)] as const)
    : (["clear", "haze", "fog", "smog", "mixed"] as const).map((t) => [TYPE_LABEL[t], TYPE_COLORS[t]] as const);
  return (
    <div className="legend glass">
      {items.map(([l, c]) => <span key={l}><i style={{ background: `rgb(${c.join(",")})` }} />{l}</span>)}
      <span className="secondary">Opacity shows confidence</span>
    </div>
  );
}
