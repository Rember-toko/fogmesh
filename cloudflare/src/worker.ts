// Cloudflare entry: static web app from the assets binding, /api and /results to the Durable Object, cron -> feeds.
export { Twin } from "./twin";

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  TWIN: DurableObjectNamespace;
}
type DurableObjectNamespace = { idFromName(n: string): unknown; get(id: unknown): { fetch(req: Request | string, init?: RequestInit): Promise<Response> } };

const twin = (env: Env) => env.TWIN.get(env.TWIN.idFromName("delhi-agra"));

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/config.json") {
      return Response.json({ apiBase: "/api", region: "ap-south-1", platform: "cloudflare", modelBase: "/models" }, { headers: { "cache-control": "no-store" } });
    }
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/results/")) return twin(env).fetch(req);
    return env.ASSETS.fetch(req);
  },
  async scheduled(_e: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    ctx.waitUntil(twin(env).fetch("https://twin.internal/internal/feeds", { method: "POST" }));
  },
};
