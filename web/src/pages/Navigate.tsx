// Navigate: search a trip, compare live routes scored with the weather you will actually drive through, then drive it
// turn by turn. While driving, the route is re-scored every minute (weather + crowd reports); if a safer route
// appears it is offered and taken after a short countdown, like a "faster route found" prompt.
import { useEffect, useMemo, useRef, useState } from "react";
import { PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import { H3HexagonLayer } from "@deck.gl/geo-layers";
import type { Map as MLMap } from "maplibre-gl";
import { MapView } from "../components/MapView";
import { Icon } from "../components/Icon";
import { Maneuver } from "../components/Maneuver";
import { api, ApiError, post } from "../lib/api";
import { REGIONS } from "../lib/region";
import { decodeCells, HazardCell } from "../lib/data";
import { announce, onToast, Toast, useAlertMode, AlertMode, ALERT_MODE_LABEL, notifyBlocked } from "../lib/alerts";
import {
  ADVICE, clock, distM, fmtDist, fmtMin, KIND_COLOR, LngLat, NavResult, overlap, Place, pointAtKm, Priority, remaining,
  ScoredRoute, snap, spokenDist, Stretch, stretchTitle, warnable,
} from "../lib/navigation";

const PRESETS = REGIONS.flatMap((r) => r.trips.map((t) => ({ id: `${r.id}:${t.id}`, label: t.name, from: { title: t.origin.name, lng: t.origin.lng, lat: t.origin.lat }, to: { title: t.destination.name, lng: t.destination.lng, lat: t.destination.lat } })));
const PRIORITIES: { value: Priority; label: string; hint: string }[] = [
  { value: "safety", label: "Safest", hint: "Avoid fog, storms and heavy rain" },
  { value: "time", label: "Fastest", hint: "Quickest with live traffic and safe speeds" },
  { value: "health", label: "Cleanest air", hint: "Avoid smog (PM2.5) as well" },
];
const MY_LOCATION = "Your location";

function slice(route: ScoredRoute, fromKm: number, toKm: number): LngLat[] {
  const a = pointAtKm(route, fromKm), b = pointAtKm(route, toKm);
  const mid = route.coords.slice(a.idx + 1, b.idx + 1);
  return [a.p, ...mid, b.p];
}
const levelWord = (s: Stretch) => (s.level === "severe" ? "Severe" : s.level === "high" ? "High" : s.level === "moderate" ? "Moderate" : "Low");
const safeSpeed = (s: Stretch) => (s.kind === "fog" ? (s.level === "severe" ? 25 : s.level === "high" ? 40 : 60) : s.kind === "storm" ? 40 : s.kind === "rain" ? (s.level === "high" ? 40 : 60) : null);

export default function Navigate() {
  const [from, setFrom] = useState<Place | null>(null);
  const [to, setTo] = useState<Place | null>(null);
  const [priority, setPriority] = useState<Priority>("safety");
  const [res, setRes] = useState<NavResult | null>(null);
  const [selId, setSelId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [myPos, setMyPos] = useState<LngLat | null>(null);
  const [driving, setDriving] = useState<{ route: ScoredRoute; dest: Place; sim: boolean; alts: ScoredRoute[] } | null>(null);
  const mapRef = useRef<MLMap | null>(null);

  // Ask for the device position only if the user already allowed it (no prompt on page load).
  useEffect(() => {
    (navigator as any).permissions?.query({ name: "geolocation" }).then((p: PermissionStatus) => {
      if (p.state === "granted") navigator.geolocation.getCurrentPosition((g) => setMyPos([g.coords.longitude, g.coords.latitude]), () => {}, { timeout: 8000 });
    }).catch(() => {});
  }, []);

  const origin: Place | null = from ?? (myPos ? { title: MY_LOCATION, lng: myPos[0], lat: myPos[1] } : null);

  // Fetch routes whenever the trip or priority changes.
  const reqId = useRef(0);
  useEffect(() => {
    if (!origin || !to) { setRes(null); return; }
    const id = ++reqId.current;
    setLoading(true); setErr(null);
    api<NavResult>("/navigate", { method: "POST", body: JSON.stringify({ from: [origin.lng, origin.lat], to: [to.lng, to.lat], priority }), timeoutMs: 25_000 })
      .then((r) => { if (id !== reqId.current) return; setRes(r); setSelId(r.recommended); })
      .catch((e: ApiError) => id === reqId.current && setErr(e.message))
      .finally(() => id === reqId.current && setLoading(false));
  }, [origin?.lng, origin?.lat, to?.lng, to?.lat, priority]);

  // Frame the routes.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !res || driving) return;
    let w = 180, s = 90, e = -180, n = -90;
    for (const r of res.routes) for (const [x, y] of r.coords) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
    const side = window.innerWidth > 760;
    m.fitBounds([[w, s], [e, n]], { padding: side ? { left: 460, right: 70, top: 70, bottom: 70 } : { left: 30, right: 30, top: 90, bottom: 360 }, duration: 700 });
  }, [res, driving]);

  const sel = res?.routes.find((r) => r.id === selId) ?? res?.routes[0] ?? null;

  if (driving) return <Drive key={driving.route.id + driving.dest.title} start={driving} priority={priority} onEnd={() => setDriving(null)} onReplace={(route) => setDriving((d) => d && { ...d, alts: [], route: { ...route, id: `${route.id}.${Date.now().toString(36)}` } })} />;

  const layers = [
    ...(res?.routes ?? []).filter((r) => r.id !== sel?.id).map((r) => new PathLayer({
      id: `alt-${r.id}`, data: [r], getPath: (d: ScoredRoute) => d.coords, getColor: [150, 156, 168], getWidth: 6, widthUnits: "pixels", capRounded: true, jointRounded: true, pickable: true,
    })),
    sel && new PathLayer({ id: "sel-casing", data: [sel], getPath: (d: ScoredRoute) => d.coords, getColor: [255, 255, 255], getWidth: 11, widthUnits: "pixels", capRounded: true, jointRounded: true }),
    sel && new PathLayer({ id: "sel", data: [sel], getPath: (d: ScoredRoute) => d.coords, getColor: [26, 115, 232], getWidth: 7, widthUnits: "pixels", capRounded: true, jointRounded: true }),
    sel && new PathLayer({
      id: "sel-hz", data: sel.stretches.filter(warnable), getPath: (s: Stretch) => slice(sel, s.fromKm, s.toKm),
      getColor: (s: Stretch) => KIND_COLOR[s.kind], getWidth: 8, widthUnits: "pixels", capRounded: true, pickable: true,
    }),
    origin && to && new ScatterplotLayer({
      id: "ends", data: [{ p: [origin.lng, origin.lat], end: false }, { p: [to.lng, to.lat], end: true }], getPosition: (d: any) => d.p,
      getFillColor: (d: any) => (d.end ? [220, 38, 38] : [255, 255, 255]), getLineColor: [13, 13, 13], lineWidthMinPixels: 2.5, stroked: true, radiusUnits: "pixels", getRadius: 7,
    }),
  ].filter(Boolean);

  return (
    <main className="navigate">
      <div className="map-full">
        <MapView layers={layers as any} onMap={(m) => (mapRef.current = m)} controlsAt="bottom-right"
          onClick={(info) => { const o: any = info.object; if (o?.id && o.coords) setSelId(o.id); }}
          getTooltip={(info) => { const s: any = info.object; return s?.kind ? { html: `<b>${stretchTitle(s)}</b> · ${s.detail}<br/>${s.source === "crowd" ? "From driver reports" : "Weather forecast for when you pass"}` } : null; }} />
      </div>
      <aside className="panel plan-panel">
        <h1 className="panel-title">Where to?</h1>
        <div className="trip-inputs">
          <div className="trip-dots" aria-hidden><i className="d-from" /><span /><i className="d-to" /></div>
          <div className="trip-fields">
            <PlaceInput label="From" value={from} placeholder={myPos ? MY_LOCATION : "Choose a starting point"} near={myPos} onChange={setFrom} allowMyLocation onMyLocation={() => {
              navigator.geolocation?.getCurrentPosition((g) => { setMyPos([g.coords.longitude, g.coords.latitude]); setFrom(null); }, () => setErr("Location permission was denied. Type a starting point instead."), { timeout: 10_000, enableHighAccuracy: true });
            }} />
            <PlaceInput label="To" value={to} placeholder="Choose destination" near={origin ? [origin.lng, origin.lat] : myPos} onChange={setTo} autoFocus />
          </div>
          <button className="icon-btn" title="Swap" aria-label="Swap start and destination" onClick={() => { const f = origin; setFrom(to); setTo(f && f.title !== MY_LOCATION ? f : f); }} disabled={!to || !origin}><Icon name="swap" size={18} /></button>
        </div>

        <div className="seg-row" role="radiogroup" aria-label="Priority">
          {PRIORITIES.map((p) => (
            <button key={p.value} role="radio" aria-checked={priority === p.value} className={priority === p.value ? "on" : ""} title={p.hint} onClick={() => setPriority(p.value)}>{p.label}</button>
          ))}
        </div>

        {!res && !loading && (
          <div className="quick">
            <div className="label">Try a trip</div>
            {PRESETS.map((p) => (
              <button key={p.id} className="quick-trip" onClick={() => { setFrom(p.from); setTo(p.to); }}>
                <Icon name="route" size={16} /><span>{p.label}</span>
              </button>
            ))}
            <p className="hint">Works for any drive in India. Routes come from Amazon Location Service with live traffic; each one is checked against the weather forecast for the time you'll pass every stretch, plus fog reported by other drivers.</p>
          </div>
        )}

        {err && <div className="alert-line bad"><Icon name="warn" size={16} /> {err}</div>}
        {loading && <div className="loading-line"><span className="spin" /> Checking routes and the weather along them…</div>}

        {res && !loading && (
          <>
            <ul className="route-list">
              {res.routes.map((r) => (
                <li key={r.id}>
                  <button className={`route-card ${r.id === sel?.id ? "on" : ""}`} onClick={() => setSelId(r.id)}>
                    <div className="rc-top">
                      <span className="rc-time">{fmtMin(r.etaMin)}</span>
                      <span className="rc-dist">{r.distanceKm} km</span>
                      {r.tags.map((t) => <span key={t} className={`tag-pill ${t === "Recommended" ? "dark" : ""}`}>{t}</span>)}
                    </div>
                    <div className="rc-label">{r.label}</div>
                    <div className={`rc-wx ${r.stretches.some(warnable) ? "warn" : "ok"}`}>
                      <Icon name={r.stretches.some((s) => warnable(s) && s.kind === "fog") ? "fog" : r.stretches.some((s) => warnable(s) && (s.kind === "rain" || s.kind === "storm")) ? "rain" : "check"} size={15} />
                      <span>{r.summary}</span>
                    </div>
                    {r.weatherMin >= 0.5 && <div className="rc-extra">Includes {fmtMin(r.weatherMin)} at safe speeds · {fmtMin(r.trafficMin)} in traffic alone</div>}
                  </button>
                </li>
              ))}
            </ul>
            <p className="why">{res.why}</p>
            {sel && sel.stretches.length > 0 && (
              <details className="hz-details">
                <summary>On this route ({sel.stretches.length})</summary>
                <ul className="hz-list">
                  {sel.stretches.map((s, k) => (
                    <li key={k}>
                      <i style={{ background: `rgb(${KIND_COLOR[s.kind].join(",")})` }} />
                      <div><b>{stretchTitle(s)}</b> · {s.toKm - s.fromKm < 1 ? `${Math.round((s.toKm - s.fromKm) * 1000)} m` : `${(s.toKm - s.fromKm).toFixed(1)} km`}{s.near ? ` on ${s.near}` : ""}
                        <div className="sub">km {s.fromKm.toFixed(1)} · in about {fmtMin(s.atMin)} · {s.detail} · <span className={`src ${s.source}`}>{s.source === "crowd" ? "DRIVERS" : "FORECAST"}</span></div></div>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="start-row">
              <button className="btn-primary big" disabled={!sel} onClick={() => sel && to && setDriving({ route: sel, dest: to, sim: !(origin?.title === MY_LOCATION), alts: res.routes.filter((r) => r.id !== sel.id) })}>
                <Icon name="nav" size={18} /> Start
              </button>
              <span className="hint">{origin?.title === MY_LOCATION ? "Uses your GPS" : "Simulated drive along the route (demo)"}</span>
            </div>
            <p className="fine">Weather: Open-Meteo forecast and air quality (CC BY 4.0), read for the time you reach each of {res.weather.samples} points. Routes: Amazon Location Service. Heuristic guidance, not a guarantee.</p>
          </>
        )}
      </aside>
    </main>
  );
}

// ---------------- place search ----------------
function PlaceInput({ label, value, placeholder, near, onChange, allowMyLocation, onMyLocation, autoFocus }: {
  label: string; value: Place | null; placeholder: string; near: LngLat | null; onChange: (p: Place | null) => void;
  allowMyLocation?: boolean; onMyLocation?: () => void; autoFocus?: boolean;
}) {
  const [text, setText] = useState(value?.title ?? "");
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Place[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setText(value?.title ?? ""); }, [value?.title, value?.lng]);
  useEffect(() => {
    if (!open || text.trim().length < 3 || text === value?.title) { setList([]); return; }
    const t = setTimeout(() => {
      setBusy(true);
      const q = new URLSearchParams({ q: text.trim(), ...(near ? { lng: String(near[0]), lat: String(near[1]) } : {}) });
      api<{ places: Place[] }>(`/places?${q}`).then((r) => setList(r.places)).catch(() => setList([])).finally(() => setBusy(false));
    }, 320);
    return () => clearTimeout(t);
  }, [text, open]);
  return (
    <div className="place">
      <input aria-label={label} value={text} placeholder={placeholder} autoFocus={autoFocus}
        onChange={(e) => { setText(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 180)} />
      {value && <button className="clear-x" aria-label={`Clear ${label}`} onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(null); setText(""); }}><Icon name="close" size={14} /></button>}
      {open && (list.length > 0 || busy || allowMyLocation) && (
        <ul className="suggest">
          {allowMyLocation && <li><button onMouseDown={(e) => e.preventDefault()} onClick={() => { onMyLocation?.(); setOpen(false); }}><Icon name="target" size={16} /><span><b>{MY_LOCATION}</b></span></button></li>}
          {busy && <li className="muted"><span className="spin" /> Searching…</li>}
          {list.map((p) => (
            <li key={p.id ?? p.title}><button onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(p); setText(p.title); setOpen(false); }}>
              <Icon name="location" size={16} /><span><b>{p.title}</b><small>{p.address}</small></span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------- turn-by-turn ----------------
interface Pos { p: LngLat; idx: number; km: number; bearing: number; speedKmh: number; offM: number }

function Drive({ start, priority, onEnd, onReplace }: { start: { route: ScoredRoute; dest: Place; sim: boolean; alts: ScoredRoute[] }; priority: Priority; onEnd: () => void; onReplace: (r: ScoredRoute) => void }) {
  const route = start.route;
  const [sim, setSim] = useState(start.sim);
  const [speedX, setSpeedX] = useState(8);
  const [pos, setPos] = useState<Pos>({ p: route.coords[0], idx: 0, km: 0, bearing: 0, speedKmh: 0, offM: 0 });
  const [stretches, setStretches] = useState<Stretch[]>(route.stretches);
  const [offer, setOffer] = useState<{ route: ScoredRoute; reason: string; deadline: number } | null>(null);
  const [checkedAt, setCheckedAt] = useState(Date.now());
  const [checking, setChecking] = useState(false);
  const [arrived, setArrived] = useState(false);
  const [gpsErr, setGpsErr] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [alertMode, setAlertMode] = useAlertMode();
  const [crowd, setCrowd] = useState<HazardCell[]>([]);
  const [simMsg, setSimMsg] = useState<string | null>(null);
  const mapRef = useRef<MLMap | null>(null);
  const posRef = useRef(pos); posRef.current = pos;
  const stretchRef = useRef(stretches); stretchRef.current = stretches;
  const total = route.cumKm[route.cumKm.length - 1];
  const avgKmh = total / Math.max(0.05, route.trafficMin / 60);

  useEffect(() => onToast((t) => { setToasts((ts) => [t, ...ts].slice(0, 3)); setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== t.id)), 7000); }), []);

  // ---- position: simulated drive or GPS ----
  useEffect(() => {
    if (!sim) return;
    let km = posRef.current.km;
    const id = setInterval(() => {
      // drive at the route's average speed, slower inside fog / heavy-rain stretches (as a careful driver would)
      const hz = stretchRef.current.find((s) => km >= s.fromKm && km <= s.toKm && safeSpeed(s));
      const v = Math.min(avgKmh * 1.1, hz ? safeSpeed(hz)! : avgKmh * 1.1);
      km = Math.min(total, km + (v * speedX) / 3600 * 0.25);
      const q = pointAtKm(route, km);
      setPos({ p: q.p, idx: q.idx, km, bearing: q.bearing, speedKmh: v, offM: 0 });
    }, 250);
    return () => clearInterval(id);
  }, [sim, speedX, route.id]);

  const offCount = useRef(0);
  useEffect(() => {
    if (sim) return;
    if (!navigator.geolocation) { setGpsErr("No GPS on this device; switched to the simulated drive."); setSim(true); return; }
    const w = navigator.geolocation.watchPosition((g) => {
      const p: LngLat = [g.coords.longitude, g.coords.latitude];
      const s = snap(route, p, posRef.current.idx);
      setPos({ p, idx: s.idx, km: s.km, bearing: g.coords.heading ?? posRef.current.bearing, speedKmh: (g.coords.speed ?? 0) * 3.6, offM: s.offM });
      offCount.current = s.offM > 80 ? offCount.current + 1 : 0;
      if (offCount.current === 3) recheck("offroute");
    }, (e) => { setGpsErr(e.code === 1 ? "Location permission denied; switched to the simulated drive." : "No GPS fix yet…"); if (e.code === 1) setSim(true); }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 15_000 });
    return () => navigator.geolocation.clearWatch(w);
  }, [sim, route.id]);

  // ---- camera follows the car ----
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    m.easeTo({ center: pos.p, zoom: 15.6, pitch: 50, bearing: pos.bearing, duration: 260, easing: (t) => t, padding: window.innerWidth > 760 ? { top: 200, bottom: 40, left: 420, right: 40 } : { top: 260, bottom: 160, left: 0, right: 0 } });
  }, [pos.p[0], pos.p[1]]);

  // ---- next manoeuvre ----
  const next = route.steps.find((s) => route.cumKm[s.i] > pos.km + 0.005) ?? route.steps[route.steps.length - 1];
  const after = route.steps[route.steps.indexOf(next) + 1];
  const toNextM = Math.max(0, (route.cumKm[next.i] - pos.km) * 1000);
  const remainingKm = Math.max(0, total - pos.km);
  const remainingMin = route.etaMin * (remainingKm / Math.max(0.01, total));

  // spoken directions at distance thresholds that scale with speed
  useEffect(() => {
    if (arrived) return;
    const fast = Math.max(pos.speedKmh, avgKmh) > 65;
    const far = fast ? 1500 : 800, near = fast ? 500 : 250;
    const legM = next.distanceM;
    const key = `${route.id}:${next.i}`;
    if (next.type === "Arrive" && remainingKm < 0.04) {
      setArrived(true);
      announce({ title: "You have arrived", body: start.dest.title, kind: "direction", key: `${key}:arrive`, cooldownMs: 600_000 });
      return;
    }
    if (toNextM <= 60) announce({ title: next.text, kind: "direction", key: `${key}:now`, cooldownMs: 600_000, speak: next.type === "Arrive" ? "You have arrived" : `${next.text} now` });
    else if (toNextM <= near) announce({ title: `In ${fmtDist(toNextM)}`, body: next.text, kind: "direction", key: `${key}:near`, cooldownMs: 600_000, speak: `In ${spokenDist(toNextM)}, ${next.text}` });
    else if (toNextM <= far && legM > far * 1.4) announce({ title: `In ${fmtDist(toNextM)}`, body: next.text, kind: "direction", key: `${key}:far`, cooldownMs: 600_000, speak: `In ${spokenDist(toNextM)}, ${next.text}` });
  }, [Math.round(toNextM / 20), next.i]);

  // ---- hazards ahead ----
  const ahead = stretches.filter((s) => warnable(s) && s.toKm > pos.km).sort((a, b) => a.fromKm - b.fromKm)[0] ?? null;
  const inside = ahead && pos.km >= ahead.fromKm;
  const aheadKm = ahead ? Math.max(0, ahead.fromKm - pos.km) : null;
  useEffect(() => {
    if (!ahead) return;
    const id = `${route.id}:${ahead.kind}:${ahead.fromKm.toFixed(1)}`;
    const warnAt = Math.max(2, (Math.max(pos.speedKmh, avgKmh) / 60) * 4); // about 4 minutes ahead, at least 2 km
    const speed = safeSpeed(ahead);
    const where = ahead.near ? ` on ${ahead.near}` : "";
    const src = ahead.source === "crowd" ? "Reported by drivers" : "Forecast";
    if (inside) {
      announce({ title: `${stretchTitle(ahead)} now`, body: `${ahead.detail}. ${ADVICE[ahead.kind]}`, kind: "hazard", level: ahead.level, key: `${id}:in`, cooldownMs: 600_000, urgent: true,
        speak: `Entering ${stretchTitle(ahead).toLowerCase()}. ${speed ? `Keep under ${speed}. ` : ""}${ADVICE[ahead.kind]}` });
    } else if (aheadKm! <= warnAt) {
      announce({ title: `${stretchTitle(ahead)} in ${fmtDist(aheadKm! * 1000)}`, body: `${ahead.detail}${where}. ${src}.`, kind: "hazard", level: ahead.level, key: `${id}:ahead`, cooldownMs: 600_000, urgent: true,
        speak: `${stretchTitle(ahead)} in ${spokenDist(aheadKm! * 1000)}${where}. ${ahead.detail}. ${speed ? `Slow down to ${speed} kilometres an hour, ` : ""}${ADVICE[ahead.kind].toLowerCase()}` });
    }
  }, [ahead?.fromKm, ahead?.kind, inside, Math.round((aheadKm ?? 0) * 4)]);
  // say when a hazard is behind you
  const lastInside = useRef<Stretch | null>(null);
  useEffect(() => {
    if (inside) lastInside.current = ahead;
    else if (lastInside.current && pos.km > lastInside.current.toKm) {
      const s = lastInside.current; lastInside.current = null;
      announce({ title: `${stretchTitle(s)} clearing`, kind: "hazard", key: `${route.id}:${s.kind}:${s.fromKm.toFixed(1)}:out`, cooldownMs: 600_000, speak: `${stretchTitle(s)} clearing.` });
    }
  }, [inside, Math.round(pos.km * 10)]);

  // ---- live re-check: weather + crowd along the rest of the route; offer a safer route ----
  async function recheck(reason: "timer" | "offroute" | "sim") {
    if (checking || arrived) return;
    const p = posRef.current;
    setChecking(true);
    try {
      const rest = remaining(route, p.idx, p.p);
      const remMin = route.etaMin * (Math.max(0, total - p.km) / Math.max(0.01, total));
      const r = await api<NavResult>("/navigate", {
        method: "POST", timeoutMs: 25_000,
        body: JSON.stringify({ from: p.p, to: [start.dest.lng, start.dest.lat], priority, current: reason === "offroute" ? undefined : { coords: rest, remainingMin: remMin } }),
      });
      setCheckedAt(Date.now());
      if (reason === "offroute") {
        announce({ title: "Rerouting", body: r.routes[0].label, kind: "direction", key: `reroute:${Date.now()}`, speak: `Rerouting ${r.routes[0].label}.` });
        onReplace(r.routes[0]);
        return;
      }
      if (r.current) setStretches([...stretchRef.current.filter((s) => s.toKm <= p.km), ...r.current.stretches.map((s) => ({ ...s, fromKm: s.fromKm + p.km, toKm: s.toKm + p.km }))]);
      const best = r.routes[0];
      const same = overlap(best.coords, rest) > 0.85;
      const gain = (r.current?.cost ?? 0) - best.cost;
      if (r.current && !same && gain > Math.max(2, 0.06 * r.current.etaMin)) {
        const worst = r.current.stretches.filter(warnable).sort((a, b) => b.toKm - b.fromKm - (a.toKm - a.fromKm))[0];
        const extra = best.etaMin - r.current.etaMin;
        const why = worst ? `${stretchTitle(worst)} ahead${worst.near ? ` on ${worst.near}` : ""} (${worst.source === "crowd" ? (worst.detail.startsWith("simulated") ? "simulated reports, SIM" : "reported by drivers") : "forecast"})` : "Better conditions on another road";
        const reasonText = `${why}. ${best.label} avoids it${extra > 0.5 ? `, about ${fmtMin(extra)} longer` : extra < -0.5 ? ` and is ${fmtMin(-extra)} faster` : ""}.`;
        setOffer({ route: best, reason: reasonText, deadline: Date.now() + 10_000 });
        announce({ title: "Safer route found", body: reasonText, kind: "hazard", key: `offer:${best.label}`, cooldownMs: 120_000, urgent: true, speak: `Safer route found. ${reasonText} Switching in 10 seconds.` });
      }
    } catch { /* keep driving on the current route; try again next minute */ }
    finally { setChecking(false); }
  }
  useEffect(() => { const id = setInterval(() => recheck("timer"), 60_000); return () => clearInterval(id); }, [route.id, arrived]);
  useEffect(() => {
    if (!offer) return;
    const t = setTimeout(() => { announce({ title: "Route changed", body: offer.route.label, kind: "direction", key: `switch:${offer.route.label}`, speak: `Switching to ${offer.route.label}.` }); onReplace(offer.route); }, Math.max(0, offer.deadline - Date.now()));
    return () => clearTimeout(t);
  }, [offer]);

  // ---- crowd hexes near the route (FogMesh live layer) ----
  const region = useMemo(() => REGIONS.find((g) => { const [w, s, e, n] = g.bbox; const [x, y] = route.coords[Math.floor(route.coords.length / 2)]; return x >= w && x <= e && y >= s && y <= n; }), [route.id]);
  useEffect(() => {
    if (!region) return;
    const load = () => api<any>(`/hazards?region=${region.id}&layer=live`).then((r) => setCrowd(decodeCells(r.cells).filter((c) => c.type === "fog" || c.type === "smog" || c.type === "mixed"))).catch(() => {});
    load(); const id = setInterval(load, 15_000); return () => clearInterval(id);
  }, [region?.id]);

  // ---- report what you see (FogMesh crowd input) ----
  async function report(kind: "tap_fog" | "tap_smog" | "tap_clear") {
    const p = posRef.current.p;
    try {
      await post("/observations", { vehicleId: vid, kind, lat: p[1], lng: p[0], source: sim ? "sim" : "real", night: new Date().getHours() >= 18 || new Date().getHours() < 7, demoPosition: sim });
      announce({ title: "Thanks, report sent", body: `Shared with drivers behind you${sim ? " (tagged SIM: simulated position)" : ""}.`, kind: "info" });
    } catch { announce({ title: "Couldn't send the report", body: "Check your connection.", kind: "info" }); }
  }
  // Demo: simulated cars report fog 2.5-4 km ahead through the real pipeline (API Gateway -> SQS -> Lambda -> DynamoDB).
  async function simulateFogAhead() {
    const p = posRef.current;
    // put the fog where another road exists (the first stretch ahead that is >700 m from every alternative), so the
    // demo can show a reroute; on a road with no alternative it lands 3 km ahead and you only get the warning
    let at = p.km + 3;
    if (start.alts.length) {
      for (let km = p.km + 2; km < total - 2; km += 0.25) {
        const q = pointAtKm(route, km).p;
        if (start.alts.every((a) => a.coords.every((c, k) => k % 3 !== 0 || distM(c, q) > 700))) { at = km; break; }
      }
    }
    const obs = Array.from({ length: 8 }, (_, k) => {
      const q = pointAtKm(route, Math.min(total - 0.2, at + k * 0.22)).p;
      return { vehicleId: `sim-ahead-${k}`, kind: "sim_probe", source: "sim", lat: q[1], lng: q[0], visibilityIdx: 0.08 + 0.02 * (k % 3) };
    });
    setSimMsg("Simulated cars are reporting fog ahead…");
    try {
      await post("/observations", { observations: [...obs, ...obs.map((o) => ({ ...o, vehicleId: o.vehicleId + "b", visibilityIdx: 0.1 }))] });
      // on AWS the reports go through SQS (1 s batching window) and the fuse Lambda, so check twice
      setTimeout(() => recheck("sim"), 4000);
      setTimeout(() => { recheck("sim"); setSimMsg(null); }, 10000);
    } catch { setSimMsg("Couldn't reach the server."); setTimeout(() => setSimMsg(null), 4000); }
  }
  const vid = useMemo(() => `nav-${Math.random().toString(36).slice(2, 10)}`, []);

  const passed = slice(route, 0, pos.km), rest = slice(route, pos.km, total);
  const layers = [
    crowd.length && new H3HexagonLayer({ id: "crowd", data: crowd, getHexagon: (d: HazardCell) => d.cell, getFillColor: (d: HazardCell) => [...(d.type === "smog" ? KIND_COLOR.smog : KIND_COLOR.fog), Math.round(40 + 70 * d.confidence)] as any, stroked: false, extruded: false }),
    new PathLayer({ id: "passed", data: [passed], getPath: (d: any) => d, getColor: [160, 166, 178], getWidth: 8, widthUnits: "pixels", capRounded: true, jointRounded: true }),
    new PathLayer({ id: "rest-casing", data: [rest], getPath: (d: any) => d, getColor: [255, 255, 255], getWidth: 13, widthUnits: "pixels", capRounded: true, jointRounded: true }),
    new PathLayer({ id: "rest", data: [rest], getPath: (d: any) => d, getColor: [26, 115, 232], getWidth: 9, widthUnits: "pixels", capRounded: true, jointRounded: true }),
    new PathLayer({ id: "hz", data: stretches.filter((s) => warnable(s) && s.toKm > pos.km), getPath: (s: Stretch) => slice(route, Math.max(pos.km, s.fromKm), s.toKm), getColor: (s: Stretch) => (s.kind === "fog" ? [55, 48, 163] : KIND_COLOR[s.kind]), getWidth: 10, widthUnits: "pixels", capRounded: true }),
    offer && new PathLayer({ id: "offer", data: [offer.route], getPath: (d: ScoredRoute) => d.coords, getColor: [16, 150, 90], getWidth: 7, widthUnits: "pixels", capRounded: true, jointRounded: true }),
    new ScatterplotLayer({ id: "dest", data: [[start.dest.lng, start.dest.lat]], getPosition: (d: any) => d, getFillColor: [220, 38, 38], getLineColor: [255, 255, 255], lineWidthMinPixels: 3, stroked: true, radiusUnits: "pixels", getRadius: 8 }),
    new ScatterplotLayer({ id: "me", data: [pos.p], getPosition: (d: any) => d, getFillColor: [26, 115, 232], getLineColor: [255, 255, 255], lineWidthMinPixels: 4, stroked: true, radiusUnits: "pixels", getRadius: 10 }),
  ].filter(Boolean);

  const secs = offer ? Math.max(0, Math.ceil((offer.deadline - Date.now()) / 1000)) : 0;
  const [, tick] = useState(0);
  useEffect(() => { if (!offer) return; const id = setInterval(() => tick((x) => x + 1), 500); return () => clearInterval(id); }, [offer]);

  return (
    <main className="navigate driving">
      <div className="map-full"><MapView layers={layers as any} onMap={(m) => { mapRef.current = m; }} showControls={false} /></div>

      <div className="nav-top">
        <div className="maneuver">
          <div className="mv-icon"><Maneuver icon={arrived ? "arrive" : next.icon} size={56} /></div>
          <div className="mv-text">
            <div className="mv-dist">{arrived ? "Arrived" : fmtDist(toNextM)}</div>
            <div className="mv-road">{arrived ? start.dest.title : next.text}</div>
          </div>
        </div>
        {after && !arrived && toNextM < 2000 && <div className="mv-then">Then <Maneuver icon={after.icon} size={18} /> {after.text}</div>}
        {ahead && !arrived && (
          <div className={`hz-banner k-${ahead.kind} l-${ahead.level}`}>
            <Icon name={ahead.kind === "fog" ? "fog" : ahead.kind === "smog" ? "smog" : ahead.kind === "storm" ? "storm" : "rain"} size={22} />
            <div>
              <b>{inside ? `${stretchTitle(ahead)} now` : `${stretchTitle(ahead)} in ${fmtDist((aheadKm ?? 0) * 1000)}`}</b>
              <span>{ahead.detail}{safeSpeed(ahead) ? ` · keep under ${safeSpeed(ahead)} km/h` : ""}{ahead.source === "crowd" ? "" : " · forecast"}</span>
            </div>
          </div>
        )}
      </div>

      {offer && (
        <div className="offer">
          <div><b>Safer route found</b><p>{offer.reason}</p></div>
          <div className="offer-btns">
            <button className="btn-primary" onClick={() => onReplace(offer.route)}>Switch now</button>
            <button className="btn-quiet" onClick={() => setOffer(null)}>Keep route · {secs}s</button>
          </div>
        </div>
      )}

      <div className="toasts" aria-live="polite">
        {toasts.filter((t) => t.kind !== "direction").map((t) => <div key={t.id} className={`toast ${t.kind}`}><b>{t.title}</b>{t.body && <span>{t.body}</span>}</div>)}
      </div>

      <div className="nav-bottom">
        <div className="eta">
          <div className="eta-main"><b>{fmtMin(remainingMin)}</b><span>{remainingKm.toFixed(remainingKm < 10 ? 1 : 0)} km · arrive {clock(Date.now() + remainingMin * 60_000)}</span></div>
          <div className="eta-sub">{route.label} · checked {Math.max(0, Math.round((Date.now() - checkedAt) / 60_000))} min ago{checking ? " · checking…" : ""}</div>
        </div>
        <div className="nav-actions">
          <AlertModeButton mode={alertMode} onChange={setAlertMode} />
          <div className="report-row" role="group" aria-label="Report what you see">
            <button onClick={() => report("tap_fog")} title="Report fog"><Icon name="fog" size={18} /><span>Fog</span></button>
            <button onClick={() => report("tap_smog")} title="Report smog"><Icon name="smog" size={18} /><span>Smog</span></button>
            <button onClick={() => report("tap_clear")} title="Report clear"><Icon name="sun" size={18} /><span>Clear</span></button>
          </div>
          <button className="btn-end" onClick={() => { if ("speechSynthesis" in window) speechSynthesis.cancel(); onEnd(); }}>End</button>
        </div>
        <div className="nav-demo">
          <span className="sim-tag">{sim ? "SIM" : "GPS"}</span>
          {sim ? (
            <>
              <span>Simulated drive</span>
              <div className="speeds">{[1, 8, 20].map((x) => <button key={x} className={speedX === x ? "on" : ""} onClick={() => setSpeedX(x)}>{x}×</button>)}</div>
              <button className="link" onClick={simulateFogAhead} disabled={!!simMsg}>{simMsg ?? "Simulate fog reports ahead"}</button>
            </>
          ) : <span>{gpsErr ?? `Following your GPS · ${Math.round(pos.speedKmh)} km/h`}</span>}
        </div>
      </div>
    </main>
  );
}

export function AlertModeButton({ mode, onChange }: { mode: AlertMode; onChange: (m: AlertMode) => void }) {
  const order: AlertMode[] = ["voice", "notify", "off"];
  const nextMode = order[(order.indexOf(mode) + 1) % order.length];
  return (
    <button className={`alert-mode m-${mode}`} onClick={() => onChange(nextMode)} title={`Alerts: ${ALERT_MODE_LABEL[mode]}. Tap for ${ALERT_MODE_LABEL[nextMode]}.${mode === "notify" && notifyBlocked() ? " Notifications are blocked in the browser settings." : ""}`}>
      <Icon name={mode === "voice" ? "speaker" : mode === "notify" ? "bell" : "mute"} size={18} />
      <span>{ALERT_MODE_LABEL[mode]}</span>
    </button>
  );
}
