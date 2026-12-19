// One alert channel for the whole app (navigation and dashcam).
//   voice  -> spoken (turn instructions + hazard alerts), plus the on-screen banner
//   notify -> system notification for hazard alerts only (no sound from the app), plus the banner
//   off    -> on-screen only
import { useEffect, useState } from "react";

export type AlertMode = "voice" | "notify" | "off";
const KEY = "fogmesh.alertMode";
let mode: AlertMode = (typeof localStorage !== "undefined" && (localStorage.getItem(KEY) as AlertMode)) || "voice";
const subs = new Set<(m: AlertMode) => void>();

export function getAlertMode() { return mode; }
export function setAlertMode(m: AlertMode) {
  mode = m;
  try { localStorage.setItem(KEY, m); } catch { /* private mode */ }
  if (m !== "voice" && "speechSynthesis" in window) speechSynthesis.cancel();
  if (m === "notify") void ensureNotifyPermission();
  subs.forEach((f) => f(m));
}
export function useAlertMode(): [AlertMode, (m: AlertMode) => void] {
  const [m, setM] = useState(mode);
  useEffect(() => { subs.add(setM); return () => { subs.delete(setM); }; }, []);
  return [m, setAlertMode];
}
export const ALERT_MODE_LABEL: Record<AlertMode, string> = { voice: "Voice", notify: "Notifications only", off: "Silent" };

export async function ensureNotifyPermission() {
  if (!("Notification" in window)) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  return (await Notification.requestPermission()) === "granted";
}
export const notifySupported = () => "Notification" in window;
export const notifyBlocked = () => "Notification" in window && Notification.permission === "denied";

// ---- in-app toasts (every mode) ----
export interface Toast { id: number; title: string; body?: string; kind: "direction" | "hazard" | "info"; level?: string; t: number }
const toastSubs = new Set<(t: Toast) => void>();
let nextId = 1;
export function onToast(f: (t: Toast) => void) { toastSubs.add(f); return () => { toastSubs.delete(f); }; }

let voice: SpeechSynthesisVoice | null = null;
function pickVoice() {
  if (!("speechSynthesis" in window)) return null;
  const vs = speechSynthesis.getVoices();
  voice = vs.find((v) => v.lang === "en-IN") ?? vs.find((v) => v.lang.startsWith("en-GB")) ?? vs.find((v) => v.lang.startsWith("en")) ?? null;
  return voice;
}
if (typeof window !== "undefined" && "speechSynthesis" in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

const lastSaid = new Map<string, number>();

/**
 * Say / show one message. `key` de-duplicates repeats (same key within `cooldownMs` is dropped).
 * Directions are spoken in voice mode only; hazards also become a system notification in notify mode.
 */
export function announce(msg: { title: string; body?: string; speak?: string; kind: "direction" | "hazard" | "info"; level?: string; key?: string; cooldownMs?: number; urgent?: boolean }) {
  const now = Date.now();
  if (msg.key) {
    const t = lastSaid.get(msg.key);
    if (t && now - t < (msg.cooldownMs ?? 30_000)) return false;
    lastSaid.set(msg.key, now);
    if (lastSaid.size > 300) lastSaid.delete(lastSaid.keys().next().value!);
  }
  const toast: Toast = { id: nextId++, title: msg.title, body: msg.body, kind: msg.kind, level: msg.level, t: now };
  toastSubs.forEach((f) => f(toast));
  if (mode === "voice" && "speechSynthesis" in window) {
    if (msg.urgent) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(msg.speak ?? [msg.title, msg.body].filter(Boolean).join(". "));
    if (voice ?? pickVoice()) u.voice = voice;
    u.rate = 1.02;
    speechSynthesis.speak(u);
  } else if (mode === "notify" && msg.kind !== "direction" && "Notification" in window && Notification.permission === "granted") {
    try {
      const n = new Notification(msg.title, { body: msg.body, tag: msg.key ?? `fogmesh-${toast.id}`, icon: "/icons/icon.svg", silent: false });
      setTimeout(() => n.close(), 12_000);
    } catch {
      // Android Chrome only allows notifications from a service worker
      navigator.serviceWorker?.ready.then((r) => r.showNotification(msg.title, { body: msg.body, tag: msg.key, icon: "/icons/icon.svg" })).catch(() => {});
    }
  }
  return true;
}
