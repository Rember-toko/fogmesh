import { H3HexagonLayer } from "@deck.gl/geo-layers";
import { PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import { HazardCell, ROUTES, SAMPLE_POINTS, SOURCE_COLORS, TYPE_COLORS, severityColor } from "../lib/data";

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
    getColor: (r: any) => (r.id === activeId ? [255, 181, 71, 230] : r.id === recommendedId ? [125, 211, 252, 200] : [148, 163, 184, 90]),
    getWidth: (r: any) => (r.id === activeId ? 5 : 3),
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
    getRadius: (v: any) => (v.source === "real" ? 8 : 5),
    radiusUnits: "pixels",
    getFillColor: (v: any): [number, number, number, number] => {
      if (v.warned) return [255, 181, 71, 255];
      const c = (SOURCE_COLORS as any)[v.source] ?? [255, 255, 255];
      return [c[0], c[1], c[2], 255];
    },
    getLineColor: [11, 16, 32, 255],
    lineWidthMinPixels: 1.5,
    stroked: true,
    pickable: true,
    updateTriggers: { getFillColor: [vs.length] },
  });
}
