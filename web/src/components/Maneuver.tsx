// Turn arrows for the navigation banner (drawn for FogMesh, 48×48, currentColor).
const SHAPES: Record<string, string> = {
  straight: "M24 40V10M14 20l10-10 10 10",
  depart: "M24 40V10M14 20l10-10 10 10",
  left: "M30 40V24a6 6 0 0 0-6-6H12M19 11l-7 7 7 7",
  right: "M18 40V24a6 6 0 0 1 6-6h12M29 11l7 7-7 7",
  "slight-left": "M28 40V26L16 14M16 24V14h10",
  "slight-right": "M20 40V26l12-12M32 24V14H22",
  "sharp-left": "M30 10v16a4 4 0 0 1-6.8 2.8L12 18M12 28V18h10",
  "sharp-right": "M18 10v16a4 4 0 0 0 6.8 2.8L36 18M36 28V18H26",
  uturn: "M30 40V18a8 8 0 0 0-16 0v12M8 24l6 6 6-6",
  roundabout: "M24 40V30M24 14a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM29.5 8.5l2.5 5.5-6 1",
  arrive: "M24 6c-6.6 0-12 5-12 11.4C12 26 24 40 24 40s12-14 12-22.6C36 11 30.6 6 24 6zM24 13a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z",
};
export function Maneuver({ icon, size = 48 }: { icon: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden fill="none" stroke="currentColor" strokeWidth={4.2} strokeLinecap="round" strokeLinejoin="round">
      <path d={SHAPES[icon] ?? SHAPES.straight} />
    </svg>
  );
}
