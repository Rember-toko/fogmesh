// Dashcam: feed any driving video (or the phone camera). Frames go through a pipeline in the browser:
//   decode frame -> visibility proxy (image statistics) -> object detector (D-FINE in a Web Worker: road users and
//   potholes) -> in-path / closing checks confirmed over several frames -> alert (voice, notification or silent)
// A file is analysed frame by frame at a fixed rate of video time, so no frame in the sample is skipped however slow
// the device is; the live camera uses the latest frame.
import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { post } from "../lib/api";
import { loadConfig } from "../lib/config";
import { announce, onToast, Toast, useAlertMode } from "../lib/alerts";
import { AlertModeButton } from "./Navigate";
import { GROUP_STYLE, modelSpecs } from "../vision/models";
import { VisibilityMeter, VisReading } from "../vision/visibility";
import type { Det, WorkerOut } from "../vision/types";

interface Clip { id: string; name: string; src: string; credit: string; lat?: number; lng?: number }
const TOUCH = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;

const CLIPS: Clip[] = [
  { id: "fog", name: "Motorway in fog", src: "/samples/motorway-fog.mp4", credit: "“Transmission Gully Motorway driving in fog” by Panamitsu, Wikimedia Commons, CC BY-SA 4.0" },
  { id: "city", name: "City traffic", src: "/samples/city-dashcam.mp4", credit: "“Dashcam Recording (urban)” by Fernost, Wikimedia Commons, CC0" },
  { id: "highway", name: "Highway", src: "/samples/highway-dashcam.mp4", credit: "“Dash cam footage on U.S. 97 at Lava Butte”, Oregon DOT, Wikimedia Commons, CC BY 2.0" },
  { id: "hebbal", name: "Bengaluru, Hebbal", src: "/samples/blr-hebbal-day.mp4", credit: "“Hebbal Road, Bangalore (2025) 01” by Gpkp, Wikimedia Commons, CC BY-SA 4.0", lat: 13.0358, lng: 77.597 },
];

type Kind = "person" | "animal" | "pothole" | "close" | "fog" | "clearing";
const TEXT: Record<Kind, string> = {
  person: "Pedestrian ahead", animal: "Animal on the road", pothole: "Pothole ahead", close: "Vehicle close ahead",
  fog: "Visibility dropping", clearing: "Visibility improving",
};
const ADVICE: Record<Kind, string> = {
  person: "Slow down and be ready to stop.", animal: "Slow down, don't swerve.", pothole: "Slow down and steer around it if it is safe.",
  close: "Ease off and keep a two-second gap.", fog: "Possible fog. Slow down and switch on low beams.", clearing: "Visibility is better again.",
};
interface Event { id: number; kind: Kind; t: number; side: string; conf: number }

/** Bottom-centre of the box inside the lane wedge ahead (widens toward the bottom of the frame). */
const LOW_VIS_MIN = 0.25;

function inPath(b: Det["box"]) {
  const cx = (b[0] + b[2]) / 2, bottom = b[3];
  const half = 0.1 + (bottom - 0.5) * 0.55;
  return bottom > 0.5 && Math.abs(cx - 0.5) < Math.max(0.1, half);
}
const sideOf = (b: Det["box"]) => { const cx = (b[0] + b[2]) / 2; return cx < 0.4 ? "on the left" : cx > 0.6 ? "on the right" : "ahead"; };
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

