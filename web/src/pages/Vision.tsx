import { useEffect, useRef, useState } from "react";
import { useRegion, routeById } from "../lib/region";
import { Icon } from "../components/Icon";
import { Segmented, Switch, SourceTag } from "../components/ui";
import { post } from "../lib/api";
import { loadConfig } from "../lib/config";
import { GROUP_STYLE, MODEL_INFO, modelSpecs } from "../vision/models";
import type { Det, WorkerOut } from "../vision/types";

type SourceId = string; // a feed id, or "potholes" | "camera" | "upload"
/** Example camera feeds: openly licensed recordings played on a loop as if they were live cameras (prototype).
 *  Each has a map position, so a confirmed hazard is reported where that camera is (tagged SIM). */
interface Feed { id: string; region: string; name: string; place: string; kind: "Traffic camera" | "Dashcam"; src: string; credit: string; lat: number; lng: number; standIn?: boolean }
const FEEDS: Feed[] = [
  { id: "blr-hebbal-day", region: "bangalore", name: "Hebbal · Bellary Road", place: "NH-44 towards the airport", kind: "Traffic camera", src: "/samples/blr-hebbal-day.mp4", lat: 13.0358, lng: 77.5970,
    credit: "“Hebbal Road, Bangalore (2025) 01” by Gpkp, Wikimedia Commons, CC BY-SA 4.0 (trimmed, re-encoded)" },
  { id: "blr-hebbal-dusk", region: "bangalore", name: "Hebbal · evening", place: "Bellary Road at dusk", kind: "Traffic camera", src: "/samples/blr-hebbal-dusk.mp4", lat: 13.0330, lng: 77.5935,
    credit: "“Hebbal Road, Bangalore (2025) 03” by Gpkp, Wikimedia Commons, CC BY-SA 4.0 (trimmed, re-encoded)" },
  { id: "blr-bsk-bus", region: "bangalore", name: "Banashankari · bus terminal", place: "South Bengaluru", kind: "Traffic camera", src: "/samples/blr-banashankari-bus.mp4", lat: 12.9183, lng: 77.5733,
    credit: "“Banashankari traffic circle, Banashankari, Bangalore (2024) 01” by Gpkp, Wikimedia Commons, CC BY-SA 4.0 (trimmed, re-encoded)" },
  { id: "blr-bsk-junction", region: "bangalore", name: "Banashankari · junction", place: "South Bengaluru", kind: "Traffic camera", src: "/samples/blr-banashankari-junction.mp4", lat: 12.9190, lng: 77.5745,
    credit: "“Banashankari traffic circle, Banashankari, Bangalore (2024) 02” by Gpkp, Wikimedia Commons, CC BY-SA 4.0 (trimmed, re-encoded)" },
  { id: "da-fog", region: "delhi-agra", name: "Expressway in fog", place: "Stand-in clip (not filmed in India)", kind: "Dashcam", src: "/samples/motorway-fog.mp4", lat: 0, lng: 0, standIn: true,
    credit: "“Transmission Gully Motorway driving in fog” by Panamitsu, Wikimedia Commons, CC BY-SA 4.0" },
  { id: "da-highway", region: "delhi-agra", name: "Highway", place: "Stand-in clip (not filmed in India)", kind: "Dashcam", src: "/samples/highway-dashcam.mp4", lat: 0, lng: 0, standIn: true,
    credit: "“Dash cam footage on U.S. 97 at Lava Butte”, Oregon DOT, Wikimedia Commons, CC BY 2.0" },
  { id: "da-city", region: "delhi-agra", name: "Town traffic", place: "Stand-in clip (not filmed in India)", kind: "Dashcam", src: "/samples/city-dashcam.mp4", lat: 0, lng: 0, standIn: true,
    credit: "“Dashcam Recording (urban)” by Fernost, Wikimedia Commons, CC0" },
];
const feedById = (id: string) => FEEDS.find((f) => f.id === id);
const PHOTOS = Array.from({ length: 12 }, (_, i) => `/samples/potholes/p${String(i + 1).padStart(2, "0")}.jpg`);
const HAZARD_KIND: Record<string, "pothole" | "animal" | "obstacle" | undefined> = { pothole: "pothole", animal: "animal", person: "obstacle" };
const HAZARD_TEXT = { pothole: "Pothole ahead", animal: "Animal on the road", obstacle: "Person in your path" };

