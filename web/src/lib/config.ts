export interface AppConfig {
  apiBase: string;
  region: string;
  mapKey?: string; // Amazon Location Service API key (AWS deployment)
  mapStyle?: string;
  builtAt?: string;
  local?: boolean;
  platform?: "aws" | "cloudflare" | "local";
  modelBase?: string; // where the ONNX detection models are served from
  ortBase?: string; // where ONNX Runtime Web's .wasm files are loaded from
}

let cached: Promise<AppConfig> | null = null;
export function loadConfig(): Promise<AppConfig> {
  if (!cached) {
    cached = fetch("/config.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .catch(() => ({ apiBase: "/api", region: "ap-south-1" }));
  }
  return cached;
}

/**
 * Map style: Amazon Location Service (Maps v2) when a key is configured (the AWS deployment);
 * otherwise OpenFreeMap's free vector tiles (OpenStreetMap data), used by the Cloudflare backup and local mode.
 */
export function mapStyleFor(cfg: AppConfig | null, scheme: "light" | "dark" = "dark"): string | object {
  if (cfg?.mapKey) {
    const style = cfg.mapStyle ?? "Monochrome";
    return `https://maps.geo.${cfg.region}.amazonaws.com/v2/styles/${style}/descriptor?key=${encodeURIComponent(cfg.mapKey)}&color-scheme=${scheme === "dark" ? "Dark" : "Light"}`;
  }
  return `https://tiles.openfreemap.org/styles/${scheme === "dark" ? "dark" : "positron"}`;
}

export const mapAttribution = (cfg: AppConfig | null) =>
  cfg?.mapKey
    ? ["Routes & map: Amazon Location Service"]
    : ["Routes: Amazon Location Service"]; // the OpenFreeMap style carries its own OpenFreeMap / OpenMapTiles / OpenStreetMap credit