export default function Dashcam() {
  const [src, setSrc] = useState<{ kind: "clip" | "file" | "camera"; url?: string; name: string; credit?: string; clip?: Clip } | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [loadMsg, setLoadMsg] = useState("Loading the detector on this device…");
  const [running, setRunning] = useState(false);
  const [rate, setRate] = useState(8); // analysed frames per second of video
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [speed, setSpeed] = useState(0); // analysis speed vs real time
  const [vis, setVis] = useState<VisReading | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [events, setEvents] = useState<Event[]>([]);
  const [banner, setBanner] = useState<Event | null>(null);
  const [report, setReport] = useState(false);
  const [fog, setFog] = useState(0);
  const [drag, setDrag] = useState(false);
  const [camErr, setCamErr] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [alertMode, setAlertMode] = useAlertMode();

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const pending = useRef<((r: { dets: Det[]; ms: Record<string, number> }) => void) | null>(null);
  const meter = useRef(new VisibilityMeter());
  const streak = useRef<Record<string, number>>({});
  const lastAt = useRef<Record<string, number>>({}); // video time of the last alert per kind
  const closeHist = useRef<number[]>([]);
  const lastVis = useRef<VisReading["level"]>("clear");
  const runRef = useRef(false);
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const cfg = useRef({ rate, fog, report, src });
  cfg.current = { rate, fog, report, src };

  useEffect(() => onToast((x) => { if (x.kind === "direction") return; setToasts((ts) => [x, ...ts].slice(0, 3)); setTimeout(() => setToasts((ts) => ts.filter((y) => y.id !== x.id)), 6000); }), []);

  // ---- detector worker ----
  useEffect(() => {
    let w: Worker | null = null;
    (async () => {
      const c = await loadConfig();
      w = new Worker(new URL("../vision/detector.worker.ts", import.meta.url), { type: "module" });
      workerRef.current = w;
      w.onmessage = (e: MessageEvent<WorkerOut>) => {
        const m = e.data;
        if (m.type === "progress") setLoadMsg(`Loading the detector on this device… ${m.loaded}/2`);
        else if (m.type === "ready") { setPhase("ready"); setLoadMsg(m.provider === "webgpu" ? "WebGPU" : `WASM ×${m.threads}`); }
        else if (m.type === "error") { if (pending.current) { pending.current({ dets: [], ms: {} }); pending.current = null; } else setPhase((p) => (p === "ready" ? p : "error")); setLoadMsg(m.message); }
        else if (m.type === "result") { pending.current?.({ dets: m.dets, ms: m.ms }); pending.current = null; }
      };
      w.postMessage({ type: "init", models: modelSpecs((c as any).modelBase ?? "/models"), wasmBase: (c as any).ortBase ?? "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/", prefer: "webgpu" });
    })();
    return () => { w?.terminate(); workerRef.current = null; };
  }, []);

  const detect = (c: HTMLCanvasElement) => new Promise<{ dets: Det[]; ms: Record<string, number> }>(async (resolve) => {
    if (!workerRef.current || phaseRef.current !== "ready") return resolve({ dets: [], ms: {} });
    const bitmap = await createImageBitmap(c, { resizeWidth: 640, resizeHeight: 640 });
    pending.current = resolve;
    workerRef.current.postMessage({ type: "detect", id: Date.now(), bitmap, use: ["road", "pothole"], threshold: LOW_VIS_MIN, size: 512 }, [bitmap]);
  });

  // ---- one frame through the pipeline ----
  async function analyse(time: number) {
    const v = videoRef.current!, c = canvasRef.current!;
    const W = v.videoWidth, H = v.videoHeight;
    if (!W) return;
    if (c.width !== W) { c.width = W; c.height = H; }
    const g = c.getContext("2d")!;
    const f = cfg.current.fog;
    g.filter = f > 0 ? `contrast(${1 - 0.5 * f})` : "none";
    g.drawImage(v, 0, 0, W, H);
    g.filter = "none";
    if (f > 0) { g.fillStyle = `rgba(205,208,212,${f})`; g.fillRect(0, 0, W, H); }
    const reading = meter.current.read(c, W, H);
    setVis(reading);
    const { dets } = await detect(c);
    // fog lowers the detector's confidence on objects it still boxes correctly (ml/benchmarks: near-object recall in
    // DAWN fog goes from 0.25 at 0.4 to 0.58 at 0.25), so the bar drops when the visibility meter reads reduced or poor
    const lowVis = reading.level === "reduced" || reading.level === "poor";
    const shown = dets.filter((d) => d.score >= (d.model === "pothole" ? 0.5 : lowVis ? LOW_VIS_MIN : 0.4));
    drawBoxes(g, shown, W, H);
    const cnt: Record<string, number> = {};
    for (const d of shown) cnt[d.group] = (cnt[d.group] ?? 0) + 1;
    setCounts(cnt);
    decide(shown, reading, time);
  }

  // ---- alert rules: confirmed over several analysed frames, one alert per kind every 6 s of video ----
  function decide(dets: Det[], r: VisReading, time: number) {
    const low = r.level === "reduced" || r.level === "poor";
    const personMin = low ? 0.35 : 0.55, vehicleMin = low ? 0.3 : 0.5;
    const need = Math.max(2, Math.round(cfg.current.rate * 0.35)); // ~0.35 s of video
    const found: Partial<Record<Kind, { conf: number; side: string }>> = {};
    let closest = 0;
    for (const d of dets) {
      const kind: Kind | null = d.group === "person" ? "person" : d.group === "animal" ? "animal" : d.group === "pothole" ? "pothole" : null;
      // potholes: confident, on the road in front (lower half, in our path) and not frame-wide (fog veils and glare
      // produce wide low-confidence boxes); people and animals: in our path
      if (kind === "pothole" ? d.score >= 0.6 && d.box[3] > 0.6 && d.box[2] - d.box[0] < 0.45 && inPath(d.box) : kind && d.score >= personMin && inPath(d.box)) {
        if (!found[kind!] || d.score > found[kind!]!.conf) found[kind!] = { conf: d.score, side: sideOf(d.box) };
      }
      if (["car", "truck", "bus", "two-wheeler"].includes(d.group) && d.score >= vehicleMin && inPath(d.box)) closest = Math.max(closest, d.box[3] - d.box[1]);
    }
    // a vehicle ahead whose box is tall (near) and still growing (closing in)
    closeHist.current = [...closeHist.current, closest].slice(-Math.max(3, cfg.current.rate));
    const h = closeHist.current;
    if (closest > 0.3 && h.length >= 3 && closest > h[0] * 1.15) found.close = { conf: Math.min(1, closest * 2), side: "ahead" };
    if (r.level === "poor" && lastVis.current !== "poor") found.fog = { conf: 1 - r.score, side: "" };
    if (r.level === "clear" && lastVis.current === "poor") found.clearing = { conf: r.score, side: "" };
    if (r.level !== "reduced") lastVis.current = r.level;
    for (const k of Object.keys(TEXT) as Kind[]) streak.current[k] = found[k] ? (streak.current[k] ?? 0) + 1 : 0;
    for (const k of Object.keys(found) as Kind[]) {
      const ok = k === "fog" || k === "clearing" || streak.current[k] >= need;
      if (!ok || time - (lastAt.current[k] ?? -99) < 6) continue;
      lastAt.current[k] = time;
      const ev: Event = { id: Date.now() + Math.random(), kind: k, t: time, side: found[k]!.side, conf: found[k]!.conf };
      setEvents((es) => [ev, ...es].slice(0, 40));
      setBanner(ev);
      setTimeout(() => setBanner((b) => (b?.id === ev.id ? null : b)), 3500);
      const title = k === "person" || k === "animal" ? `${TEXT[k]}${ev.side && ev.side !== "ahead" ? ` ${ev.side}` : ""}` : TEXT[k];
      announce({ title, body: ADVICE[k], kind: k === "clearing" ? "info" : "hazard", key: `dash:${k}`, cooldownMs: 4000, urgent: k === "person" || k === "close", speak: `${title}. ${ADVICE[k]}` });
      if (cfg.current.report) sendReport(k, ev.conf, r);
    }
  }

  async function sendReport(k: Kind, conf: number, r: VisReading) {
    const s = cfg.current.src;
    let lat = s?.clip?.lat ?? 12.9172, lng = s?.clip?.lng ?? 77.6101, source: "real" | "sim" = "sim"; // sample footage: tagged SIM at a demo spot
    if (s?.kind === "camera" && navigator.geolocation) {
      try { const p = await new Promise<GeolocationPosition>((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 4000 })); lat = p.coords.latitude; lng = p.coords.longitude; source = "real"; } catch { /* stays SIM */ }
    }
    try {
      if (k === "fog") await post("/observations", { vehicleId: "dashcam-" + (s?.kind ?? "x"), kind: source === "sim" ? "sim_probe" : "camera", source, lat, lng, visibilityIdx: Math.max(0, Math.min(1, r.score * 0.6)) });
      else if (k === "pothole" || k === "animal" || k === "person") await post("/road-hazards", { kind: k === "person" ? "obstacle" : k, confidence: +conf.toFixed(2), source, lat, lng });
    } catch { /* offline */ }
  }

  // ---- frame-by-frame loop for files and clips ----
  async function runFile() {
    const v = videoRef.current!;
    const t0 = performance.now(); let v0 = v.currentTime;
    while (runRef.current) {
      const step = 1 / cfg.current.rate;
      const target = v.currentTime + step;
      if (target >= v.duration - 0.05) { runRef.current = false; setRunning(false); break; }
      await seek(v, target);
      await analyse(v.currentTime);
      setT(v.currentTime);
      const el = (performance.now() - t0) / 1000;
      if (el > 0.5) setSpeed((v.currentTime - v0) / el);
      await new Promise((r) => setTimeout(r, 0));
    }
    v0 = v.currentTime;
  }
  // ---- live camera: latest frame, as fast as the device allows ----
  async function runCamera() {
    const v = videoRef.current!;
    const start = performance.now();
    while (runRef.current) {
      const t1 = performance.now();
      await analyse((performance.now() - start) / 1000);
      setT((performance.now() - start) / 1000);
      setSpeed(1);
      const wait = Math.max(0, 1000 / cfg.current.rate - (performance.now() - t1));
      await new Promise((r) => setTimeout(r, wait));
      if (!v.srcObject) break;
    }
  }

  function start() {
    if (!src || phase !== "ready" || runRef.current) return;
    runRef.current = true; setRunning(true);
    if (src.kind === "camera") runCamera(); else runFile();
  }
  function stop() { runRef.current = false; setRunning(false); }

  // ---- load a source ----
  useEffect(() => {
    const v = videoRef.current!;
    stop(); meter.current.reset(); streak.current = {}; lastAt.current = {}; closeHist.current = []; lastVis.current = "clear";
    setEvents([]); setBanner(null); setT(0); setVis(null); setCounts({}); setCamErr(null);
    let stream: MediaStream | null = null;
    if (!src) return;
    if (src.kind === "camera") {
      navigator.mediaDevices?.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false })
        .then((s) => { stream = s; v.srcObject = s; v.play(); v.onloadeddata = () => start(); })
        .catch((e) => setCamErr(e?.name === "NotAllowedError" ? "Camera permission was denied." : "No camera available."));
    } else {
      v.srcObject = null; v.src = src.url!; v.load();
      v.onloadedmetadata = () => { setDur(v.duration); };
      v.onloadeddata = () => { analyse(0); };
    }
    return () => { stream?.getTracks().forEach((x) => x.stop()); v.srcObject = null; };
  }, [src]);
  useEffect(() => { if (phase === "ready" && src && src.kind !== "camera" && videoRef.current?.readyState! >= 2) analyse(videoRef.current!.currentTime); }, [phase]);

  function pickFile(f: File | undefined) {
    if (!f || !f.type.startsWith("video/")) return;
    setSrc({ kind: "file", url: URL.createObjectURL(f), name: f.name });
  }

  const visWord = vis ? ({ clear: "Clear", reduced: "Reduced", poor: "Poor", night: "Night (not measured)" } as const)[vis.level] : "–";

  return (
    <main className="dashcam">
      <section className="stage"
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); pickFile(e.dataTransfer.files?.[0]); }}>
        <div className={`stage-frame ${drag ? "drag" : ""}`}>
          <canvas ref={canvasRef} className="stage-canvas" aria-label="Video frame with detected objects" style={{ display: src ? "block" : "none" }} />
          <video ref={videoRef} muted playsInline crossOrigin="anonymous" preload="auto" className="hidden-media" />
          {!src && (
            <label className="drop">
              <Icon name="upload" size={30} />
              <b>{TOUCH ? "Choose a driving video" : "Drop a driving video here"}</b>
              <span>{TOUCH ? "Tap to pick one from your phone (MP4, WebM, MOV)." : "or click to choose a file (MP4, WebM, MOV)."} It stays on this device.</span>
              <input type="file" accept="video/*" onChange={(e) => pickFile(e.target.files?.[0])} />
            </label>
          )}
          {banner && <div className={`stage-alert k-${banner.kind}`} role="alert"><Icon name={banner.kind === "fog" ? "fog" : banner.kind === "clearing" ? "sun" : "warn"} size={20} /><div><b>{TEXT[banner.kind]}{banner.side && banner.side !== "ahead" ? ` ${banner.side}` : ""}</b><span>{ADVICE[banner.kind]}</span></div></div>}
          {src && phase !== "ready" && <div className="stage-msg"><span className="spin light" /> {loadMsg}</div>}
          {camErr && <div className="stage-msg"><Icon name="warn" /> {camErr}</div>}
          {src && <div className="stage-chips"><span>{src.kind === "camera" ? "LIVE CAMERA" : src.kind === "clip" ? "SAMPLE" : "YOUR VIDEO"}</span>{running && <span>{speed > 0 ? `${speed.toFixed(1)}× real time` : "…"}</span>}<span>{loadMsg.startsWith("Loading") ? "…" : loadMsg}</span></div>}
        </div>
        {src && src.kind !== "camera" && (
          <div className="transport">
            <button className="btn-primary" onClick={() => (running ? stop() : start())} disabled={phase !== "ready"}>
              <Icon name={running ? "pause" : "play"} size={16} /> {running ? "Pause" : t > 0 ? "Resume" : "Analyse"}
            </button>
            <input type="range" min={0} max={dur || 1} step={0.1} value={t} aria-label="Position in the video"
              onChange={async (e) => { stop(); const v = videoRef.current!; await seek(v, +e.target.value); setT(v.currentTime); analyse(v.currentTime); }}
              style={{ ["--p" as any]: `${(t / (dur || 1)) * 100}%` }} />
            <span className="time">{mmss(t)} / {mmss(dur)}</span>
          </div>
        )}
        {src?.credit && <p className="fine">{src.credit}. Sample footage; reports from it are tagged SIM.</p>}
      </section>

      <aside className="panel dash-panel">
        <h1 className="panel-title">Dashcam</h1>
        <p className="lead">Feed any driving video. Every frame is checked on this device for people, animals, potholes, vehicles closing in and falling visibility, and you're alerted the way you choose.</p>

        <div className="block">
          <div className="label">Video</div>
          <div className="src-row">
            <label className="btn-outline file"><Icon name="upload" size={16} /> Upload video<input type="file" accept="video/*" onChange={(e) => pickFile(e.target.files?.[0])} /></label>
            <button className="btn-outline" onClick={() => setSrc({ kind: "camera", name: "Camera" })}><Icon name="camera" size={16} /> Use camera</button>
          </div>
          <div className="clip-row">
            {CLIPS.map((c) => <button key={c.id} className={`clip ${src?.clip?.id === c.id ? "on" : ""}`} onClick={() => setSrc({ kind: "clip", url: c.src, name: c.name, credit: c.credit, clip: c })}>{c.name}</button>)}
          </div>
        </div>

        <div className="block">
          <div className="label">Alerts</div>
          <AlertModeButton mode={alertMode} onChange={setAlertMode} />
          <p className="hint">{alertMode === "voice" ? "Alerts are spoken and shown." : alertMode === "notify" ? "Alerts arrive as notifications only, with no voice." : "Alerts are only shown on screen."}</p>
        </div>

        <div className="block grid2">
          <div className="metric"><span>Visibility</span><b className={`v-${vis?.level ?? "clear"}`}>{visWord}</b><small>{vis && vis.level !== "night" ? `clarity ${Math.round(vis.score * 100)} / 100` : "image contrast proxy"}</small></div>
          <div className="metric"><span>In view</span><b>{Object.values(counts).reduce((a, b) => a + b, 0)}</b><small>{Object.entries(counts).map(([g, n]) => `${n} ${GROUP_STYLE[g]?.label.toLowerCase() ?? g}`).join(", ") || "nothing above 40%"}</small></div>
        </div>

        <div className="block">
          <div className="row-between"><div className="label">Alerts in this video</div><span className="muted small">{events.length}</span></div>
          {events.length ? (
            <ul className="events">
              {events.map((e) => (
                <li key={e.id}><button onClick={async () => { if (src?.kind === "camera") return; stop(); const v = videoRef.current!; await seek(v, Math.max(0, e.t - 0.5)); setT(v.currentTime); analyse(v.currentTime); }}>
                  <span className="ev-t">{mmss(e.t)}</span><span className={`ev-dot k-${e.kind}`} /><span>{TEXT[e.kind]}{e.side && e.side !== "ahead" ? ` ${e.side}` : ""}</span>
                </button></li>
              ))}
            </ul>
          ) : <p className="hint">{src ? (running ? "Watching…" : "Press Analyse to start.") : "Choose a video to start."}</p>}
        </div>

        <details className="block more">
          <summary>More</summary>
          <label className="row-between"><span>Frames analysed per second of video</span>
            <select value={rate} onChange={(e) => setRate(+e.target.value)}>{[4, 8, 12, 15].map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
          <label className="row-between"><span>Add synthetic fog</span><input type="range" min={0} max={0.7} step={0.05} value={fog} onChange={(e) => setFog(+e.target.value)} style={{ ["--p" as any]: `${(fog / 0.7) * 100}%`, maxWidth: 150 }} /></label>
          <label className="row-between"><span>Share hazards with the FogMesh map</span><input type="checkbox" checked={report} onChange={(e) => setReport(e.target.checked)} /></label>
          <p className="hint">Detector: D-FINE nano (COCO road users) and a pothole model fine-tuned by FogMesh, run with ONNX Runtime Web. Visibility is a relative image measure, not metres. An aid, not a safety system.</p>
        </details>
      </aside>

      <div className="toasts" aria-live="polite">{toasts.map((x) => <div key={x.id} className={`toast ${x.kind}`}><b>{x.title}</b>{x.body && <span>{x.body}</span>}</div>)}</div>
    </main>
  );
}

