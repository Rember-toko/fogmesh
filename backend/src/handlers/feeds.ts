// Scheduled (EventBridge Scheduler, every 15 min): pull Open-Meteo weather + air quality for the corridor sample points.
// Open-Meteo data is CC BY 4.0; air quality is a CAMS model estimate, not a station measurement.
import { Logger } from "@aws-lambda-powertools/logger";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import { SAMPLE_POINTS } from "../corridor.js";
import { EnvReading } from "../model.js";
import { putEnv, putFeedStatus, markEnvStale, getFeedStatus } from "../store.js";

const logger = new Logger({ serviceName: "fogmesh-feeds" });
const metrics = new Metrics({ namespace: "FogMesh", serviceName: "feeds" });

const lat = SAMPLE_POINTS.map((p) => p.lat.toFixed(4)).join(",");
const lng = SAMPLE_POINTS.map((p) => p.lng.toFixed(4)).join(",");
const WX = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,visibility,weather_code&timezone=GMT`;
const AQ = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lng}&current=pm2_5,pm10&timezone=GMT`;

async function getJson(url: string) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10_000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { "user-agent": "fogmesh-hackathon/1.0" } });
    if (!r.ok) throw new Error(`HTTP ${r.status} from ${new URL(url).host}`);
    const j = await r.json();
    return Array.isArray(j) ? j : [j];
  } finally {
    clearTimeout(timer);
  }
}

const parseTime = (s: string) => Date.parse(s.endsWith("Z") ? s : s + "Z");

export const handler = async () => {
  const started = Date.now();
  try {
    const [wx, aq] = await Promise.all([getJson(WX), getJson(AQ)]);
    const readings: EnvReading[] = SAMPLE_POINTS.map((_, i) => {
      const w = wx[i]?.current ?? {};
      const a = aq[i]?.current ?? {};
      return {
        sp: i,
        pm25: typeof a.pm2_5 === "number" ? a.pm2_5 : null,
        rh: typeof w.relative_humidity_2m === "number" ? w.relative_humidity_2m : null,
        visM: typeof w.visibility === "number" ? w.visibility : null,
        tempC: typeof w.temperature_2m === "number" ? w.temperature_2m : null,
        t: w.time ? parseTime(w.time) : Date.now(),
        fetchedAt: Date.now(),
      };
    });
    await putEnv(readings);
    const pm = readings.map((r) => r.pm25 ?? 0);
    await putFeedStatus({
      ok: true, lastOk: Date.now(), lastError: (await getFeedStatus())?.lastError ?? null, points: readings.length,
      pm25Max: Math.max(...pm), visMin: Math.min(...readings.map((r) => r.visM ?? 1e9)),
    });
    metrics.addMetric("FeedSuccess", MetricUnit.Count, 1);
    metrics.addMetric("FeedLatencyMs", MetricUnit.Milliseconds, Date.now() - started);
    logger.info("feed ok", { points: readings.length, pm25Max: Math.max(...pm) });
  } catch (err) {
    logger.error("feed failed, keeping last readings marked stale", { err: String(err) });
    metrics.addMetric("FeedFailure", MetricUnit.Count, 1);
    await markEnvStale();
    const prev = await getFeedStatus();
    await putFeedStatus({ ...(prev ?? {}), ok: false, lastError: `${new Date().toISOString()} ${String(err)}` });
  } finally {
    if (metrics.hasStoredMetrics()) metrics.publishStoredMetrics();
  }
};
