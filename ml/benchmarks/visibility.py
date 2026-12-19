"""Calibrate and score the dashcam visibility meter (web/src/vision/visibility.ts) on still images.

    py ml/benchmarks/visibility.py --fog <DAWN>/Fog/Fog --clear <clear road images dir> [--other <DAWN>/Rain/Rain ...]

The meter is plain image statistics, no model: edges, contrast and the dark channel on a 96x54 copy of the top 65 %
of the frame. This prints the raw score per set and how well one absolute threshold separates fog from clear frames,
which is the floor the meter uses before it has seen a clearer frame from the same camera.
"""
import argparse, glob, json, os
import numpy as np
from PIL import Image

W, H = 96, 54


def raw(path):
    a = np.asarray(Image.open(path).convert("RGB").resize((W, H), Image.BILINEAR), dtype=np.float32) / 255
    a = a[: round(H * 0.65)]
    lum = a[..., 0] * 0.299 + a[..., 1] * 0.587 + a[..., 2] * 0.114
    n = lum.size; mean = lum.mean(); dark = a.min(2).mean()
    inner = lum[1:-1, 1:-1]
    contrast = np.sqrt(((inner - mean) ** 2).sum() / n)
    edges = (np.abs(lum[1:-1, 2:] - lum[1:-1, :-2]) + np.abs(lum[2:, 1:-1] - lum[:-2, 1:-1])).sum() / n
    if mean < 0.13: return None  # night: the meter does not judge
    return float(edges * 6 + contrast * 2.2 - max(0, dark - 0.35) * 1.2)


def scores(d, limit=400):
    files = sorted(glob.glob(os.path.join(d, "*.jpg")) + glob.glob(os.path.join(d, "*.png")))[:limit]
    return np.array([s for s in map(raw, files) if s is not None])


def main():
    a = argparse.ArgumentParser(); a.add_argument("--fog", required=True, nargs="+"); a.add_argument("--clear", required=True, nargs="+"); a.add_argument("--other", nargs="*", default=[])
    a.add_argument("--threshold", type=float, help="score a fixed threshold instead of searching (the app uses 0.45: half of its 0.9 floor)")
    a = a.parse_args()
    fog = np.concatenate([scores(f) for f in a.fog]); clear = np.concatenate([scores(c) for c in a.clear])
    q = lambda x: {"n": int(len(x)), "p10": round(float(np.percentile(x, 10)), 3), "median": round(float(np.median(x)), 3), "p90": round(float(np.percentile(x, 90)), 3)}
    out = {"fog (--fog)": q(fog), "clear (--clear)": q(clear)}
    best = a.threshold if a.threshold is not None else max(np.linspace(0.1, 1.5, 141), key=lambda t: (fog < t).mean() + (clear >= t).mean())
    for o in a.other:
        x = scores(o); out[os.path.basename(o.rstrip("/\\")).lower()] = {**q(x), "flagged": round(float((x < best).mean()), 3)}
    out["threshold"] = round(float(best), 3)
    out["fog_flagged"] = round(float((fog < best).mean()), 3); out["clear_passed"] = round(float((clear >= best).mean()), 3)
    out["balanced_accuracy"] = round((out["fog_flagged"] + out["clear_passed"]) / 2, 3)
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
