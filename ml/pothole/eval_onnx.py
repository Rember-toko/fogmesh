"""Score a shipped ONNX pothole model on the same held-out split as train.py, exactly as the browser runs it:
stretch to 640x640, RGB 0..1, CHW; sigmoid scores; boxes are normalised (cx, cy, w, h).

    DATA=<extracted Kaggle dataset> py ml/pothole/eval_onnx.py web/public/models/pothole-dfine-n.onnx

Reports mAP50 / mAP (torchmetrics) on clear images and with the same synthetic fog as training.
"""
import glob, json, os, random, sys, xml.etree.ElementTree as ET
import numpy as np, onnxruntime as ort, torch
from PIL import Image, ImageEnhance
from torchmetrics.detection import MeanAveragePrecision

SEED, SIZE = 7, 640
model_path = sys.argv[1]
roots = glob.glob(os.path.join(os.environ.get("DATA", "/kaggle/input"), "**", "annotations"), recursive=True)
assert roots, "set DATA to the extracted dataset"
ann_dir = roots[0]; img_dir = os.path.join(os.path.dirname(ann_dir), "images")

# --- identical split to train.py (same seed, same order, same filtering) ---
random.seed(SEED); np.random.seed(SEED); torch.manual_seed(SEED)
items = []
for x in sorted(glob.glob(os.path.join(ann_dir, "*.xml"))):
    r = ET.parse(x).getroot()
    p = os.path.join(img_dir, r.findtext("filename"))
    if not os.path.exists(p): continue
    boxes = []
    for o in r.findall("object"):
        b = o.find("bndbox")
        x0, y0, x1, y1 = (float(b.findtext(k)) for k in ("xmin", "ymin", "xmax", "ymax"))
        if x1 - x0 > 2 and y1 - y0 > 2: boxes.append([x0, y0, x1, y1])
    if boxes: items.append((p, boxes))
random.shuffle(items)
val = items[:max(30, len(items) // 10)]

def fog(img, a):  # identical to train.py: drop contrast, then blend toward a light grey veil
    return Image.blend(ImageEnhance.Contrast(img).enhance(1 - 0.5 * a), Image.new("RGB", img.size, (205, 208, 212)), a)

s = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
sig = lambda a: 1 / (1 + np.exp(-a))

def run(fog_a):
    m = MeanAveragePrecision(iou_type="bbox")
    for p, gt in val:
        im = Image.open(p).convert("RGB")
        if fog_a: im = fog(im, fog_a)
        W, H = im.size
        x = np.asarray(im.resize((SIZE, SIZE), Image.BILINEAR), dtype=np.float32).transpose(2, 0, 1)[None] / 255
        lo, bo = s.run(None, {"pixel_values": x})
        sc = sig(lo[0, :, 0]); b = bo[0]
        xyxy = np.stack([(b[:, 0] - b[:, 2] / 2) * W, (b[:, 1] - b[:, 3] / 2) * H, (b[:, 0] + b[:, 2] / 2) * W, (b[:, 1] + b[:, 3] / 2) * H], 1)
        m.update([{"boxes": torch.tensor(xyxy), "scores": torch.tensor(sc), "labels": torch.zeros(len(sc), dtype=torch.long)}],
                 [{"boxes": torch.tensor(gt, dtype=torch.float32), "labels": torch.zeros(len(gt), dtype=torch.long)}])
    r = m.compute()
    return {"map50": round(float(r["map_50"]), 4), "map": round(float(r["map"]), 4)}

out = {"model": os.path.basename(model_path), "val_images": len(val), "clear": run(0.0), "fog_0.3": run(0.3), "fog_0.5": run(0.5)}
print(json.dumps(out))