/** Is the box in the driver's path: bottom-centre inside the central lane wedge, lower part of the frame. */
function inPath(b: Det["box"]) {
  const cx = (b[0] + b[2]) / 2, bottom = b[3];
  const half = 0.12 + (bottom - 0.5) * 0.5; // wedge widens toward the bottom of the frame
  return bottom > 0.55 && Math.abs(cx - 0.5) < Math.max(0.12, half);
}

/** Where a report from this source is placed: the feed's camera, else a point on the city's demo route (the demo fog bank). */
function demoPosition(src: SourceId, regionId: string, demoRouteId: string) {
  const f = feedById(src);
  if (f && !f.standIn) return { lat: f.lat, lng: f.lng };
  const r = routeById(demoRouteId)!;
  const c = r.coords[Math.floor(r.coords.length * (regionId === "delhi-agra" ? 0.34 : 0.45))];
  return { lat: c[1], lng: c[0] };
}
const clock = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export default function Vision() {
  const region = useRegion();
  const feeds = FEEDS.filter((f) => f.region === region.id);
  const [source, setSource] = useState<SourceId>(feeds[0]?.id ?? "potholes");
  // Switching city switches to that city's first camera.
  useEffect(() => { const f = feedById(source); if (f && f.region !== region.id) setSource(feeds[0]?.id ?? "potholes"); }, [region.id]);
  const [now, setNow] = useState(clock());
  useEffect(() => { const id = setInterval(() => setNow(clock()), 1000); return () => clearInterval(id); }, []);
  const regionRef = useRef(region); regionRef.current = region;
  const [useRoad, setUseRoad] = useState(true);
  const [usePothole, setUsePothole] = useState(true);
  const [threshold, setThreshold] = useState(0.4);
  const [fog, setFog] = useState(0);
  const [detail, setDetail] = useState<"640" | "512" | "416">("512");
  const [report, setReport] = useState(false);
  const [voice, setVoice] = useState(false);
  const [state, setState] = useState<{ phase: "loading" | "ready" | "error"; provider?: string; loadMs?: number; msg?: string; loaded?: number; failed?: string[]; bench?: Record<string, Record<string, number>>; threads?: number }>({ phase: "loading", loaded: 0 });
  const [stats, setStats] = useState<{ fps: number; ms: Record<string, number>; counts: Record<string, number> }>({ fps: 0, ms: {}, counts: {} });
  const [alert, setAlert] = useState<{ kind: keyof typeof HAZARD_TEXT; score: number } | null>(null);
  const [reports, setReports] = useState<{ t: number; kind: string; confidence: number; source: "real" | "sim" }[]>([]);
  const [photo, setPhoto] = useState(0);
  const [uploadUrl, setUploadUrl] = useState<string | null>(null);
  const [camError, setCamError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLCanvasElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const detsRef = useRef<Det[]>([]);
  const busyRef = useRef(false);
  const readyRef = useRef(false);
  const frameTimes = useRef<number[]>([]);
  const streak = useRef<Record<string, number>>({});
  const lastReport = useRef<Record<string, number>>({});
  const inFlight = useRef<SourceId | null>(null); // source of the frame being analysed (one frame in flight at a time)
  const settings = useRef({ useRoad, usePothole, threshold, fog, report, voice, source, detail });
  settings.current = { useRoad, usePothole, threshold, fog, report, voice, source, detail };

  // ---- worker + models ----
  useEffect(() => {
    let w: Worker | null = null;
    (async () => {
      const cfg = await loadConfig();
      w = new Worker(new URL("../vision/detector.worker.ts", import.meta.url), { type: "module" });
      workerRef.current = w;
      w.onmessage = (e: MessageEvent<WorkerOut>) => {
        const m = e.data;
        if (m.type === "progress") setState((s) => ({ ...s, loaded: m.loaded }));
        else if (m.type === "ready") {
          readyRef.current = true;
          setState({ phase: "ready", provider: m.provider, loadMs: m.loadMs, failed: m.failed, bench: m.bench, threads: m.threads });
          console.info("detector ready", m.provider, "threads", m.threads, JSON.stringify(m.bench));
          if (m.failed.includes("pothole")) setUsePothole(false);
          if (m.failed.includes("road")) setUseRoad(false);
        }
        else if (m.type === "error") { busyRef.current = false; console.warn("detector:", m.message); setState((s) => (s.phase === "ready" ? s : { phase: "error", msg: m.message })); }
        else if (m.type === "result") onResult(m.dets, m.ms);
      };
      const wasmBase = (cfg as any).ortBase ?? "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";
      w.postMessage({ type: "init", models: modelSpecs((cfg as any).modelBase ?? "/models"), wasmBase, prefer: "webgpu" });
    })();
    return () => { w?.terminate(); workerRef.current = null; };
  }, []);

  function onResult(dets: Det[], ms: Record<string, number>) {
    busyRef.current = false;
    // A frame from the previous source must never be shown or reported under the new one (e.g. sample clip -> camera = REAL).
    if (inFlight.current !== settings.current.source) { detsRef.current = []; return; }
    detsRef.current = dets;
    const now = performance.now();
    frameTimes.current.push(now);
    frameTimes.current = frameTimes.current.filter((t) => now - t < 2000);
    const counts: Record<string, number> = {};
    for (const d of dets) counts[d.group] = (counts[d.group] ?? 0) + 1;
    setStats({ fps: frameTimes.current.length / 2, ms, counts });

    // hazards in the driver's path, confirmed over 3 consecutive frames
    const s = settings.current;
    let top: { kind: keyof typeof HAZARD_TEXT; score: number } | null = null;
    const seen = new Set<string>();
    for (const d of dets) {
      const kind = HAZARD_KIND[d.group];
      if (!kind || d.score < 0.55) continue;
      if (kind !== "pothole" && !inPath(d.box)) continue;
      seen.add(kind);
      if (!top || d.score > top.score) top = { kind, score: d.score };
    }
    for (const k of ["pothole", "animal", "obstacle"]) streak.current[k] = seen.has(k) ? (streak.current[k] ?? 0) + 1 : 0;
    const confirmed = top && streak.current[top.kind] >= 3 ? top : null;
    setAlert((a) => {
      if (confirmed && (!a || a.kind !== confirmed.kind) && s.voice && "speechSynthesis" in window) {
        speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(HAZARD_TEXT[confirmed.kind]));
      }
      return confirmed;
    });
    if (confirmed && s.report && Date.now() - (lastReport.current[confirmed.kind] ?? 0) > 15_000) {
      lastReport.current[confirmed.kind] = Date.now();
      sendReport(confirmed.kind, confirmed.score, s.source);
    }
  }

  async function sendReport(kind: string, confidence: number, src: SourceId) {
    // Live camera + GPS is REAL; sample footage, photos and uploads are tagged SIM at a demo position.
    let pos = demoPosition(src, regionRef.current.id, regionRef.current.demo.routeId), source: "real" | "sim" = "sim";
    if (src === "camera" && navigator.geolocation) {
      try {
        const p = await new Promise<GeolocationPosition>((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 4000, maximumAge: 10_000 }));
        pos = { lat: p.coords.latitude, lng: p.coords.longitude }; source = "real";
      } catch { /* no GPS: stays SIM at the demo position */ }
    }
    try {
      await post("/road-hazards", { kind, confidence: +confidence.toFixed(2), source, ...pos });
      setReports((r) => [{ t: Date.now(), kind, confidence, source }, ...r].slice(0, 8));
    } catch { /* offline: ignore */ }
  }

  // ---- sources ----
  useEffect(() => {
    const v = videoRef.current!;
    let stream: MediaStream | null = null;
    let live = true;
    setCamError(null);
    detsRef.current = [];
    streak.current = {}; setAlert(null);
    if (source === "camera") {
      navigator.mediaDevices?.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false })
        .then((s) => {
          if (!live) { s.getTracks().forEach((t) => t.stop()); return; } // permission granted after the user moved on
          stream = s; v.srcObject = s; v.play();
        })
        .catch((e) => live && setCamError(e?.name === "NotAllowedError" ? "Camera permission was denied." : "No camera available."));
    } else if (source === "upload") {
      if (uploadUrl) { v.srcObject = null; v.src = uploadUrl; v.play().catch(() => {}); }
    } else if (feedById(source)) {
      v.srcObject = null; v.src = feedById(source)!.src; v.loop = true; v.play().catch(() => {});
    } else {
      v.pause();
    }
    return () => { live = false; stream?.getTracks().forEach((t) => t.stop()); if (v.srcObject) v.srcObject = null; };
  }, [source, uploadUrl]);

  useEffect(() => {
    if (source !== "potholes") return;
    const id = setInterval(() => setPhoto((p) => (p + 1) % PHOTOS.length), 3000);
    return () => clearInterval(id);
  }, [source]);

  // ---- render + inference loop ----
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const c = stageRef.current, v = videoRef.current, im = imgRef.current;
      if (!c) return;
      const s = settings.current;
      const media: CanvasImageSource | null = s.source === "potholes" ? (im?.complete && im.naturalWidth ? im : null) : (v && v.readyState >= 2 ? v : null);
      if (!media) return;
      const mw = (media as any).videoWidth || (media as any).naturalWidth, mh = (media as any).videoHeight || (media as any).naturalHeight;
      if (c.width !== mw || c.height !== mh) { c.width = mw; c.height = mh; }
      const g = c.getContext("2d")!;
      // synthetic fog: lower contrast and blend toward a light veil (same transform the pothole model was trained with)
      g.filter = s.fog > 0 ? `contrast(${1 - 0.5 * s.fog})` : "none";
      g.drawImage(media, 0, 0, mw, mh);
      g.filter = "none";
      if (s.fog > 0) { g.fillStyle = `rgba(205,208,212,${s.fog})`; g.fillRect(0, 0, mw, mh); }

      const use = [s.useRoad && "road", s.usePothole && "pothole"].filter(Boolean) as string[];
      if (workerRef.current && readyRef.current && !busyRef.current && use.length) {
        busyRef.current = true;
        inFlight.current = s.source;
        createImageBitmap(c, { resizeWidth: 640, resizeHeight: 640 }).then((bitmap) => {
          workerRef.current?.postMessage({ type: "detect", id: Date.now(), bitmap, use, threshold: s.threshold, size: +s.detail }, [bitmap]);
        }).catch(() => { busyRef.current = false; });
      }
      if (!use.length) detsRef.current = [];
      drawBoxes(g, detsRef.current, mw, mh, s.threshold);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const ready = state.phase === "ready";
  const counts = Object.entries(stats.counts).sort((a, b) => b[1] - a[1]);
  const clip = feedById(source) ?? null;

  return (
    <main className="vision">
      <section className="vision-stage">
        <div className="stage-frame">
          <canvas ref={stageRef} className="stage-canvas" aria-label="Camera view with detected objects" />
          <video ref={videoRef} muted playsInline crossOrigin="anonymous" className="hidden-media" />
          <img ref={imgRef} src={PHOTOS[photo]} alt="" className="hidden-media" crossOrigin="anonymous" />
          {alert && (
            <div className="stage-alert glass" role="alert">
              <span className="glyph g-hazard"><Icon name="warn" size={20} /></span>
              <div><div className="alert-title">{HAZARD_TEXT[alert.kind]}</div><div className="secondary small">{Math.round(alert.score * 100)}% confidence · confirmed over 3 frames</div></div>
            </div>
          )}
          {clip && (
            <div className="cam-badge">
              <span className="cam-live"><i /> SAMPLE FEED</span>
              <span className="cam-name">{clip.name}</span>
              <span className="cam-time">{now}</span>
            </div>
          )}
          <div className="stage-hud">
            <span className="hud-chip">{ready ? (state.provider === "webgpu" ? "WebGPU" : `WASM${(state.threads ?? 1) > 1 ? ` ×${state.threads}` : ""}`) : "Loading…"}</span>
            <span className="hud-chip">{stats.fps.toFixed(1)} fps</span>
            {Object.entries(stats.ms).map(([k, v]) => <span key={k} className="hud-chip">{MODEL_INFO[k as keyof typeof MODEL_INFO]?.name ?? k} {v} ms</span>)}
            {fog > 0 && <span className="hud-chip">Fog {Math.round(fog * 100)}%</span>}
          </div>
          {state.phase !== "ready" && (
            <div className="stage-loading">
              {state.phase === "error" ? <><Icon name="warn" /> <span>{state.msg}</span></> : <><span className="spinner" /> <span>Loading models on this device… {state.loaded ?? 0}/2</span></>}
            </div>
          )}
          {camError && <div className="stage-loading"><Icon name="warn" /> {camError}</div>}
          {source === "upload" && !uploadUrl && <div className="stage-loading">Choose a dashcam video in the panel.</div>}
        </div>
        <p className="fineprint stage-credit">
          {clip ? <>{clip.credit}{clip.standIn ? " · stand-in footage" : ""}</> : source === "potholes" ? "Held-out pothole photos (not used in training): MakeML Potholes dataset, DbCL v1.0." : source === "camera" ? "Frames stay on this device; nothing is uploaded." : "Your video stays on this device."}
          {" · "}Detection runs in your browser with ONNX Runtime Web.
        </p>
      </section>

      <aside className="vision-side glass">
        <div className="side-head">
          <h2>Cameras</h2>
          <p className="secondary small">Near real-time obstacle and pothole detection, on this device.</p>
        </div>

        <div className="group">
          <div className="group-title">Live cameras · {region.name} <span className="proto-pill">prototype</span></div>
          <ul className="feed-list">
            {feeds.map((f) => (
              <li key={f.id}>
                <button className={`feed-btn ${source === f.id ? "on" : ""}`} onClick={() => setSource(f.id)} aria-pressed={source === f.id}>
                  <span className="feed-dot" aria-hidden />
                  <span className="feed-main"><b>{f.name}</b><span className="li-sub">{f.kind} · {f.place}</span></span>
                </button>
              </li>
            ))}
          </ul>
          <p className="secondary small">Recorded clips replayed as live feeds, so you can try the detector on real {region.id === "bangalore" ? "Bengaluru" : "road"} traffic.</p>
        </div>

        <div className="group">
          <div className="group-title">Your own</div>
          <div className="source-grid">
            {([["potholes", "Potholes", "warn"], ["camera", "Camera", "camera"], ["upload", "Upload", "play"]] as const).map(([id, label, icon]) => (
              <button key={id} className={`source-btn ${source === id ? "on" : ""}`} onClick={() => setSource(id)} aria-pressed={source === id}>
                <Icon name={icon} size={18} /><span>{label}</span>
              </button>
            ))}
          </div>
          {source === "upload" && (
            <label className="btn btn-sm wide file-btn">
              <Icon name="play" size={14} /> Choose video
              <input type="file" accept="video/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) setUploadUrl(URL.createObjectURL(f)); }} />
            </label>
          )}
        </div>

        <div className="group">
          <div className="knob-row"><span>Add fog</span><span className="secondary">{fog === 0 ? "Off" : `${Math.round(fog * 100)}%`}</span></div>
          <input type="range" min={0} max={0.7} step={0.05} value={fog} onChange={(e) => setFog(+e.target.value)} style={{ ["--p" as any]: `${(fog / 0.7) * 100}%` }} aria-label="Synthetic fog" />
          <p className="fineprint">Watch detections thin out as visibility drops. That is why FogMesh also asks drivers what they see.</p>
        </div>

        <div className="group">
          <div className="group-title">In view</div>
          {counts.length ? (
            <div className="count-grid">
              {counts.map(([g, n]) => (
                <div key={g} className="count"><span className="swatch" style={{ background: GROUP_STYLE[g]?.color ?? "#fff" }} /><span>{GROUP_STYLE[g]?.label ?? g}</span><b>{n}</b></div>
              ))}
            </div>
          ) : <p className="secondary small">{ready ? "Nothing detected above the threshold." : "Waiting for the models."}</p>}
        </div>

        <div className="group list">
          <Switch checked={report} onChange={setReport} label={<span><b>Report to hazard map</b><span className="li-sub">Confirmed potholes, animals and people in your path</span></span>} />
          <Switch checked={voice} onChange={setVoice} label={<span><b>Voice alerts</b></span>} />
        </div>

        <details className="group advanced">
          <summary>Advanced</summary>
          <div className="list">
            <Switch checked={useRoad} onChange={setUseRoad} label={<span><b>{MODEL_INFO.road.name}</b><span className="li-sub">{MODEL_INFO.road.detail}</span></span>} />
            <Switch checked={usePothole} onChange={(v) => !state.failed?.includes("pothole") && setUsePothole(v)} label={<span><b>{MODEL_INFO.pothole.name}</b><span className="li-sub">{state.failed?.includes("pothole") ? "Model not available on this deployment" : MODEL_INFO.pothole.detail}</span></span>} />
          </div>
          <div className="knob-row"><span>Detail</span><Segmented label="Detection detail" value={detail} onChange={setDetail} options={[{ value: "416", label: "Fast" }, { value: "512", label: "Balanced" }, { value: "640", label: "Sharp" }]} /></div>
          <div className="knob-row"><span>Confidence</span><span className="secondary">{Math.round(threshold * 100)}%</span></div>
          <input type="range" min={0.25} max={0.85} step={0.05} value={threshold} onChange={(e) => setThreshold(+e.target.value)} style={{ ["--p" as any]: `${((threshold - 0.25) / 0.6) * 100}%` }} aria-label="Confidence threshold" />
          <p className="fineprint">Defaults suit most laptops and phones: Balanced detail, confidence 40%.</p>
        </details>

        {reports.length > 0 && (
          <div className="group">
            <div className="group-title">Sent</div>
            <ul className="mini-list">
              {reports.map((r) => (
                <li key={r.t}><span className="cap">{r.kind}</span> <span className="secondary">{Math.round(r.confidence * 100)}%</span> <SourceTag s={r.source} /> <span className="secondary small right">{new Date(r.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span></li>
              ))}
            </ul>
          </div>
        )}
        <p className="fineprint">
          {ready && <>Models loaded in {((state.loadMs ?? 0) / 1000).toFixed(1)} s. </>}
          An aid, not a safety system. Sample footage is tagged SIM; only a live camera with GPS is REAL.
        </p>
      </aside>
    </main>
  );
}

function drawBoxes(g: CanvasRenderingContext2D, dets: Det[], W: number, H: number, threshold: number) {
  const lw = Math.max(2, Math.round(W / 480));
  g.font = `600 ${Math.max(12, Math.round(W / 70))}px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`;
  g.textBaseline = "top";
  for (const d of dets) {
    if (d.score < (d.model === "pothole" ? Math.max(0.45, threshold) : threshold)) continue;
    const [x0, y0, x1, y1] = [d.box[0] * W, d.box[1] * H, d.box[2] * W, d.box[3] * H];
    const st = GROUP_STYLE[d.group] ?? { color: "#fff", label: d.group };
    const hazard = !!HAZARD_KIND[d.group] && (d.group === "pothole" || inPath(d.box));
    const r = Math.min(10, (x1 - x0) / 6, (y1 - y0) / 6);
    g.lineWidth = hazard ? lw * 1.6 : lw;
    g.strokeStyle = hazard ? "#ff453a" : st.color;
    g.shadowColor = "rgba(0,0,0,.45)"; g.shadowBlur = 6;
    g.beginPath(); g.roundRect(x0, y0, x1 - x0, y1 - y0, r); g.stroke();
    g.shadowBlur = 0;
    const text = `${st.label} ${Math.round(d.score * 100)}%`;
    const tw = g.measureText(text).width + 12, th = Math.max(18, Math.round(W / 55));
    const ty = y0 - th - 4 < 0 ? y0 + 4 : y0 - th - 4;
    g.fillStyle = hazard ? "rgba(255,69,58,.92)" : "rgba(0,0,0,.62)";
    g.beginPath(); g.roundRect(x0, ty, tw, th, th / 2); g.fill();
    g.fillStyle = "#fff"; g.fillText(text, x0 + 6, ty + (th - Math.max(12, Math.round(W / 70))) / 2);
  }
}
