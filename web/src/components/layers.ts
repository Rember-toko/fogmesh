import { H3HexagonLayer } from "@deck.gl/geo-layers";
import { PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import { HazardCell, ROUTES, SAMPLE_POINTS, SOURCE_COLORS, TYPE_COLORS, severityColor } from "../lib/data";
import { currentScheme } from "../lib/theme";

export type ColorMode = "severity" | "type";

export function hazardLayer(cells: HazardCell[], mode: ColorMode, id = "hazards") {
  return new H3HexagonLayer<HazardCell>({
    id,
    data: cells,
    getHexagon: (d) => d.cell,
    extruded: false,
    stroked: false,
    pickable: true,
    getFillColor: (d) => {
      const c = mode === "type" ? TYPE_COLORS[d.type] : severityColor(d.severity);
      const a = d.type === "clear" ? 40 + d.confidence * 60 : 60 + d.confidence * 190;
      return [c[0], c[1], c[2], Math.round(a)];
    },
    updateTriggers: { getFillColor: [mode] },
    transitions: { getFillColor: 400 },
  });
}

export function routesLayer(activeId?: string, recommendedId?: string) {
  return new PathLayer({
    id: "routes",
    data: ROUTES,
    getPath: (r: any) => r.coords,
    getColor: (r: any) => (r.id === activeId ? (currentScheme() === "dark" ? [245, 245, 247, 240] : [29, 29, 31, 235]) : r.id === recommendedId ? [52, 199, 89, 210] : [142, 142, 147, 110]),
    getWidth: (r: any) => (r.id === activeId ? 6 : 3.5),
    capRounded: true,
    jointRounded: true,
    widthUnits: "pixels",
    pickable: false,
    updateTriggers: { getColor: [activeId, recommendedId], getWidth: [activeId] },
  });
}

export function samplePointsLayer(visible = true) {
  return new ScatterplotLayer({
    id: "env-points",
    data: SAMPLE_POINTS,
    visible,
    getPosition: (p: any) => [p.lng, p.lat],
    getRadius: 4,
    radiusUnits: "pixels",
    stroked: true,
    filled: false,
    getLineColor: [SOURCE_COLORS.env[0], SOURCE_COLORS.env[1], SOURCE_COLORS.env[2], 200],
    lineWidthMinPixels: 1.5,
  });
}

export function vehiclesLayer(vs: { id: string; lat: number; lng: number; source: string; warned?: boolean }[], id = "vehicles") {
  return new ScatterplotLayer({
    id,
    data: vs,
    getPosition: (v: any) => [v.lng, v.lat],
    getRadius: (v: any) => (v.source === "real" ? 9 : 5.5),
    radiusUnits: "pixels",
    getFillColor: (v: any): [number, number, number, number] => {
      if (v.warned) return [255, 149, 0, 255];
      const c = (SOURCE_COLORS as any)[v.source] ?? [255, 255, 255];
      return [c[0], c[1], c[2], 255];
    },
    getLineColor: [255, 255, 255, 255],
    lineWidthMinPixels: 2,
    stroked: true,
    pickable: true,
    updateTriggers: { getFillColor: [vs.length] },
  });
}

const HAZARD_RGB: Record<string, [number, number, number]> = { pothole: [255, 69, 58], animal: [255, 159, 10], obstacle: [255, 214, 10], vehicle: [142, 142, 147] };

/** Road hazards reported by the camera detector (potholes, animals, obstacles). */
export function roadHazardsLayer(hs: { id: string; lat: number; lng: number; kind: string; confidence: number; source: string }[], id = "road-hazards") {
  return new ScatterplotLayer({
    id, data: hs, pickable: true,
    getPosition: (h: any) => [h.lng, h.lat],
    getRadius: 7, radiusUnits: "pixels",
    getFillColor: (h: any) => [...(HAZARD_RGB[h.kind] ?? [255, 255, 255]), Math.round(120 + 135 * h.confidence)] as [number, number, number, number],
    getLineColor: [0, 0, 0, 200], lineWidthMinPixels: 1.5, stroked: true,
  });
}
