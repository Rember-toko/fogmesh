// Light / dark appearance that follows the system setting, plus the colours canvas-drawn things
// (deck.gl layers, Recharts) need as values rather than CSS variables.
import { useEffect, useState } from "react";

export type Scheme = "light" | "dark";
const query = () => window.matchMedia("(prefers-color-scheme: dark)");

export function currentScheme(): Scheme {
  return typeof window !== "undefined" && query().matches ? "dark" : "light";
}

export function useScheme(): Scheme {
  const [s, setS] = useState<Scheme>(currentScheme);
  useEffect(() => {
    const q = query();
    const on = () => setS(q.matches ? "dark" : "light");
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return s;
}

type RGB = [number, number, number];
export interface Palette {
  /** accent: black on light, white on dark (the app is monochrome; colour is reserved for hazards) */
  blue: RGB; green: RGB; orange: RGB; red: RGB; purple: RGB; yellow: RGB; teal: RGB; gray: RGB; gray3: RGB;
  label: string; secondary: string; separator: string; card: string; mapBg: string;
}

export const PALETTE: Record<Scheme, Palette> = {
  light: {
    blue: [29, 29, 31], green: [52, 199, 89], orange: [255, 149, 0], red: [255, 59, 48], purple: [175, 82, 222],
    yellow: [255, 204, 0], teal: [48, 176, 199], gray: [142, 142, 147], gray3: [199, 199, 204],
    label: "#1d1d1f", secondary: "rgba(60,60,67,.6)", separator: "rgba(60,60,67,.18)", card: "#ffffff", mapBg: "#e8ecf1",
  },
  dark: {
    blue: [245, 245, 247], green: [48, 209, 88], orange: [255, 159, 10], red: [255, 69, 58], purple: [191, 90, 242],
    yellow: [255, 214, 10], teal: [100, 210, 255], gray: [142, 142, 147], gray3: [72, 72, 74],
    label: "#f5f5f7", secondary: "rgba(235,235,245,.6)", separator: "rgba(84,84,88,.45)", card: "#1c1c1e", mapBg: "#1b1d22",
  },
};

export const rgb = (c: RGB) => `rgb(${c[0]},${c[1]},${c[2]})`;
