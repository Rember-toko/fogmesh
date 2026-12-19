"""Benchmark the two detectors FogMesh ships, exactly as the browser runs them, on datasets they were never trained on.

    py -m pip install onnxruntime torchmetrics pillow numpy torch
    py ml/benchmarks/run.py --dawn <DAWN dir> --mwpd <MWPD dir> --exclude <training image dirs...> [--limit N]

--exclude drops every test image that has a near-duplicate (perceptual hash) in the training images, so the pothole
numbers are on images neither model saw. (We dropped chitholian/annotated-potholes-dataset for this reason: 572 of its
665 images are the MakeML images the model was trained on.)

Datasets (download from Kaggle; images are not redistributed here):
  DAWN        orvile/dawn-detection-in-adverse-weather-nature   CC BY-NC 4.0  real fog / rain / snow / sand, road users
  MWPD        jocelyndumlao/multi-weather-pothole-detection-mwpd  CC0-1.0     potholes in normal, rainy, twilight, night

Pre- and post-processing match web/src/vision/detector.worker.ts: stretch to S x S, RGB 0..1, CHW; sigmoid scores;
normalised (cx, cy, w, h) boxes; the same duplicate suppression. Writes ml/benchmarks/results.json and prints a Markdown table.
"""
import argparse, glob, json, os, time, xml.etree.ElementTree as ET
import numpy as np, onnxruntime as ort, torch
from PIL import Image
from torchmetrics.detection import MeanAveragePrecision

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.join(HERE, "..", "..", "web", "public", "models")
COCO_IDS = {"person": 0, "bicycle": 1, "car": 2, "motorcycle": 3, "bus": 5, "truck": 7}
GROUP = {"person": "person", "bicycle": "two-wheeler", "motorcycle": "two-wheeler", "car": "car", "bus": "bus", "truck": "truck"}
GROUPS = ["car", "truck", "bus", "two-wheeler", "person"]
APP_THRESHOLD = {"road": 0.4, "pothole": 0.5}  # what the dashcam page shows
LOW_VIS_THRESHOLD = 0.25  # the dashcam page lowers the road-user threshold to this when visibility reads reduced or poor
sig = lambda a: 1 / (1 + np.exp(-a))


def session(name):
    o = ort.SessionOptions(); o.intra_op_num_threads = os.cpu_count() or 4
    return ort.InferenceSession(os.path.join(MODELS, name), o, providers=["CPUExecutionProvider"])


def infer(s, im, size):
    W, H = im.size
    x = np.asarray(im.resize((size, size), Image.BILINEAR), dtype=np.float32).transpose(2, 0, 1)[None] / 255
    t = time.perf_counter(); lo, bo = s.run(None, {"pixel_values": x}); ms = (time.perf_counter() - t) * 1000
    b = bo[0]
    xyxy = np.stack([(b[:, 0] - b[:, 2] / 2) * W, (b[:, 1] - b[:, 3] / 2) * H, (b[:, 0] + b[:, 2] / 2) * W, (b[:, 1] + b[:, 3] / 2) * H], 1)
    return sig(lo[0]), xyxy, ms


def dedup(xyxy, scores, groups, W, H, cap=60):
    """The worker's post-processing (decode() in detector.worker.ts): D-FINE nano returns near-duplicate queries, so keep
    a box only if no higher-scoring box of the same group overlaps it (IoU > 0.5) or contains it; at most 60."""
    order = np.argsort(-scores); kept = []
    n = xyxy / np.array([W, H, W, H])  # the worker works in normalised coordinates (0.01 slack for "inside")
    for i in order:
        a = n[i]; ok = True
        for j in kept:
            if groups[j] != groups[i]: continue
            b = n[j]; ix = max(0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0, min(a[3], b[3]) - max(a[1], b[1])); inter = ix * iy
            iou = inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter + 1e-9)
            inside = a[0] >= b[0] - 0.01 and a[1] >= b[1] - 0.01 and a[2] <= b[2] + 0.01 and a[3] <= b[3] + 0.01
            if iou > 0.5 or inside: ok = False; break
        if ok:
            kept.append(i)
            if len(kept) == cap: break
    k = np.array(kept, dtype=int)
    return xyxy[k], scores[k], groups[k]


def voc(path, keep=None):
    r = ET.parse(path).getroot(); out = []
    for o in r.findall("object"):
        n = o.findtext("name").strip().lower(); b = o.find("bndbox")
        if keep and n not in keep: continue
        x0, y0, x1, y1 = (float(b.findtext(k)) for k in ("xmin", "ymin", "xmax", "ymax"))
        if x1 - x0 > 2 and y1 - y0 > 2: out.append((n, [x0, y0, x1, y1]))
    return out


