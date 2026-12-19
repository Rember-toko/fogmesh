// Routing dashboard: one screen, no page scroll. Pick a trip; see the small-hex fog/smog map, the recommended route
// in plain words, how the alternatives compare, and when it is best to leave. Re-scored every 30 s.
import { useEffect, useMemo, useRef, useState } from "react";
import { MapView } from "../components/MapView";
import { routesLayer, roadHazardsLayer, plainHexLayer, PLAIN_RGB } from "../components/layers";
import { Icon } from "../components/Icon";
import { Segmented, ErrorBox, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { usePoll } from "../lib/usePoll";
import { fetchHazards, fmtAgo, HazardCell, TYPE_LABEL } from "../lib/data";
import { useRegion, routesOf, viewFor } from "../lib/region";

type Profile = "safety" | "health";
interface Stretch { fromKm: number; toKm: number; cause: string }
interface M {
  routeId: string; name: string; departInH: number; distanceKm: number; baseMin: number; expectedMin: number; riskKm: number; lowVisKm: number;
  worstVisM: number | null; fogFormationMax: number; crowdRiskKm: number; exposure: number; peakPm25: number | null; veryPoorAirKm: number;
  roadHazards: number; worstStretch: Stretch | null; confidence: number; cost: number;
}
interface Opt {
  profile: Profile; region: string; trip: string; tripName: string; generatedAt: number; forecastAt: number | null; now: M[]; bestNow: string; why: string;
  byDeparture: { departInH: number; best: string; costs: Record<string, number>; riskKm: Record<string, number> }[];
  bestDeparture: { departInH: number; routeId: string; cost: number; savesMin: number; riskKmSaved: number };
  changes: { t: number; from: string; to: string; why: string }[];
}
interface Advisory { text: string; source: "bedrock" | "rules"; model?: string; routeId: string; generatedAt: number }

const clockAt = (h: number) => new Date(Date.now() + h * 3600_000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** Plain-language air label from PM2.5, using India's National AQI bands for PM2.5 (µg/m³). */
export const air = (pm: number | null) => pm == null ? { label: "No data", tone: "" } : pm <= 30 ? { label: "Good", tone: "ok" } : pm <= 60 ? { label: "OK", tone: "ok" } : pm <= 90 ? { label: "Moderate", tone: "warn" } : pm <= 120 ? { label: "Poor", tone: "bad" } : pm <= 250 ? { label: "Very poor", tone: "bad" } : { label: "Severe", tone: "bad" };
const fogWord = (m: M) => (m.lowVisKm >= 1 ? `${m.lowVisKm.toFixed(0)} km` : m.riskKm >= 0.3 ? "Patches" : "None");

export default function Optimiser() {
  const region = useRegion();
  const [tripId, setTripId] = useState(region.trips[0].id);
  const [profile, setProfile] = useState<Profile>("safety");
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => { if (!region.trips.some((t) => t.id === tripId)) setTripId(region.trips[0].id); }, [region.id]);
  const trip = region.trips.find((t) => t.id === tripId) ?? region.trips[0];
  const qs = `region=${region.id}&trip=${trip.id}&profile=${profile}`;

  const opt = usePoll(() => api<Opt>(`/optimise?${qs}`), 30_000, [qs]);
  const adv = usePoll(() => api<Advisory>(`/advisory?${qs}`), 60_000, [qs]);
  const hazards = usePoll(async () => (await fetchHazards(region.id)).cells, 30_000, [region.id]);
  const road = usePoll(() => api<{ hazards: any[] }>("/road-hazards"), 30_000);
  // Ignore a late answer for a previous trip / profile / city.
  const o = opt.data && opt.data.region === region.id && opt.data.trip === trip.id && opt.data.profile === profile ? opt.data : null;
  const a = adv.data && o && adv.data.routeId === o.bestNow ? adv.data : null;

  // Tell the driver when the recommendation changes.
  const prev = useRef<string | null>(null);
  useEffect(() => {
    if (!o) return;
    const k = `${o.region}:${o.trip}:${o.profile}`;
    if (prev.current?.startsWith(k + "=") && prev.current !== `${k}=${o.bestNow}`) {
      setToast(`New best route: ${o.now[0].name}. ${o.why}`);
      setTimeout(() => setToast(null), 8000);
    }
    prev.current = `${k}=${o.bestNow}`;
  }, [o?.bestNow, o?.trip, o?.profile, o?.region]);

  const tripRoutes = useMemo(() => routesOf(region.id, trip.id), [region.id, trip.id]);
  const best = o?.now[0];
  const cells = hazards.data ?? [];
  const counts = useMemo(() => {
    const c = { fog: 0, smog: 0 };
    for (const x of cells) { if (x.type === "fog" || x.type === "mixed") c.fog++; if (x.type === "smog" || x.type === "mixed") c.smog++; }
    return c;
  }, [cells]);
  const maxRisk = Math.max(0.5, ...(o?.now ?? []).map((m) => m.riskKm));
  const maxPm = Math.max(60, ...(o?.now ?? []).map((m) => m.peakPm25 ?? 0));
  const leave = (o?.byDeparture ?? []).map((d) => ({ h: d.departInH, cost: Math.min(...Object.values(d.costs)), risk: d.riskKm[d.best] ?? 0, best: d.best }));
  const minC = Math.min(...leave.map((x) => x.cost)), maxC = Math.max(...leave.map((x) => x.cost));

  const layers = [
    plainHexLayer(cells.filter((c) => c.type !== "unknown")),
    routesLayer(o?.bestNow, undefined, tripRoutes),
    roadHazardsLayer((road.data?.hazards ?? []).filter((h) => h.lat >= region.bbox[1] && h.lat <= region.bbox[3] && h.lng >= region.bbox[0] && h.lng <= region.bbox[2])),
  ];
  const tooltip = ({ object }: any) => {
    if (!object) return null;
    if (object.kind) return `${object.kind} · ${Math.round(object.confidence * 100)}% · ${String(object.source).toUpperCase()}`;
    const c = object as HazardCell;
    if (!c.cell) return null;
    return { html: `<b>${TYPE_LABEL[c.type]}</b>${c.pm25 != null ? `<br/>Air: ${air(c.pm25).label} (PM2.5 ${c.pm25})` : ""}<br/><span style="opacity:.65">${c.sources.includes("env") && c.sources.length === 1 ? "from the weather forecast" : "includes driver reports"}</span>` };
  };

  return (
    <main className="dash">
      <section className="dash-map">
        <MapView key={`${region.id}:${trip.id}`} layers={layers} initialView={viewFor(tripRoutes, Math.min(820, window.innerWidth - 40), 0.08)} controlsAt="bottom-right" getTooltip={tooltip} />
        <div className="dash-legend glass">
          <span><i style={{ background: `rgb(${PLAIN_RGB.fog})` }} /> Fog</span>
          <span><i style={{ background: `rgb(${PLAIN_RGB.smog})` }} /> Smog</span>
          <span><i style={{ background: `rgb(${PLAIN_RGB.mixed})` }} /> Both</span>
          <span><i style={{ background: `rgb(${PLAIN_RGB.clear})`, opacity: .5 }} /> Clear</span>
          <span className="dash-legend-note">Stronger colour = worse · each hex ≈ {region.h3Res >= 9 ? "0.1" : "0.7"} km²</span>
        </div>
        <div className="dash-now glass">
          <b>{region.name} right now</b>
          <span>{hazards.data ? `${counts.fog} fog · ${counts.smog} smog hexes` : "Loading map…"}</span>
        </div>
        {toast && <div className="opt-toast glass" role="status"><Icon name="route" size={16} /> {toast}</div>}
      </section>

      <aside className="dash-side">
        <div className="dash-controls">
          <label className="dash-trip">
            <span className="eyebrow">Trip</span>
            <select value={trip.id} onChange={(e) => setTripId(e.target.value)} aria-label="Trip">
              {region.trips.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <Segmented label="What matters most" value={profile} onChange={setProfile}
            options={[{ value: "safety", label: <><Icon name="fog" size={15} /> Avoid fog</> }, { value: "health", label: <><Icon name="smog" size={15} /> Avoid smog</> }]} />
        </div>

        {opt.error && !o && <ErrorBox error={opt.error} onRetry={opt.refresh} />}
        {!o && !opt.error && <Spinner label="Checking every route…" />}

        {o && best && (
          <>
            <div className="dash-best card">
              <div className="eyebrow">Take this route</div>
              <h2>{best.name}</h2>
              <div className="dash-kpis">
                <div><b>{best.expectedMin}</b><span>min</span></div>
                <div><b>{fogWord(best)}</b><span>fog</span></div>
                <div><b className={`t-${air(best.peakPm25).tone}`}>{air(best.peakPm25).label}</b><span>air</span></div>
              </div>
              <p className="dash-advice">{a ? a.text : o.why}</p>
              <div className="dash-advice-src">
                {a?.source === "bedrock" ? <><Icon name="sparkle" size={13} /> Written by Amazon Bedrock from these numbers</> : a ? "Rule-based summary (AI advisory not available yet)" : ""}
              </div>
            </div>

            <div className="dash-routes card">
              <div className="dash-head"><span>All routes</span><span className="secondary">time · fog · smog</span></div>
              <ul>
                {o.now.map((m, i) => (
                  <li key={m.routeId} className={i === 0 ? "best" : ""}>
                    <div className="dr-name"><span>{m.name}</span>{i === 0 ? <em>Best</em> : <small>{m.expectedMin - best.expectedMin >= 1 ? `+${Math.round(m.expectedMin - best.expectedMin)} min` : m.expectedMin - best.expectedMin <= -1 ? `${Math.round(best.expectedMin - m.expectedMin)} min faster` : "same time"}</small>}</div>
                    <div className="dr-bars">
                      <span className="dr-time">{m.expectedMin} min</span>
                      <span className="bar" title={`${m.riskKm.toFixed(1)} km with fog risk`}><span style={{ width: `${(m.riskKm / maxRisk) * 100}%`, background: `rgb(${PLAIN_RGB.fog})` }} /></span>
                      <span className="bar" title={`peak PM2.5 ${m.peakPm25 ?? "–"}`}><span style={{ width: `${((m.peakPm25 ?? 0) / maxPm) * 100}%`, background: `rgb(${PLAIN_RGB.smog})` }} /></span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className="dash-leave card">
              <div className="dash-head"><span><Icon name="clock" size={14} /> When to leave</span>
                <span className="secondary">{o.bestDeparture.departInH === 0 || o.bestDeparture.savesMin < 1 ? "Now is best" : `Best at ${clockAt(o.bestDeparture.departInH)}`}</span></div>
              <div className="leave-strip">
                {leave.map((d) => {
                  const h = maxC > minC ? 0.25 + 0.75 * (d.cost - minC) / (maxC - minC) : 0.25;
                  const isBest = d.h === o.bestDeparture.departInH;
                  return (
                    <div key={d.h} className={`leave-col ${isBest ? "on" : ""}`} title={`Leave ${d.h ? `in ${d.h} h` : "now"}: ${d.risk.toFixed(1)} km of fog risk on the best route`}>
                      <span className="leave-bar" style={{ height: `${h * 100}%` }} />
                      <span className="leave-lbl">{d.h === 0 ? "Now" : clockAt(d.h).replace(/:00/, "")}</span>
                    </div>
                  );
                })}
              </div>
              <div className="secondary small">Shorter bar = easier trip (time + fog{profile === "health" ? " + smog" : ""}).</div>
            </div>

            <div className="dash-foot secondary small">
              Updated {fmtAgo(o.generatedAt)} · weather {o.forecastAt ? fmtAgo(o.forecastAt) : "not loaded yet"}
              {o.changes.length > 0 && <> · best route changed {o.changes.length}× (last: {o.changes[0].why})</>}
            </div>
          </>
        )}
      </aside>
    </main>
  );
}
