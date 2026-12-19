import { loadConfig } from "./config";

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

export const latencies: number[] = [];

/** Conditional GETs: remember each path's last body + ETag and send If-None-Match. When nothing changed the API
 *  answers 304 with no body, and we reuse the copy we already have. `netStats` feeds the Ops efficiency card. */
const etags = new Map<string, { tag: string; body: unknown }>();
export const netStats = { requests: 0, notModified: 0, bytes: 0, savedBytes: 0 };

export async function api<T = any>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const cfg = await loadConfig();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), init?.timeoutMs ?? 10_000);
  const t0 = performance.now();
  try {
    const isGet = !init?.method || init.method === "GET";
    const prev = isGet ? etags.get(path) : undefined;
    const r = await fetch(`${cfg.apiBase}${path}`, {
      ...init,
      signal: ctl.signal,
      headers: { "content-type": "application/json", ...(prev ? { "if-none-match": prev.tag } : {}), ...(init?.headers ?? {}) },
    });
    latencies.push(performance.now() - t0);
    if (latencies.length > 50) latencies.shift();
    netStats.requests++;
    if (r.status === 304 && prev) {
      netStats.notModified++;
      netStats.savedBytes += (prev as any).size ?? 0;
      return prev.body as T;
    }
    const text = await r.text();
    netStats.bytes += text.length;
    let body: any = {};
    try { body = text ? JSON.parse(text) : {}; } catch { /* non-JSON error page */ }
    const tag = r.headers.get("etag");
    if (isGet && r.ok && tag) { etags.set(path, { tag, body, size: text.length } as any); if (etags.size > 100) etags.delete(etags.keys().next().value!); }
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
