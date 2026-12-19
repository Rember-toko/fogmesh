import { useEffect, useMemo, useRef, useState } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceDot } from "recharts";
import { MapView } from "../components/MapView";
import { routesLayer, roadHazardsLayer, hazardLayer } from "../components/layers";
import { Icon } from "../components/Icon";
import { Segmented, Switch, ErrorBox, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { usePoll } from "../lib/usePoll";
import { decodeCells, fmtAgo } from "../lib/data";
import { PALETTE, useScheme, rgb } from "../lib/theme";

type Profile = "safety" | "health";
interface Stretch { fromKm: number; toKm: number; cause: string }
interface M {
  routeId: string; name: string; departInH: number; distanceKm: number; baseMin: number; expectedMin: number; riskKm: number; lowVisKm: number;
  worstVisM: number | null; fogFormationMax: number; crowdRiskKm: number; exposure: number; peakPm25: number | null; veryPoorAirKm: number;
  roadHazards: number; worstStretch: Stretch | null; confidence: number; cost: number;
}
interface Opt {
  profile: Profile; profileLabel: string; generatedAt: number; forecastAt: number | null; now: M[]; bestNow: string; why: string; note: string;
  byDeparture: { departInH: number; best: string; costs: Record<string, number>; riskKm: Record<string, number> }[];
  bestDeparture: { departInH: number; routeId: string; cost: number; savesMin: number; riskKmSaved: number };
  changes: { t: number; from: string; to: string; why: string }[];
  weights: { l1: number; l2: number };
}

const SHADES = ["#8e8e93", "#c7c7cc", "#636366", "#aeaeb2"];
const leave = (h: number) => (h === 0 ? "now" : `in ${h} h`);
const clockAt = (h: number) => new Date(Date.now() + h * 3600_000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export default function Optimiser() {
  const [profile, setProfile] = useState<Profile>("safety");
  const [voice, setVoice] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const scheme = useScheme();
  const P = PALETTE[scheme];
  const opt = usePoll(() => api<Opt>(`/optimise?profile=${profile}`), 30_000, [profile]);
  const hazards = usePoll(async () => decodeCells((await api<{ cells: any[] }>("/hazards")).cells), 30_000);
  const road = usePoll(() => api<{ hazards: any[] }>("/road-hazards"), 30_000);
  const o = opt.data && opt.data.profile === profile ? opt.data : null; // ignore a late response for the other profile

  // Tell the driver when the recommendation changes (re-scored every 30 s and on every new report)
  const prev = useRef<{ profile: Profile; best: string } | null>(null);
  useEffect(() => {
    if (!o) return;
    const p = prev.current;
    if (p && p.profile === o.profile && p.best !== o.bestNow) {
      const msg = `Route update: ${o.why}`;
      setToast(msg);
      if (voice && "speechSynthesis" in window) { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(msg)); }
      setTimeout(() => setToast(null), 9000);
    }
    prev.current = { profile: o.profile, best: o.bestNow };
  }, [o?.bestNow, o?.profile]);

  const best = o?.now[0];
  const names = useMemo(() => Object.fromEntries((o?.now ?? []).map((m) => [m.routeId, m.name])), [o]);
  const order = useMemo(() => (o?.now ?? []).map((m) => m.routeId).sort(), [o]);
  const chart = (o?.byDeparture ?? []).map((d) => ({ h: d.departInH, label: d.departInH === 0 ? "Now" : `+${d.departInH} h`, ...d.costs }));
  const maxOf = (k: keyof M) => Math.max(1e-6, ...(o?.now ?? []).map((m) => Number(m[k] ?? 0)));

  const layers = [
    hazardLayer((hazards.data ?? []).filter((c) => c.type !== "clear"), "severity"),
    routesLayer(o?.bestNow),
    roadHazardsLayer(road.data?.hazards ?? []),
  ];

  return (
    <main className="opt">
      <header className="page-title opt-title">
        <div>
          <h1>Route optimiser</h1>
          <p className="secondary">Every route, every departure in the next 6 hours, driven through the forecast and live reports.</p>
        </div>
        <div className="row gap wrap">
          <Segmented label="Optimise for" value={profile} onChange={setProfile} options={[{ value: "safety", label: <><Icon name="shield" size={15} /> Safety first</> }, { value: "health", label: <><Icon name="leaf" size={15} /> Health first</> }]} />
        </div>
      </header>

      {opt.error && !o && <ErrorBox error={opt.error} onRetry={opt.refresh} />}
      {!o && !opt.error && <Spinner label="Scoring routes…" />}

      {o && best && (
        <>
          <section className="opt-hero">
            <div className="hero-card card">
              <div className="eyebrow">Recommended now · {o.profileLabel}</div>
              <h2 className="hero-route">{best.name}</h2>
              <div className="hero-nums">
                <div><span className="big">{best.expectedMin}</span><span className="unit">min</span><div className="secondary small">expected, incl. slowdowns</div></div>
                <div><span className="big">{best.riskKm.toFixed(1)}</span><span className="unit">risk-km</span><div className="secondary small">low-visibility exposure</div></div>
                <div><span className="big">{Math.round(best.confidence * 100)}</span><span className="unit">%</span><div className="secondary small">data confidence</div></div>
              </div>
              <p className="hero-why"><Icon name="check" size={16} /> {o.why}</p>
              <div className="hero-leave">
                <Icon name="route" size={16} />
                {o.bestDeparture.departInH === 0 || o.bestDeparture.savesMin < 1
                  ? <span><b>Leave now.</b> No later departure in the next 6 hours scores better overall{o.forecastAt ? "" : " (no forecast yet, so this uses live reports only)"}.</span>
                  : <span><b>Best: leave {leave(o.bestDeparture.departInH)}</b> ({clockAt(o.bestDeparture.departInH)}) on {names[o.bestDeparture.routeId]}: {o.bestDeparture.riskKmSaved > 0 ? `${o.bestDeparture.riskKmSaved.toFixed(1)} fewer risk-km, ` : ""}{o.bestDeparture.savesMin.toFixed(0)} cost-min less.</span>}
              </div>
              <div className="fineprint">Updated {fmtAgo(o.generatedAt)} · forecast {o.forecastAt ? fmtAgo(o.forecastAt) : "not available yet"} · re-scored every 30 s</div>
            </div>
            <div className="opt-map card">
              <MapView layers={layers} initialView={{ longitude: 77.75, latitude: 27.92, zoom: 7.1 }} controlsAt="bottom-right"
                getTooltip={({ object }: any) => object?.kind ? `${object.kind} · ${Math.round(object.confidence * 100)}% · ${object.source.toUpperCase()}` : null} />
              <div className="map-key glass"><span className="k k-best" /> Recommended <span className="k k-alt" /> Alternatives <span className="k k-pot" /> Road hazard</div>
            </div>
          </section>

          <section className="opt-grid">
            {o.now.map((m, i) => (
              <article key={m.routeId} className={`route-card card ${i === 0 ? "best" : ""}`}>
                <div className="rc-head">
                  <div>
                    <div className="rc-name">{m.name}</div>
                    <div className="secondary small">{m.distanceKm} km · {m.baseMin.toFixed(0)} min clear-road</div>
                  </div>
                  {i === 0 ? <span className="pill pill-mono">Best</span> : <span className="secondary small">+{(m.cost - o.now[0].cost).toFixed(0)} cost</span>}
                </div>
                <div className="rc-time"><span className="big">{m.expectedMin}</span><span className="unit">min</span></div>
                <dl className="metrics">
                  <Metric label="Fog risk" value={`${m.riskKm.toFixed(1)} km`} frac={m.riskKm / maxOf("riskKm")} />
                  <Metric label="Low visibility" value={`${m.lowVisKm.toFixed(1)} km`} frac={m.lowVisKm / maxOf("lowVisKm")} />
                  <Metric label="Worst visibility" value={m.worstVisM == null ? "–" : m.worstVisM >= 10000 ? "10 km+" : `${(m.worstVisM / 1000).toFixed(1)} km`} />
                  <Metric label="Fog forming" value={m.fogFormationMax < 0.05 ? "Unlikely" : m.fogFormationMax < 0.4 ? "Possible" : "Likely"} frac={m.fogFormationMax} />
                  <Metric label="Smog exposure" value={m.exposure.toFixed(1)} frac={m.exposure / maxOf("exposure")} />
                  <Metric label="Peak PM2.5" value={m.peakPm25 == null ? "–" : `${m.peakPm25} µg/m³`} />
                  <Metric label="Very poor air" value={`${m.veryPoorAirKm.toFixed(0)} km`} />
                  <Metric label="Road hazards" value={String(m.roadHazards)} />
                </dl>
                {m.worstStretch && <p className="rc-note"><Icon name="warn" size={14} /> {cap(m.worstStretch.cause)}, km {m.worstStretch.fromKm}–{m.worstStretch.toKm}</p>}
              </article>
            ))}
          </section>

          <section className="opt-bottom">
            <div className="card">
              <div className="card-head"><h3>When to leave</h3><span className="secondary">combined cost by departure time (lower is better)</span></div>
              <div className="chart-box">
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={chart} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
                    <CartesianGrid vertical={false} stroke={P.separator} />
                    <XAxis dataKey="label" tick={{ fill: P.secondary, fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: P.secondary, fontSize: 12 }} axisLine={false} tickLine={false} domain={["dataMin - 5", "dataMax + 5"]} />
                    <Tooltip contentStyle={{ background: P.card, border: 0, borderRadius: 12 }} formatter={(v: any, k: any) => [`${v}`, names[k] ?? k]} />
                    {order.map((id, i) => (
                      <Line key={id} type="monotone" dataKey={id} name={names[id]} stroke={id === o.bestNow ? rgb(P.blue) : SHADES[i % SHADES.length]} strokeWidth={id === o.bestNow ? 3 : 1.8} dot={false} />
                    ))}
                    <ReferenceDot x={chart[o.bestDeparture.departInH]?.label} y={o.bestDeparture.cost} r={6} fill={rgb(P.blue)} stroke={P.card} strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="legend-row">{order.map((id, i) => <span key={id}><i style={{ background: id === o.bestNow ? rgb(P.blue) : SHADES[i % SHADES.length] }} />{names[id]}</span>)}</div>
            </div>

            <div className="card">
              <div className="card-head"><h3>Recommendation changes</h3><span className="secondary">last 6 h</span></div>
              {o.changes.length ? (
                <ul className="list">
                  {o.changes.map((c) => (
                    <li key={c.t}><span className="glyph g-mono"><Icon name="route" size={16} /></span><div className="li-main"><div className="li-title">{names[c.from] ?? c.from} → {names[c.to] ?? c.to}</div><div className="li-sub">{c.why}</div></div><span className="secondary small">{fmtAgo(c.t)}</span></li>
                  ))}
                </ul>
              ) : <p className="secondary small">No changes yet. When fog forms, lifts, or drivers report something, the best route is re-checked and any switch is logged here.</p>}
              <div className="switch-wrap"><Switch checked={voice} onChange={setVoice} label={<span><b>Speak route updates</b></span>} /></div>
            </div>

            <div className="card how-card">
              <h3>How it scores</h3>
              <ul className="how-list">
                <li><b>Drives the forecast.</b> Each 0.75 km² cell is looked up at the time you would reach it, using Open-Meteo hourly visibility, humidity, dew point, wind and PM2.5.</li>
                <li><b>Fog forming.</b> Small dew-point spread + high humidity + light wind + night, the classic radiation-fog ingredients.</li>
                <li><b>Live reports win near you.</b> Driver reports fade with a 20-minute time constant, so they dominate the first part of the trip.</li>
                <li><b>Cost</b> = expected minutes + {o.weights.l1} × risk-km + {o.weights.l2} × smog exposure + 2 min per reported road hazard.</li>
              </ul>
              <p className="fineprint">{o.note}</p>
            </div>
          </section>
        </>
      )}
      {toast && <div className="toast glass opt-toast" role="status"><Icon name="route" /> {toast}</div>}
    </main>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Metric({ label, value, frac }: { label: string; value: string; frac?: number }) {
  return (
    <div className="metric">
      <dt>{label}</dt>
      <dd>{value}</dd>
      {frac != null && <div className="bar-track"><div className="bar-fill" style={{ width: `${Math.max(0, Math.min(1, frac)) * 100}%` }} /></div>}
    </div>
  );
}