def yolo(path, W, H):
    out = []
    for line in open(path):
        v = [float(t) for t in line.split()]
        if len(v) == 5: cx, cy, w, h = v[1:]
        elif len(v) > 5:  # polygon: take its bounding box
            xs, ys = v[1::2], v[2::2]; cx, cy, w, h = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, max(xs) - min(xs), max(ys) - min(ys)
        else: continue
        out.append(("pothole", [(cx - w / 2) * W, (cy - h / 2) * H, (cx + w / 2) * W, (cy + h / 2) * H]))
    return out


def phash(path):
    """64-bit difference hash; near-duplicates (resized, re-encoded, lightly edited) are within a few bits."""
    a = np.asarray(Image.open(path).convert("L").resize((9, 8), Image.BILINEAR), dtype=np.int16)
    return int("".join("1" if b else "0" for b in (a[:, 1:] > a[:, :-1]).flatten()), 2)


def near_dup(h, pool, bits=6):
    return any(bin(h ^ q).count("1") <= bits for q in pool)


def recall_precision(preds, gts, thr, iou=0.5):
    """Greedy matching at the app's threshold: of the real objects, how many does the driver get told about?"""
    tp = fp = n = 0
    for (boxes, scores, labels), (gb, gl) in zip(preds, gts):
        k = scores >= thr; boxes, labels = boxes[k], labels[k]; n += len(gb); used = set()
        for bx, lb in zip(boxes, labels):
            best, bi = 0, -1
            for i, (g, l) in enumerate(zip(gb, gl)):
                if i in used or l != lb: continue
                ix = max(0, min(bx[2], g[2]) - max(bx[0], g[0])); iy = max(0, min(bx[3], g[3]) - max(bx[1], g[1]))
                u = (bx[2] - bx[0]) * (bx[3] - bx[1]) + (g[2] - g[0]) * (g[3] - g[1]) - ix * iy
                if u > 0 and ix * iy / u > best: best, bi = ix * iy / u, i
            if best >= iou: tp += 1; used.add(bi)
            else: fp += 1
    return round(tp / max(1, n), 3), round(tp / max(1, tp + fp), 3)


def score(preds, gts, per_class=False):
    m = MeanAveragePrecision(iou_type="bbox", class_metrics=per_class)
    for (b, s, l), (gb, gl) in zip(preds, gts):
        m.update([{"boxes": torch.tensor(b, dtype=torch.float32), "scores": torch.tensor(s, dtype=torch.float32), "labels": torch.tensor(l, dtype=torch.long)}],
                 [{"boxes": torch.tensor(gb, dtype=torch.float32).reshape(-1, 4), "labels": torch.tensor(gl, dtype=torch.long)}])
    return m.compute()


def road_users(dawn, size, limit):
    s = session("dfine-n-coco.onnx"); out = {}
    cols = [COCO_IDS[k] for k in COCO_IDS]; col_group = [GROUPS.index(GROUP[k]) for k in COCO_IDS]
    for weather in ["Fog", "Rain", "Snow", "Sand"]:
        imgs = sorted(glob.glob(os.path.join(dawn, weather, weather, "*.jpg")))[:limit]
        preds, gts, near, ms = [], [], [], []
        for p in imgs:
            x = os.path.join(os.path.dirname(p), f"{weather}_PASCAL_VOC", os.path.basename(p)[:-4] + ".xml")
            if not os.path.exists(x): continue
            gt = voc(x, keep=GROUP)
            sc, xyxy, t = infer(s, Image.open(p).convert("RGB"), size); ms.append(t)
            sub = sc[:, cols]  # road classes only; merge into the app's groups (bicycle + motorcycle = two-wheeler)
            q = sub.argmax(1); conf = sub.max(1); k = conf > 0.05
            W, H = Image.open(p).size
            preds.append(dedup(xyxy[k], conf[k], np.array(col_group)[q[k]], W, H))
            gts.append((np.array([g for _, g in gt]).reshape(-1, 4), np.array([GROUPS.index(GROUP[n]) for n, _ in gt], dtype=int)))
            close = [(n, g) for n, g in gt if g[3] - g[1] >= 0.15 * H]  # near enough to matter for an alert
            near.append((np.array([g for _, g in close]).reshape(-1, 4), np.array([GROUPS.index(GROUP[n]) for n, _ in close], dtype=int)))
        r = score(preds, gts, per_class=weather == "Fog")
        rec, prec = recall_precision(preds, gts, APP_THRESHOLD["road"])
        rec_near, _ = recall_precision(preds, near, APP_THRESHOLD["road"])
        # the alerts only care "vehicle" vs "person": an SUV labelled car but detected as truck still counts
        P = GROUPS.index("person"); vp = lambda l: np.where(l == P, 1, 0)
        rec_near_any, _ = recall_precision([(b, sc, vp(l)) for b, sc, l in preds], [(b, vp(l)) for b, l in near], APP_THRESHOLD["road"])
        rec_low, prec_low = recall_precision(preds, gts, LOW_VIS_THRESHOLD)
        rec_near_low, _ = recall_precision(preds, near, LOW_VIS_THRESHOLD)
        row = {"images": len(preds), "objects": int(sum(len(g[1]) for g in gts)), "map50": round(float(r["map_50"]), 3), "map": round(float(r["map"]), 3),
               "recall_at_app_threshold": rec, "precision_at_app_threshold": prec,
               "near_objects": int(sum(len(g[1]) for g in near)), "recall_near_at_app_threshold": rec_near, "recall_near_vehicle_or_person": rec_near_any,
               "low_visibility_threshold": {"threshold": LOW_VIS_THRESHOLD, "recall": rec_low, "precision": prec_low, "recall_near": rec_near_low}, "cpu_ms_per_frame": round(float(np.median(ms)), 1)}
        if weather == "Fog":
            row["ap_by_class"] = {GROUPS[int(c)]: round(float(a), 3) for c, a in zip(r["classes"].reshape(-1), r["map_per_class"].reshape(-1)) if a >= 0}
        out[weather.lower()] = row
        print(f"  road users, {weather}: {row}")
    return out


