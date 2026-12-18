export interface AppConfig { apiBase: string; region: string; mapKey?: string; mapStyle?: string; builtAt?: string }

let cached: Promise<AppConfig> | null = null;
export function loadConfig(): Promise<AppConfig> {
  if (!cached) {
    cached = fetch("/config.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .catch(() => ({ apiBase: "/api", region: "ap-south-1" }));
  }
  return cached;
}

/** Amazon Location Service (Maps v2) style URL; falls back to a plain dark canvas when no key is configured. */
export function mapStyleFor(cfg: AppConfig | null, scheme: "light" | "dark" = "dark"): string | object {
  if (cfg?.mapKey) {
    const style = cfg.mapStyle ?? "Monochrome";
    return `https://maps.geo.${cfg.region}.amazonaws.com/v2/styles/${style}/descriptor?key=${encodeURIComponent(cfg.mapKey)}&color-scheme=${scheme === "dark" ? "Dark" : "Light"}`;
  }
  return {
    version: 8,
    sources: {},
    layers: [{ id: "bg", type: "background", paint: { "background-color": scheme === "dark" ? "#1b1d22" : "#e8ecf1" } }],
  };
}
