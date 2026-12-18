import { loadConfig } from "./config";

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

export const latencies: number[] = [];

export async function api<T = any>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const cfg = await loadConfig();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), init?.timeoutMs ?? 10_000);
  const t0 = performance.now();
  try {
    const r = await fetch(`${cfg.apiBase}${path}`, {
      ...init,
      signal: ctl.signal,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
    latencies.push(performance.now() - t0);
    if (latencies.length > 50) latencies.shift();
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(r.status, body?.error ?? `HTTP ${r.status}`);
    return body as T;
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new ApiError(0, "Request timed out");
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, "Network unavailable");
  } finally {
    clearTimeout(timer);
  }
}

export const post = <T = any>(path: string, body: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(body) });

export function p50(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