def potholes(sets, limit, model):
    s = session(model); out = {}
    for name, items in sets.items():
        preds, gts, ms = [], [], []
        for p, read in items[:limit]:
            im = Image.open(p).convert("RGB"); gt = read(im.size)
            sc, xyxy, t = infer(s, im, 640); ms.append(t); c = sc[:, 0]; k = c > 0.05
            preds.append(dedup(xyxy[k], c[k], np.zeros(int(k.sum()), dtype=int), *im.size))
            gts.append((np.array([g for _, g in gt]).reshape(-1, 4), np.zeros(len(gt), dtype=int)))
        r = score(preds, gts); rec, prec = recall_precision(preds, gts, APP_THRESHOLD["pothole"])
        out[name] = {"images": len(preds), "objects": int(sum(len(g[1]) for g in gts)), "map50": round(float(r["map_50"]), 3), "map": round(float(r["map"]), 3),
                     "recall_at_app_threshold": rec, "precision_at_app_threshold": prec, "cpu_ms_per_frame": round(float(np.median(ms)), 1)}
        print(f"  potholes, {name}: {out[name]}")
    return out


def main():
    a = argparse.ArgumentParser(); a.add_argument("--dawn"); a.add_argument("--mwpd"); a.add_argument("--exclude", nargs="*", default=[], help="training image dirs; near-duplicates are left out"); a.add_argument("--limit", type=int, default=100000)
    a.add_argument("--pothole-model", default="pothole-dfine-n.onnx", help="file in web/public/models, or a path"); a.add_argument("--out", default="results.json")
    a = a.parse_args(); res = {"generated": time.strftime("%Y-%m-%d"), "cpu": os.environ.get("PROCESSOR_IDENTIFIER", "") or os.uname().machine, "note":
           "Shipped ONNX models, browser pre-processing, CPU onnxruntime. Datasets were not used for training."}
    if a.dawn:
        res["road_users_dawn_512"] = road_users(a.dawn, 512, a.limit)  # dashcam page runs the road model at 512
        res["road_users_dawn_640"] = road_users(a.dawn, 640, a.limit)
    sets = {}
    if a.mwpd:
        sets["mwpd_test+valid"] = [(p, (lambda q: lambda sz: yolo(q, *sz))(p.replace(os.sep + "images" + os.sep, os.sep + "labels" + os.sep).rsplit(".", 1)[0] + ".txt"))
                                   for split in ("test", "valid") for p in sorted(glob.glob(os.path.join(a.mwpd, split, "images", "*.jpg")))]
    if a.exclude and sets:
        pool = [phash(p) for d in a.exclude for p in glob.glob(os.path.join(d, "*.*")) if p.lower().endswith((".jpg", ".jpeg", ".png"))]
        for k in list(sets):
            before = len(sets[k]); sets[k] = [it for it in sets[k] if not near_dup(phash(it[0]), pool)]
            res.setdefault("excluded_near_duplicates", {})[k] = before - len(sets[k])
            print(f"  {k}: {before - len(sets[k])} of {before} images left out (near-duplicates of training images)")
    if sets: res["potholes_640"] = potholes(sets, a.limit, a.pothole_model); res["pothole_model"] = os.path.basename(a.pothole_model)
    json.dump(res, open(os.path.join(HERE, a.out), "w"), indent=2)
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
