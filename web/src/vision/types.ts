export interface ModelSpec {
  id: string;
  url: string;
  labels: string[];
  groups?: string[]; // display group per class (e.g. car/truck/bus -> "vehicle")
  keep?: boolean[]; // classes to consider (others ignored)
  threshold?: number;
  fixedSize?: number; // model exported with a fixed input size (otherwise the requested size is used)
}
export interface Det { model: string; cls: number; label: string; group: string; score: number; box: [number, number, number, number] } // box: x0,y0,x1,y1 in 0..1

export type WorkerIn =
  | { type: "init"; models: ModelSpec[]; wasmBase: string; prefer: "webgpu" | "wasm" }
  | { type: "detect"; id: number; bitmap: ImageBitmap; use: string[]; threshold: number; size?: number };

export type WorkerOut =
  | { type: "progress"; loaded: number; total: number }
  | { type: "ready"; provider: "webgpu" | "wasm"; loadMs: number; loaded: string[]; failed: string[]; bench: Record<string, Record<string, number>>; threads: number }
  | { type: "result"; id: number; dets: Det[]; ms: Record<string, number>; totalMs: number }
  | { type: "error"; message: string };
