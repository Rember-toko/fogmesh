import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { MapView } from "../components/MapView";
import { hazardLayer, routesLayer, vehiclesLayer } from "../components/layers";
import { ModeBanner, SourceTag, ErrorBox } from "../components/ui";
import { api, post } from "../lib/api";
import { usePoll } from "../lib/usePoll";
import { ROUTES, DESTINATION, decodeCells, HazardCell, TYPE_LABEL } from "../lib/data";

interface Warning { hazardType: "fog" | "smog" | "mixed"; level: string; severity: number; confidence: number; distanceKm: number; title: string; advice: string[]; speak: string; pm25: number | null; sources: string[] }
interface RouteScore { id: string; name: string; distanceKm: number; travelMin: number; visibilityRisk: number; exposureIndex: number; cost: number; worst: { hazardType: string; level: string; km: number } | null }

const vehicleId = (() => {
  const k = "fogmesh-vehicle";
  let v = sessionStorage.getItem(k);
  if (!v) { v = `drv-${Math.random().toString(36).slice(2, 10)}`; sessionStorage.setItem(k, v); }
  return v;
})();

function cumKm(coords: [number, number][]) {
  const out = [0];
  for (let i = 1; i < coords.length; i++) {
    const [ax, ay] = coords[i - 1], [bx, by] = coords[i];
    const r = Math.PI / 180, dLat = (by - ay) * r, dLon = (bx - ax) * r;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(ay * r) * Math.cos(by * r) * Math.sin(dLon / 2) ** 2;
    out.push(out[i - 1] + 2 * 6371 * Math.asin(Math.sqrt(s)));
  }
  return out;
}

function pointAt(coords: [number, number][], cum: number[], km: number): [number, number] {
  for (let i = 1; i < coords.length; i++) {
    if (cum[i] >= km) {
      const f = (km - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]);
      return [coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * f, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * f];
    }
  }
  return coords[coords.length - 1];
}

function speakOnce(text: string) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-IN";
  u.rate = 1;
  window.speechSynthesis.speak(u);
}

