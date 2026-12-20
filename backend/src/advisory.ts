// Plain-language driver advisory for one trip.
// Fixed-wording rules turn the optimiser's computed numbers into two or three short sentences. Every number in the
// text comes from the optimiser, so nothing can be invented, the cost is zero, and the same situation always gives the
// same wording.
import type { Optimisation, RouteMetrics } from "./optimiser.js";
import type { RegionDef, TripDef, Profile } from "./corridor.js";

export interface Advisory {
  text: string;
  source: "rules";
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

/** Rule-based advisory: computed facts, fixed wording. */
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
  return { routeId: o.bestNow, generatedAt: Date.now(), facts: f, text: rules(f), source: "rules" };
}
