import { useEffect, useState, ReactNode } from "react";
import { Map, useControl, NavigationControl, AttributionControl } from "react-map-gl/maplibre";
import { MapboxOverlay, MapboxOverlayProps } from "@deck.gl/mapbox";
import "maplibre-gl/dist/maplibre-gl.css";
import { loadConfig, mapStyleFor, AppConfig } from "../lib/config";
import { VIEW } from "../lib/data";

function DeckOverlay(props: MapboxOverlayProps) {
  const overlay = useControl<MapboxOverlay>(() => new MapboxOverlay(props));
  overlay.setProps(props);
  return null;
}

export interface MapViewProps {
  layers: MapboxOverlayProps["layers"];
  getTooltip?: MapboxOverlayProps["getTooltip"];
  initialView?: { longitude: number; latitude: number; zoom: number };
  children?: ReactNode;
  follow?: { longitude: number; latitude: number; zoom?: number } | null;
}

export function MapView({ layers, getTooltip, initialView, children, follow }: MapViewProps) {
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  const [viewState, setViewState] = useState(initialView ?? VIEW);
  useEffect(() => { loadConfig().then(setCfg); }, []);
  useEffect(() => {
    if (follow) setViewState((v) => ({ ...v, longitude: follow.longitude, latitude: follow.latitude, zoom: follow.zoom ?? v.zoom }));
  }, [follow?.longitude, follow?.latitude]);
  if (!cfg) return <div className="map-loading">Loading map…</div>;
  return (
    <Map
      {...viewState}
      onMove={(e) => setViewState(e.viewState)}
      mapStyle={mapStyleFor(cfg) as any}
      attributionControl={false}
      style={{ position: "absolute", inset: 0 }}
    >
      <DeckOverlay layers={layers} getTooltip={getTooltip} interleaved={false} />
      <NavigationControl position="bottom-right" showCompass={false} />
      <AttributionControl compact position="bottom-left" customAttribution={["Weather & air quality: Open-Meteo.com (CC BY 4.0)", "Routes & map: Amazon Location Service"]} />
      {children}
    </Map>
  );
}
