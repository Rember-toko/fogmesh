import { Link } from "react-router-dom";
import { usePoll } from "../lib/usePoll";
import { api } from "../lib/api";
import { fetchHazards } from "../lib/data";
import { Icon } from "../components/Icon";
import { useRegion } from "../lib/region";

export default function Home() {
  const region = useRegion();
  const city = region.id === "bangalore";
  const h = usePoll(async () => (await fetchHazards(region.id)).cells, 15000, [region.id]);
  const fog = h.data?.filter((c) => c.type === "fog" || c.type === "mixed").length ?? null;
  const smog = h.data?.filter((c) => c.type === "smog" || c.type === "mixed").length ?? null;
  return (
    <div className="home">
      <section className="hero">
        <div className="eyebrow">{city ? "Bengaluru · morning fog and city smog" : "Delhi → Agra · winter nights"}</div>
        <h1>See the fog <em>before</em> you’re in it.</h1>
        <p className="lead">
          {city
            ? <>Every car on the road becomes a sensor. Driver reports, road cameras and live weather and air-quality data build one shared fog and smog map of the city, in small hexagons about 300 m across. Pick a trip and FogMesh tells you which way, and when, is clearest.</>
            : <>Every car on the highway becomes a sensor. One-tap reports from drivers are fused with live weather and air-quality data
              into a shared fog and smog map. The family behind you gets a warning, and a safer route, kilometres earlier.</>}
        </p>
        <div className="hero-ctas">
          <Link className="btn btn-primary btn-lg" to="/routes">Plan a trip</Link>
          <Link className="btn btn-tinted btn-lg" to="/drive">Start driving</Link>
          <Link className="btn btn-plain btn-lg" to="/ops">Operations map</Link>
          <Link className="btn btn-plain btn-lg" to="/scenarios">What-if scenarios <Icon name="chevron" size={16} /></Link>
        </div>
        <div className="live-strip" aria-live="polite">
          <span className="dot" />
          {h.data ? <>Live now: {fog} fog cells · {smog} smog cells · {h.data.length} mapped hexes</> : h.error ? "API unreachable, retrying…" : "Connecting…"}
        </div>
      </section>

      <section className="how">
        <div className="card feature">
          <span className="glyph g-blue"><Icon name="location" /></span>
          <h3>Report</h3>
          <p>Drivers tap <b>Fog</b>, <b>Smog</b> or <b>Clear</b>; cameras spot potholes and obstacles. Weather and PM2.5 feeds refresh every 30 minutes.</p>
        </div>
        <div className="card feature">
          <span className="glyph g-fog"><Icon name="fog" /></span>
          <h3>Fuse</h3>
          <p>Reports land in hexagons ({city ? "about 300 m across in the city" : "about 1 km across on the highway"}). Fog evidence fades in about 20 minutes and smog lasts for hours. Confidence grows as reports agree.</p>
        </div>
        <div className="card feature">
          <span className="glyph g-clear"><Icon name="route" /></span>
          <h3>Warn and reroute</h3>
          <p>Spoken alerts for the next {region.lookaheadKm} km, routes ranked to <b>avoid fog</b> or <b>avoid smog</b>, and the best time to leave, explained in plain words.</p>
        </div>
      </section>

      <section className="card honesty">
        <h3>What this is, honestly.</h3>
        <ul>
          <li><Icon name="check" size={18} /><span>Every record is tagged <span className="tag tag-real">REAL</span> (a device), <span className="tag tag-sim">SIM</span> (a simulated vehicle) or <span className="tag tag-env">ENV</span> (a weather or air-quality model).</span></li>
          <li><Icon name="check" size={18} /><span>Fog vs smog is a transparent rule of thumb based on visibility, humidity and PM2.5. It is not a validated classifier.</span></li>
          <li><Icon name="check" size={18} /><span>Scenario results are simulated. They describe the simulation, not real accidents or health outcomes.</span></li>
          <li><Icon name="check" size={18} /><span>Only each vehicle’s latest position is kept, for 10 minutes. No trajectories are stored.</span></li>
        </ul>
      </section>

      <p className="built">
        Built on AWS: Amplify Hosting, API Gateway, Lambda, SQS, DynamoDB, EventBridge Scheduler, Step Functions, S3, Amazon Location Service, Amazon Bedrock, CloudWatch Logs and X-Ray.<br />
        Weather and air quality: Open-Meteo.com (CC BY 4.0).
      </p>
    </div>
  );
}
