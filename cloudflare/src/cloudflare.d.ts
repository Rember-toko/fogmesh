// Minimal types for the Durable Object APIs used here (avoids a dependency on @cloudflare/workers-types).
interface DOStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(entries: Record<string, unknown>): Promise<void>;
  put(key: string, value: unknown): Promise<void>;
  list<T = unknown>(opts?: { prefix?: string; limit?: number }): Promise<Map<string, T>>;
  delete(key: string): Promise<boolean>;
  getAlarm(): Promise<number | null>;
  setAlarm(t: number): Promise<void>;
}
interface DOState { storage: DOStorage; blockConcurrencyWhile<T>(f: () => Promise<T>): Promise<T>; waitUntil(p: Promise<unknown>): void }
declare module "cloudflare:workers" {
  export class DurableObject {
    protected ctx: DOState;
    protected env: unknown;
    constructor(ctx: DOState, env: unknown);
  }
}
