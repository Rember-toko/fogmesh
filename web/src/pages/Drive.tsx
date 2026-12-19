import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { MapView } from "../components/MapView";
import { hexLayer, routesLayer, vehiclesLayer } from "../components/layers";
import { SourceTag, ErrorBox, Segmented, Switch, Spinner } from "../components/ui";
import { Icon } from "../components/Icon";
import { api, post } from "../lib/api";
import { usePoll } from "../lib/usePoll";
import { decodeCells, fetchHazards, HazardCell } from "../lib/data";
import { useRegion, routeById, routesOf, tripOf } from "../lib/region";

interface Warning { hazardType: "fog" | "smog" | "mixed"; level: string; severity: number; confidence: number; distanceKm: number; title: string; advice: string[]; speak: string; pm25: number | null; sources: string[] }
/** One route as ranked by the optimiser (the same ranking the Routes page shows). */
interface RouteScore { routeId: string; name: string; distanceKm: number; expectedMin: number; riskKm: number; lowVisKm: number; peakPm25: number | null }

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
  const region = useRegion();
  const city = region.id === "bangalore";
  const cruise = city ? 40 : 90; // normal speed: city roads vs expressway
  const startKm = city ? region.demo.startKm + 5 : 48; // a few km before the demo fog bank
  const [routeId, setRouteId] = useState(region.demo.routeId);
  const [profile, setProfile] = useState<"safety" | "health">("safety");
  const [posMode, setPosMode] = useState<"demo" | "gps">("demo");
  const [km, setKm] = useState(startKm);
  const [speed, setSpeed] = useState(cruise);
  const [driving, setDriving] = useState(false);
  const [gps, setGps] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<Warning[]>([]);
  const [posError, setPosError] = useState<string | null>(null);
  const [voice, setVoice] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const lastSpoken = useRef<string>("");

  // Switching city puts the car back on that city's demo route.
  useEffect(() => { if (routeById(routeId)?.region !== region.id) { setRouteId(region.demo.routeId); setKm(startKm); setSpeed(cruise); setWarnings([]); } }, [region.id]);
  const route = routeById(routeId) ?? routeById(region.demo.routeId)!;
  const trip = tripOf(region.id, route.trip);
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
        const r = await post<{ warnings: Warning[] }>("/position", { vehicleId, lat: pos.lat, lng: pos.lng, routeId, source: posMode === "demo" ? "sim" : "real", speedKmh: speed }); // a demo-driven position is not a real vehicle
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
  }, [pos.lat.toFixed(4), pos.lng.toFixed(4), routeId, voice, posMode]);

  // Warned drivers slow down in the simulated drive
  useEffect(() => {
    const top = warnings[0];
    const target = top && (top.hazardType === "fog" || top.hazardType === "mixed") ? Math.round(cruise * (top.distanceKm < 1 ? 0.45 : 0.6)) : cruise;
    const id = setTimeout(() => setSpeed((s) => Math.round(s + (target - s) * 0.5)), 800);
    return () => clearTimeout(id);
  }, [warnings, speed]);

  const hazards = usePoll(async () => (await fetchHazards(region.id)).cells, 4000, [region.id]);
  // Same ranking as the Routes page: one scorer (backend/src/optimiser.ts) for every screen.
  const routes = usePoll(async () => {
    const r = await api<{ bestNow: string; now: RouteScore[]; trip: string; region: string; profile: string; why: string }>(`/optimise?region=${region.id}&trip=${trip.id}&profile=${profile}`);
    return r.region === region.id && r.trip === trip.id && r.profile === profile ? r : null; // drop a late answer
  }, 15000, [profile, region.id, trip.id]);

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
        const h = decodeCells((await api<{ cells: any[] }>(`/hazards?region=${region.id}&layer=live&sim=0&env=0`)).cells);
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
  const rec = routes.data?.now.find((r) => r.routeId === routes.data?.bestNow);
  const cur = routes.data?.now.find((r) => r.routeId === routeId);
  const remainingKm = Math.max(0, route.distanceKm - km);
  const nearby: HazardCell[] = hazards.data ?? [];

  const layers = [
    hexLayer(nearby),
    routesLayer(routeId, routes.data?.bestNow, routesOf(region.id, trip.id)),
    vehiclesLayer([{ id: vehicleId, lat: pos.lat, lng: pos.lng, source: posMode === "demo" ? "sim" : "real", warned: !!top }], "me"),
  ];

  const glyphFor = (t: string) => (t === "smog" ? "smog" : "fog");

  return (
    <div className="drive">
      <div className="drive-map">
        <MapView key={region.id} layers={layers} initialView={{ longitude: pos.lng, latitude: pos.lat, zoom: city ? 13 : 10.5 }} follow={driving || posMode === "gps" ? { longitude: pos.lng, latitude: pos.lat } : null} />
      </div>

      <div className="drive-overlay">
        {top ? (
          <div className={`alert glass alert-${top.hazardType} alert-${top.level}`} role="alert" aria-live="assertive">
            <div className="alert-head">
              <span className="alert-glyph"><Icon name={glyphFor(top.hazardType)} /></span>
              <div>
                <div className="alert-title">{top.title}</div>
                <div className="alert-dist">{top.distanceKm < 0.6 ? <b>You are in it</b> : <>in <b>{top.distanceKm.toFixed(1)} km</b></>} · {top.level} · {Math.round(top.confidence * 100)}% confidence</div>
              </div>
            </div>
            <ul className="alert-advice">{top.advice.slice(0, 3).map((a) => <li key={a}>{a}</li>)}</ul>
            <div className="alert-src">Based on {top.sources.map((s) => <SourceTag key={s} s={s as any} />)} {top.pm25 != null && <span>· PM2.5 ≈ {Math.round(top.pm25)} µg/m³ (model)</span>}</div>
          </div>
        ) : (
          <div className="clear-chip glass" aria-live="polite"><span className="ok"><Icon name="check" strokeWidth={3} /></span>No fog or smog reported in the next 12 km</div>
        )}
      </div>

      <div className="hud" aria-label="Trip">
        <div className="hud-tile glass"><span className="hud-big">{speed}</span><span className="hud-unit">km/h</span></div>
        <div className="hud-tile glass"><span className="hud-big">{remainingKm.toFixed(0)}</span><span className="hud-unit">km to {trip.destination.name}</span></div>
      </div>

      <div className="sheet glass">
        <div className="grabber" aria-hidden />
        <div className="sheet-head">
          <h2>{trip.destination.name}</h2>
          {region.trips.length > 1 && (
            <select className="trip-pick" aria-label="Trip" value={trip.id} onChange={(e) => { const t = tripOf(region.id, e.target.value); setRouteId(t.routeIds[0]); setKm(2); setWarnings([]); }}>
              {region.trips.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
          <p>{cur ? `${cur.name} · ${Math.round(cur.expectedMin)} min · ${cur.distanceKm} km` : route.name}</p>
        </div>
        {posError && <ErrorBox error={`Live warnings paused: ${posError}`} />}
        {gpsError && posMode === "gps" && <ErrorBox error={gpsError} />}

        <section aria-label="Report conditions">
          <div className="sheet-title">What do you see?</div>
          <div className="report-btns">
            <button className="rbtn" disabled={!!sending} onClick={() => report("tap_fog")}><span className="glyph g-fog"><Icon name="fog" /></span>Fog</button>
            <button className="rbtn" disabled={!!sending} onClick={() => report("tap_smog")}><span className="glyph g-smog"><Icon name="smog" /></span>Smog</button>
            <button className="rbtn" disabled={!!sending} onClick={() => report("tap_clear")}><span className="glyph g-clear"><Icon name="sun" /></span>Clear</button>
          </div>
          {toast && <div className="toast" role="status"><Icon name="location" size={18} />{toast}</div>}
        </section>

        <section aria-label="Route">
          <div className="sheet-title">
            Your route
            <Segmented label="What matters most" value={profile} onChange={setProfile}
              options={[{ value: "safety", label: "Avoid fog" }, { value: "health", label: "Avoid smog" }]} />
          </div>
          {routes.error && !routes.data && <ErrorBox error={routes.error} onRetry={routes.refresh} />}
          {!routes.data && !routes.error && <Spinner label="Checking routes…" />}
          {cur && (
            <div className="route-now">
              <span className="route-now-name">{cur.name}{cur.routeId === routes.data?.bestNow && <span className="pill">Best now</span>}</span>
              <span className="route-meta">{Math.round(cur.expectedMin)} min · fog {cur.riskKm >= 0.3 ? `${cur.riskKm.toFixed(1)} km` : "none"}</span>
            </div>
          )}
          {rec && cur && rec.routeId !== routeId && (
            <>
              <p className="route-why">{routes.data?.why}</p>
              <button className="btn btn-primary wide btn-lg" onClick={() => setRouteId(rec.routeId)}>
                <Icon name="route" size={18} /> Switch to {rec.name}
              </button>
            </>
          )}
          <Link className="btn btn-plain wide" to="/routes">Plan: compare routes and when to leave <Icon name="chevron" size={14} /></Link>
        </section>

        <section aria-label="Settings">
          <div className="sheet-title">Position</div>
          <div className="settings">
            <div>
              <span>Source</span>
              <Segmented label="Position source" value={posMode} onChange={setPosMode}
                options={[{ value: "demo", label: "Demo" }, { value: "gps", label: "My GPS" }]} />
            </div>
            {posMode === "demo" && (
              <div>
                <span>Simulated drive</span>
                <button className="btn btn-tinted btn-sm" onClick={() => setDriving((d) => !d)}>
                  <Icon name={driving ? "pause" : "play"} size={14} /> {driving ? "Pause" : "Start"}
                </button>
              </div>
            )}
            <Switch label={<span className="row gap"><Icon name="speaker" size={18} /> Voice alerts</span>} checked={voice} onChange={setVoice} />
            <Link to="/ops"><span>Live map</span><Icon name="chevron" size={16} /></Link>
          </div>
        </section>

        <p className="fineprint">
          Warnings combine crowd reports with weather and air-quality models using simple rules. They are an aid, not a guarantee: always drive to the conditions you see.
          In demo mode your position moves along the route, time-compressed; your taps are still real reports.
        </p>
      </div>
    </div>
  );
}