export default function Drive() {
  const [routeId, setRouteId] = useState("r0");
  const [profile, setProfile] = useState<"safety" | "health">("safety");
  const [posMode, setPosMode] = useState<"demo" | "gps">("demo");
  const [km, setKm] = useState(48);
  const [speed, setSpeed] = useState(90);
  const [driving, setDriving] = useState(false);
  const [gps, setGps] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<Warning[]>([]);
  const [posError, setPosError] = useState<string | null>(null);
  const [voice, setVoice] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const lastSpoken = useRef<string>("");

  const route = ROUTES.find((r) => r.id === routeId) ?? ROUTES[0];
  const cum = useMemo(() => cumKm(route.coords), [route]);
  const demoPos = pointAt(route.coords, cum, km);
  const pos = posMode === "gps" && gps ? gps : { lng: demoPos[0], lat: demoPos[1] };

  // Simulated drive: advance along the route (time-compressed so the demo fits in a video)
  useEffect(() => {
    if (!driving || posMode !== "demo") return;
    const id = setInterval(() => {
      setKm((k) => (k + (speed / 3600) * 12 > cum[cum.length - 1] - 1 ? 5 : k + (speed / 3600) * 12));
    }, 1000);
    return () => clearInterval(id);
  }, [driving, posMode, speed, cum]);

  // Real GPS
  useEffect(() => {
    if (posMode !== "gps") return;
    if (!navigator.geolocation) { setGpsError("This browser has no GPS access"); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => { setGps({ lat: p.coords.latitude, lng: p.coords.longitude }); setGpsError(null); },
      (e) => setGpsError(e.code === 1 ? "Location permission denied" : "Waiting for GPS…"),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [posMode]);

  // Position -> warnings, every 3 s
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const r = await post<{ warnings: Warning[] }>("/position", { vehicleId, lat: pos.lat, lng: pos.lng, routeId, source: "real", speedKmh: speed });
        if (!alive) return;
        setWarnings(r.warnings);
        setPosError(null);
        const top = r.warnings[0];
        const key = top ? `${top.hazardType}:${top.level}` : "";
        if (top && key !== lastSpoken.current) {
          if (voice) speakOnce(top.speak);
          navigator.vibrate?.([200, 100, 200]);
        }
        lastSpoken.current = key;
      } catch (e) {
        if (alive) setPosError((e as Error).message);
      }
    };
    tick();
    const id = setInterval(tick, 3000);
    return () => { alive = false; clearInterval(id); };
  }, [pos.lat.toFixed(4), pos.lng.toFixed(4), routeId, voice]);

  // Warned drivers slow down in the simulated drive
  useEffect(() => {
    const top = warnings[0];
    const target = top && (top.hazardType === "fog" || top.hazardType === "mixed") ? (top.distanceKm < 1 ? 40 : 55) : 90;
    const id = setTimeout(() => setSpeed((s) => Math.round(s + (target - s) * 0.5)), 800);
    return () => clearTimeout(id);
  }, [warnings, speed]);

  const hazards = usePoll(async () => decodeCells((await api<{ cells: any[] }>("/hazards")).cells), 4000);
  const routes = usePoll(() => api<{ recommended: string; routes: RouteScore[] }>(`/routes?profile=${profile}`), 15000, [profile]);

  async function report(kind: "tap_fog" | "tap_smog" | "tap_clear") {
    setSending(kind);
    const t0 = performance.now();
    try {
      const r = await post<{ cells: string[] }>("/observations", { vehicleId, kind, lat: pos.lat, lng: pos.lng, source: "real", night: new Date().getHours() >= 18 || new Date().getHours() < 7, demoPosition: posMode === "demo" });
      setToast("Report sent · fusing…");
      const cell = r.cells[0];
      // Measure: tap -> visible on the shared hazard map
      for (let i = 0; i < 20; i++) {
        await new Promise((res) => setTimeout(res, 500));
        const h = decodeCells((await api<{ cells: any[] }>("/hazards?sim=0&env=0")).cells);
        if (h.find((c) => c.cell === cell && c.sources.includes("real"))) {
          setToast(`On the shared map in ${((performance.now() - t0) / 1000).toFixed(1)} s · thank you`);
          hazards.refresh();
          break;
        }
        if (i === 19) setToast("Sent. The map will update shortly.");
      }
    } catch (e) {
      setToast(`Could not send: ${(e as Error).message}. Try again.`);
    } finally {
      setSending(null);
      setTimeout(() => setToast(null), 5000);
    }
  }

  const top = warnings[0];
  const rec = routes.data?.routes.find((r) => r.id === routes.data?.recommended);
  const cur = routes.data?.routes.find((r) => r.id === routeId);
  const remainingKm = Math.max(0, route.distanceKm - km);
  const nearby: HazardCell[] = hazards.data ?? [];

  const layers = [
    hazardLayer(nearby, "severity"),
    routesLayer(routeId, routes.data?.recommended),
    vehiclesLayer([{ id: vehicleId, lat: pos.lat, lng: pos.lng, source: "real", warned: !!top }], "me"),
  ];

  return (
    <div className="drive">
      <ModeBanner mode="live" />
      <div className="drive-map">
        <MapView layers={layers} initialView={{ longitude: pos.lng, latitude: pos.lat, zoom: 10.5 }} follow={driving || posMode === "gps" ? { longitude: pos.lng, latitude: pos.lat } : null} />
        {top ? (
          <div className={`alert alert-${top.hazardType} alert-${top.level}`} role="alert" aria-live="assertive">
            <div className="alert-head">
              <span className="alert-icon" aria-hidden>{top.hazardType === "smog" ? "😷" : "🌫"}</span>
              <div>
                <div className="alert-title">{top.title}</div>
                <div className="alert-dist">{top.distanceKm < 0.6 ? "You are in it" : `in ${top.distanceKm.toFixed(1)} km`} · {top.level} · confidence {Math.round(top.confidence * 100)}%</div>
              </div>
            </div>
            <ul className="alert-advice">{top.advice.slice(0, 3).map((a) => <li key={a}>{a}</li>)}</ul>
            <div className="alert-src">Based on: {top.sources.map((s) => <SourceTag key={s} s={s as any} />)} {top.pm25 != null && <span className="muted">· PM2.5 ≈ {Math.round(top.pm25)} µg/m³ (model)</span>}</div>
          </div>
        ) : (
          <div className="clear-chip" aria-live="polite">✓ No fog or smog reported in the next 12 km</div>
        )}
        <div className="hud">
          <div><span className="hud-big">{speed}</span><span className="hud-unit">km/h</span></div>
          <div className="hud-sep" />
          <div><span className="hud-big">{remainingKm.toFixed(0)}</span><span className="hud-unit">km to {DESTINATION.name}</span></div>
        </div>
      </div>

      <div className="sheet">
        {posError && <ErrorBox error={`Live warnings paused: ${posError}`} />}
        {gpsError && posMode === "gps" && <ErrorBox error={gpsError} />}

        <div className="report" aria-label="Report conditions">
          <div className="sheet-title">What do you see right now?</div>
          <div className="report-btns">
            <button className="rbtn rbtn-fog" disabled={!!sending} onClick={() => report("tap_fog")}>🌫<span>Fog</span></button>
            <button className="rbtn rbtn-smog" disabled={!!sending} onClick={() => report("tap_smog")}>😷<span>Smoke / smog</span></button>
            <button className="rbtn rbtn-clear" disabled={!!sending} onClick={() => report("tap_clear")}>☀<span>Clear</span></button>
          </div>
          {toast && <div className="toast" role="status">{toast}</div>}
        </div>

        <div className="route-card">
          <div className="row between">
            <div className="sheet-title">Route to {DESTINATION.name}</div>
            <div className="seg" role="group" aria-label="Routing profile">
              <button className={profile === "safety" ? "on" : ""} onClick={() => setProfile("safety")}>Safety first</button>
              <button className={profile === "health" ? "on" : ""} onClick={() => setProfile("health")}>Health first</button>
            </div>
          </div>
          {routes.loading && !routes.data && <div className="muted">Scoring routes…</div>}
          {routes.error && !routes.data && <ErrorBox error={routes.error} onRetry={routes.refresh} />}
          {routes.data && (
            <ul className="routes">
              {routes.data.routes.map((r) => (
                <li key={r.id} className={r.id === routeId ? "active" : ""}>
                  <button onClick={() => setRouteId(r.id)}>
                    <div className="row between">
                      <strong>{r.name}</strong>
                      {r.id === routes.data!.recommended && <span className="pill">Recommended</span>}
                    </div>
                    <div className="muted small">
                      {Math.round(r.travelMin)} min · {r.distanceKm} km · fog risk {r.visibilityRisk.toFixed(1)} · exposure idx {r.exposureIndex.toFixed(1)}
                      {r.worst && <> · worst: {TYPE_LABEL[r.worst.hazardType as keyof typeof TYPE_LABEL] ?? r.worst.hazardType} ({r.worst.level})</>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {rec && cur && rec.id !== routeId && (
            <button className="btn btn-primary wide" onClick={() => setRouteId(rec.id)}>
              Switch to {rec.name} · lower hazard cost ({rec.cost.toFixed(0)} vs {cur.cost.toFixed(0)})
            </button>
          )}
        </div>

        <div className="controls">
          <div className="seg" role="group" aria-label="Position source">
            <button className={posMode === "demo" ? "on" : ""} onClick={() => setPosMode("demo")}>Demo position</button>
            <button className={posMode === "gps" ? "on" : ""} onClick={() => setPosMode("gps")}>My GPS</button>
          </div>
          {posMode === "demo" && (
            <button className="btn btn-ghost" onClick={() => setDriving((d) => !d)}>{driving ? "⏸ Pause drive" : "▶ Start drive"}</button>
          )}
          <label className="toggle"><input type="checkbox" checked={voice} onChange={(e) => setVoice(e.target.checked)} /> Voice alerts</label>
          <Link className="btn btn-ghost" to="/ops">Ops view →</Link>
        </div>
        <p className="fineprint">
          Warnings come from crowd reports plus weather and air-quality models, combined by simple rules. They are an aid, not a guarantee: always drive to the conditions you see.
          In demo position mode your position moves along the route (time-compressed); your taps are still real reports.
        </p>
      </div>
    </div>
  );
}
