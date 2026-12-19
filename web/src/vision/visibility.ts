// Per-frame visibility proxy for the dashcam pipeline (no model: plain image statistics, ~1 ms a frame).
// Fog and smog wash out contrast and edges and lift the "dark channel" (He et al., 2009). We measure those on a
// 96×54 copy of the frame and compare them with the clearest frame seen so far in this clip, so each camera is
// judged against itself, but never against less than FLOOR (a typical clear daytime dashcam frame), so a clip that
// starts in fog still reads as poor. Calibrated in ml/benchmarks/visibility.py: at FLOOR 0.9, "poor" (score < 0.5)
// catches 79 % of DAWN fog frames with no false alarms on 136 clear or dusk dashcam frames. It is a proxy, never a
// distance in metres, and it is switched off at night when low light would look like fog.
export interface VisReading { score: number; level: "clear" | "reduced" | "poor" | "night"; luma: number; edges: number; contrast: number; dark: number }

const W = 96, H = 54, FLOOR = 0.9;
let canvas: OffscreenCanvas | HTMLCanvasElement | null = null;

export class VisibilityMeter {
  private ref = 0; // best (clearest) edge+contrast score seen
  private ema: number | null = null;
  private poorFor = 0; // consecutive poor frames (hysteresis)

  reset() { this.ref = 0; this.ema = null; this.poorFor = 0; }

  read(src: CanvasImageSource, sw: number, sh: number): VisReading {
    canvas ??= typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(W, H) : Object.assign(document.createElement("canvas"), { width: W, height: H });
    const g = (canvas as any).getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
    g.drawImage(src, 0, 0, sw, sh, 0, 0, W, H);
    const px = g.getImageData(0, 0, W, H).data;
    // upper 65% of the frame: road ahead and sky (the bonnet and dashboard sit at the bottom)
    const rows = Math.round(H * 0.65);
    const lum = new Float32Array(W * rows);
    let sum = 0, darkSum = 0;
    for (let y = 0; y < rows; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, r = px[i] / 255, gg = px[i + 1] / 255, b = px[i + 2] / 255;
      const l = 0.299 * r + 0.587 * gg + 0.114 * b;
      lum[y * W + x] = l; sum += l; darkSum += Math.min(r, gg, b);
    }
    const n = W * rows, mean = sum / n, dark = darkSum / n;
    let v = 0, e = 0;
    for (let y = 1; y < rows - 1; y++) for (let x = 1; x < W - 1; x++) {
      const k = y * W + x, d = lum[k] - mean;
      v += d * d;
      e += Math.abs(lum[k + 1] - lum[k - 1]) + Math.abs(lum[k + W] - lum[k - W]);
    }
    const contrast = Math.sqrt(v / n), edges = e / n;
    if (mean < 0.13) { this.poorFor = 0; return { score: 1, level: "night", luma: mean, edges, contrast, dark }; }
    // haze lifts the dark channel in bright scenes; edges and contrast carry most of the signal
    const raw = edges * 6 + contrast * 2.2 - Math.max(0, dark - 0.35) * 1.2;
    this.ref = Math.max(this.ref * 0.9995, raw, FLOOR); // the clearest frame slowly ages out
    const ratio = this.ref > 0 ? Math.min(1, Math.max(0, raw / this.ref)) : 1;
    this.ema = this.ema == null ? ratio : this.ema * 0.8 + ratio * 0.2;
    const s = this.ema;
    this.poorFor = s < 0.5 ? this.poorFor + 1 : Math.max(0, this.poorFor - 1);
    const level = this.poorFor >= 4 ? "poor" : s < 0.72 ? "reduced" : "clear";
    return { score: +s.toFixed(3), level, luma: mean, edges, contrast, dark };
  }
}
