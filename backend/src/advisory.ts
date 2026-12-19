// Plain-language driver advisory for one trip.
// Amazon Bedrock (Claude Haiku, India inference profile, data stays in India) turns the optimiser's numbers into two
// short sentences. It is given only computed facts and told not to add any; if Bedrock is unavailable (no access,
// throttled, or a non-AWS host such as the Cloudflare backup), a rule-based sentence is returned and labelled as such.
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import type { Optimisation, RouteMetrics } from "./optimiser.js";
import type { RegionDef, TripDef, Profile } from "./corridor.js";
import * as store from "./store.js";

const MODEL_ID = process.env.ADVISORY_MODEL_ID ?? "in.anthropic.claude-haiku-5-5";
const ENABLED = process.env.ADVISORY_BEDROCK !== "off";
const bedrock = new BedrockRuntimeClient({});
let bedrockDownUntil = 0; // after a failure (e.g. no model access yet) skip Bedrock for 5 min instead of waiting on every call

export interface Advisory {
  text: string;
  source: "bedrock" | "rules";
  model?: string;
  routeId: string;
  generatedAt: number;
  facts: Record<string, unknown>;
}

const clockIST = (t: number) => new Date(t).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

function facts(region: RegionDef, trip: TripDef, profile: Profile, o: Optimisation) {
  const best = o.now[0];
  const fastest = [...o.now].sort((a, b) => a.expectedMin - b.expectedMin)[0];
  const r = (m: RouteMetrics) => ({
    route: m.name, minutes: m.expectedMin, kmInFogRisk: m.riskKm, kmLowVisibility: m.lowVisKm,
    worstVisibilityMetres: m.worstVisM, peakPm25: m.peakPm25, potholesOrObstacles: m.roadHazards,
    worstStretch: m.worstStretch ? `km ${m.worstStretch.fromKm}–${m.worstStretch.toKm} (${m.worstStretch.cause})` : null,
  });
  return {
    city: region.name, trip: `${trip.origin.name} to ${trip.destination.name}`, priority: profile === "safety" ? "avoid fog" : "avoid smog",
    timeNowIST: clockIST(o.generatedAt), recommended: r(best), fastest: fastest.routeId === best.routeId ? "same as recommended" : r(fastest),
    bestDeparture: o.bestDeparture.departInH === 0 ? "now" : `in ${o.bestDeparture.departInH} h (${clockIST(o.generatedAt + o.bestDeparture.departInH * 3600_000)})`,
    reason: o.why, dataConfidencePercent: Math.round(best.confidence * 100),
  };
}

/** Rule-based advisory, used when Bedrock is not available. Same facts, fixed wording. */
function rules(f: ReturnType<typeof facts>): string {
  const rec = f.recommended;
  const fog = rec.kmLowVisibility >= 1 ? `Expect about ${rec.kmLowVisibility} km of low visibility${rec.worstStretch ? `, worst at ${rec.worstStretch}` : ""}; slow down and use low beams.`
    : rec.kmInFogRisk >= 0.3 ? "Some fog is possible on the way; keep extra distance." : "No fog expected on this route.";
  // India National AQI bands for PM2.5: 61–90 moderate, 91–120 poor, 121+ very poor.
  const pm = rec.peakPm25 ?? 0;
  const air = pm >= 121 ? " Air is very poor: keep windows closed and air on recirculate." : pm >= 91 ? " Air is poor in places: keep windows up and use recirculate." : pm >= 61 ? " Air is moderate in places: recirculate if you are sensitive." : "";
  const leave = f.bestDeparture === "now" ? "" : ` Leaving ${f.bestDeparture} would be better.`;
  // When the pick is not the fastest road, say what the detour avoids.
  const fast = typeof f.fastest === "string" ? null : f.fastest;
  const why = fast && fast.kmInFogRisk - rec.kmInFogRisk >= 0.3 ? ` It avoids fog on ${fast.route}, for ${Math.max(1, rec.minutes - fast.minutes)} extra min.`
    : fast && (fast.peakPm25 ?? 0) - (rec.peakPm25 ?? 0) >= 15 ? ` It has cleaner air than ${fast.route}.` : "";
  return `Take ${rec.route} (about ${rec.minutes} min).${why} ${fog}${air}${leave}`;
}

export async function advise(region: RegionDef, trip: TripDef, profile: Profile, o: Optimisation): Promise<Advisory> {
  const f = facts(region, trip, profile, o);
  const base = { routeId: o.bestNow, generatedAt: Date.now(), facts: f };
  // Same situation within 10 minutes -> same text (keeps Bedrock calls, and cost, tiny).
  const key = `${region.id}:${trip.id}:${profile}:${o.bestNow}:${Math.round(o.now[0].riskKm)}:${Math.round(o.now[0].lowVisKm)}:${o.bestDeparture.departInH}:${Math.round((o.now[0].peakPm25 ?? 0) / 30)}`;
  const cached = await store.getAdvisory(key).catch(() => null);
  if (cached) return { ...base, ...cached };
  if (ENABLED && Date.now() > bedrockDownUntil) {
    try {
      const res = await bedrock.send(new ConverseCommand({
        modelId: MODEL_ID,
        system: [{ text: "You write driving advisories for a fog and smog warning app in India. Use ONLY the facts given. Never invent numbers, places or hazards. Two short sentences, plain English a tired driver can follow at a glance, no greeting, no markdown. Say which route to take and why, and one concrete action (speed, lights, windows, or when to leave)." }],
        messages: [{ role: "user", content: [{ text: JSON.stringify(f) }] }],
        inferenceConfig: { maxTokens: 120, temperature: 0.2 },
      }), { abortSignal: AbortSignal.timeout(6000) });
      const text = res.output?.message?.content?.map((c) => ("text" in c ? c.text : "")).join("").trim();
      if (text) {
        const a = { text, source: "bedrock" as const, model: MODEL_ID };
        await store.putAdvisory(key, a).catch(() => {});
        return { ...base, ...a };
      }
    } catch (e) {
      bedrockDownUntil = Date.now() + 5 * 60_000;
      console.warn("bedrock advisory unavailable, using rules:", (e as Error).name, (e as Error).message?.slice(0, 120));
    }
  }
  return { ...base, text: rules(f), source: "rules" };
}
