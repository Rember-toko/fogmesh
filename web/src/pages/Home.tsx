import { Link } from "react-router-dom";
import { usePoll } from "../lib/usePoll";
import { api } from "../lib/api";
import { decodeCells } from "../lib/data";

export default function Home() {
  const h = usePoll(async () => decodeCells((await api<{ cells: any[] }>("/hazards")).cells), 15000);
  const fog = h.data?.filter((c) => c.type === "fog" || c.type === "mixed").length ?? null;
  const smog = h.data?.filter((c) => c.type === "smog" || c.type === "mixed").length ?? null;
  return (
    <div className="home">
      <section className="hero">
        <div className="eyebrow">Delhi → Agra · winter nights</div>
        <h1>See the fog <em>before</em> you drive into it.</h1>
        <p className="lead">
          FogMesh turns every car on the highway into a sensor. One-tap reports from drivers are fused with live weather and air-quality
          data into a shared fog-and-smog map, so the family behind you gets a warning, and a safer route, kilometres earlier.
        </p>
        <div className="row gap wrap">
          <Link className="btn btn-primary btn-lg" to="/drive">Start driving</Link>
          <Link className="btn btn-ghost btn-lg" to="/ops">Operations map</Link>
          <Link className="btn btn-ghost btn-lg" to="/scenarios">What-if scenarios</Link>
        </div>
        <div className="live-strip" aria-live="polite">
          <span className="dot" /> Live corridor:{" "}
          {h.data ? <>{fog} fog cells · {smog} smog cells across {h.data.length} mapped hexes</> : h.error ? "API unreachable, retrying…" : "loading…"}
        </div>
      </section>
      <section className="how">
        <div className="card"><div className="step">1</div><h3>Report</h3><p>Drivers tap <b>Fog</b>, <b>Smog</b> or <b>Clear</b>. Weather and PM2.5 feeds update every 15 minutes.</p></div>
        <div className="card"><div className="step">2</div><h3>Fuse</h3><p>Reports land in ~1 km H3 hexes. Fog evidence fades in ~20 min, smog lasts for hours, and confidence grows with agreement.</p></div>
        <div className="card"><div className="step">3</div><h3>Warn &amp; reroute</h3><p>Hazard-specific voice alerts for the next 12 km, and routes scored for <b>Safety first</b> or <b>Health first</b>.</p></div>
      </section>
      <section className="honesty card">
        <h3>What this is, honestly</h3>
        <ul>
          <li>Every record is tagged <span className="tag tag-real">REAL</span> (a device), <span className="tag tag-sim">SIM</span> (simulated vehicle) or <span className="tag tag-env">ENV</span> (weather/air-quality model).</li>
          <li>Fog vs smog is a transparent rule of thumb (visibility + humidity + PM2.5), not a validated classifier.</li>
          <li>Scenario results are simulated and only describe the simulation, not real accidents or health outcomes.</li>
          <li>We keep only each vehicle’s latest position, for 10 minutes. No trajectories are stored.</li>
        </ul>
        <p className="muted small">Built on AWS: CloudFront, S3, API Gateway, Lambda, SQS, DynamoDB, EventBridge Scheduler, Step Functions, Amazon Location Service, CloudWatch & X-Ray. Weather & air quality: Open-Meteo.com (CC BY 4.0).</p>
      </section>
    </div>
  );
}
