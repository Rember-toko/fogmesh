// Scheduled (EventBridge Scheduler, every 15 min): pull Open-Meteo weather + air quality for the corridor sample points.
// Open-Meteo data is CC BY 4.0; air quality is a CAMS model estimate, not a station measurement.
import { Logger } from "@aws-lambda-powertools/logger";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import { SAMPLE_POINTS } from "../corridor.js";
import { EnvReading } from "../model.js";
import { putEnv, putFeedStatus, markEnvStale, getFeedStatus, putForecast } from "../store.js";
import type { Forecast } from "../optimiser.js";

const logger = new Logger({ serviceName: "fogmesh-feeds" });
const metrics = new Metrics({ namespace: "FogMesh", serviceName: "feeds" });

const lat = SAMPLE_POINTS.map((p) => p.lat.toFixed(4)).join(",");
const lng = SAMPLE_POINTS.map((p) => p.lng.toFixed(4)).join(",");
const WX = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,visibility,weather_code&hourly=visibility,relative_humidity_2m,dew_point_2m,temperature_2m,wind_speed_10m&forecast_hours=8&timezone=GMT`;
const AQ = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lng}&current=pm2_5,pm10&hourly=pm2_5&forecast_hours=8&timezone=GMT`;

async function getJsonOnce(url: string) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { "user-agent": "fogmesh-hackathon/1.0" } });
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status} from ${new URL(url).host}`), { status: r.status });
    const j = await r.json();
    return Array.isArray(j) ? j : [j];
  } finally {
    clearTimeout(timer);
  }
}

/** Up to 3 attempts with a short backoff: timeouts and 5xx are retried, 4xx are not. */
async function getJson(url: string) {
  for (let attempt = 0; ; attempt++) {
    try { return await getJsonOnce(url); }
    catch (e: any) {
      if (attempt >= 2 || (e?.status && e.status < 500)) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
}

const parseTime = (s: string) => Date.parse(s.endsWith("Z") ? s : s + "Z");

const nums = (a: unknown, n: number): (number | null)[] =>
  Array.from({ length: n }, (_, i) => (Array.isArray(a) && typeof a[i] === "number" ? a[i] : null));

/** Hourly forecast (next 8 h) per sample point, used by the route optimiser. */
export function toForecast(wx: any[], aq: any[]): Forecast {
  return {
    fetchedAt: Date.now(),
    points: SAMPLE_POINTS.map((_, i) => {
      const h = wx[i]?.hourly ?? {}, q = aq[i]?.hourly ?? {};
      const time: number[] = (h.time ?? []).map(parseTime);
      const n = time.length;
      const qt: number[] = (q.time ?? []).map(parseTime);
      const pm = time.map((t) => { const k = qt.indexOf(t); return k >= 0 && typeof q.pm2_5?.[k] === "number" ? q.pm2_5[k] : null; });
      return {
        sp: i, time, visM: nums(h.visibility, n), rh: nums(h.relative_humidity_2m, n), dewC: nums(h.dew_point_2m, n),
        tempC: nums(h.temperature_2m, n), windKmh: nums(h.wind_speed_10m, n), pm25: pm,
      };
    }),
  };
}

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
    await putForecast(toForecast(wx, aq));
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