function seek(v: HTMLVideoElement, time: number) {
  return new Promise<void>((resolve) => {
    if (Math.abs(v.currentTime - time) < 0.001 && v.readyState >= 2) return resolve();
    const done = () => { v.removeEventListener("seeked", done); resolve(); };
    v.addEventListener("seeked", done);
    v.currentTime = time;
    setTimeout(done, 1500);
  });
}

function drawBoxes(g: CanvasRenderingContext2D, dets: Det[], W: number, H: number) {
  const lw = Math.max(2, Math.round(W / 480));
  const fs = Math.max(12, Math.round(W / 70));
  g.font = `600 ${fs}px "Inter Variable", "Segoe UI", system-ui, sans-serif`;
  g.textBaseline = "top";
  for (const d of dets) {
    const [x0, y0, x1, y1] = [d.box[0] * W, d.box[1] * H, d.box[2] * W, d.box[3] * H];
    const hazard = d.group === "pothole" || ((d.group === "person" || d.group === "animal") && inPath(d.box));
    const color = hazard ? "#dc2626" : d.group === "person" || d.group === "animal" ? "#f59e0b" : "#ffffff";
    g.lineWidth = hazard ? lw * 1.6 : lw;
    g.strokeStyle = color;
    g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    const text = `${GROUP_STYLE[d.group]?.label ?? d.group} ${Math.round(d.score * 100)}%`;
    const tw = g.measureText(text).width + 10, th = fs + 8;
    const ty = y0 - th < 0 ? y0 : y0 - th;
    g.fillStyle = hazard ? "#dc2626" : "rgba(13,13,13,.75)";
    g.fillRect(x0, ty, tw, th);
    g.fillStyle = "#fff"; g.fillText(text, x0 + 5, ty + 4);
  }
}
