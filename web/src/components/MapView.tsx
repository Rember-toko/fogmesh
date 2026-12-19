import { useEffect, useState, ReactNode } from "react";
import { Map, useControl, NavigationControl, AttributionControl } from "react-map-gl/maplibre";
import type { Map as MLMap } from "maplibre-gl";
import { MapboxOverlay, MapboxOverlayProps } from "@deck.gl/mapbox";
import "maplibre-gl/dist/maplibre-gl.css";
import { loadConfig, mapStyleFor, mapAttribution, AppConfig } from "../lib/config";
import { VIEW } from "../lib/data";

function DeckOverlay(props: MapboxOverlayProps) {
  const overlay = useControl<MapboxOverlay>(() => new MapboxOverlay(props));
  overlay.setProps(props);
  return null;
}

export interface MapViewProps {
  layers: MapboxOverlayProps["layers"];
  getTooltip?: MapboxOverlayProps["getTooltip"];
  onClick?: MapboxOverlayProps["onClick"];
  initialView?: { longitude: number; latitude: number; zoom: number };
  children?: ReactNode;
  follow?: { longitude: number; latitude: number; zoom?: number } | null;
  controlsAt?: "top-right" | "bottom-right" | "top-left" | "bottom-left";
  /** Gives the page the MapLibre map for camera moves (fitBounds, easeTo). */
  onMap?: (map: MLMap) => void;
  showControls?: boolean;
}

export function MapView({ layers, getTooltip, onClick, initialView, children, follow, controlsAt = "top-right", onMap, showControls = true }: MapViewProps) {
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  const [viewState, setViewState] = useState<any>(initialView ?? VIEW);
  useEffect(() => { loadConfig().then(setCfg); }, []);
  useEffect(() => {
    if (follow) setViewState((v: any) => ({ ...v, longitude: follow.longitude, latitude: follow.latitude, zoom: follow.zoom ?? v.zoom }));
  }, [follow?.longitude, follow?.latitude]);
  if (!cfg) return <div className="map-loading">Loading map…</div>;
  return (
    <Map
      {...viewState}
      onMove={(e) => setViewState(e.viewState)}
      onLoad={(e) => onMap?.(e.target as unknown as MLMap)}
      mapStyle={mapStyleFor(cfg, "light") as any}
      attributionControl={false}
      style={{ position: "absolute", inset: 0 }}
    >
      <DeckOverlay layers={layers} getTooltip={getTooltip} onClick={onClick} interleaved={false} />
      {showControls && <NavigationControl position={controlsAt} showCompass={false} />}
      <AttributionControl compact position="bottom-right" customAttribution={["Weather & air quality: Open-Meteo.com (CC BY 4.0)", ...mapAttribution(cfg)]} />
      {children}
    </Map>
  );
}
